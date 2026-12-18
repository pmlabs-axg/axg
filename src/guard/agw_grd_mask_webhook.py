#!/usr/bin/env python3
"""
agentgateway Webhook - keyword replacement based content filtering

Features:
    1. Read keywords and replacement rules from request_keywords.json/response_keywords.json
    2. Scan and replace keywords in request/response messages
    3. Return a mask action when replaced, otherwise a pass action
    4. Hot-reload request/response keyword files when they change (no restart required)

"""

import json
import os
import re
import logging
import sys
import threading
import time
from pathlib import Path
from typing import Optional

from flask import Flask, request, jsonify
from watchdog.observers import Observer
from watchdog.events import FileSystemEventHandler

parent_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.append(parent_dir)
from init import agw_init_config_log

# --- Logging ---
LOG_FILE = "/var/log/agw.log"
logger = logging.getLogger('FileLogger')

app = Flask(__name__)

# --- Configuration ---
REQUEST_KEYWORDS_FILE = os.environ.get(
    "REQUEST_KEYWORDS_FILE",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "request_keywords.json")
)
RESPONSE_KEYWORDS_FILE = os.environ.get(
    "RESPONSE_KEYWORDS_FILE",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "response_keywords.json")
)
FLASK_PORT = int(os.environ.get("FLASK_PORT", "50010"))
FLASK_HOST = os.environ.get("FLASK_HOST", "127.0.0.1")

# --- Global state: compiled replacement rules ---
# Structure: [(compiled_regex, replacement_str), ...]
compiled_request_rules: list[tuple[re.Pattern, str]] = []
request_rules_lock = threading.Lock()

compiled_response_rules: list[tuple[re.Pattern, str]] = []
response_rules_lock = threading.Lock()

# ═══════════════════════════════════════════════════════════════
# Keyword loading and hot reload
# ═══════════════════════════════════════════════════════════════

def load_request_keywords(filepath: str = REQUEST_KEYWORDS_FILE) -> list[tuple[re.Pattern, str]]:
    """Load keyword rules from a JSON file and compile them into regexes."""
    path = Path(filepath)
    if not path.exists():
        logger.warning("Keyword file not found: %s, using empty rule set", filepath)
        return []

    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
    except (json.JSONDecodeError, OSError) as e:
        logger.error("Failed to read keyword file: %s - %s", filepath, e)
        return []

    replacements = data.get("replacements", [])
    rules: list[tuple[re.Pattern, str]] = []
    for item in replacements:
        keyword = item.get("keyword", "")
        replacement = item.get("replacement", "***")
        if not keyword:
            continue
        try:
            # keyword is compiled directly as a regex, supporting | and other regex syntax
            pattern = re.compile(keyword)
            rules.append((pattern, replacement))
        except re.error as e:
            logger.warning("Skipping invalid keyword %r: %s", keyword, e)

    logger.info("Loaded %d keyword replacement rules (source: %s)", len(rules), filepath)
    return rules


def reload_request_keywords(filepath: str = REQUEST_KEYWORDS_FILE) -> None:
    """Reload keyword rules into global state (thread-safe)."""
    global compiled_request_rules
    new_rules = load_request_keywords(filepath)
    with request_rules_lock:
        compiled_request_rules = new_rules

def load_response_keywords(filepath: str = RESPONSE_KEYWORDS_FILE) -> list[tuple[re.Pattern, str]]:
    """Load response keyword rules from a JSON file and compile them into regexes."""
    path = Path(filepath)
    if not path.exists():
        logger.warning("Response keyword file not found: %s, using empty rule set", filepath)
        return []

    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
    except (json.JSONDecodeError, OSError) as e:
        logger.error("Failed to read response keyword file: %s - %s", filepath, e)
        return []

    replacements = data.get("replacements", [])
    rules: list[tuple[re.Pattern, str]] = []
    for item in replacements:
        keyword = item.get("keyword", "")
        replacement = item.get("replacement", "***")
        if not keyword:
            continue
        try:
            pattern = re.compile(keyword)
            rules.append((pattern, replacement))
        except re.error as e:
            logger.warning("Skipping invalid response keyword %r: %s", keyword, e)

    logger.info("Loaded %d response keyword replacement rules (source: %s)", len(rules), filepath)
    return rules


def reload_response_keywords(filepath: str = RESPONSE_KEYWORDS_FILE) -> None:
    """Reload response keyword rules into global state (thread-safe)."""
    global compiled_response_rules
    new_rules = load_response_keywords(filepath)
    with response_rules_lock:
        compiled_response_rules = new_rules

# ═══════════════════════════════════════════════════════════════
# File change monitoring (watchdog)
# ═══════════════════════════════════════════════════════════════

class KeywordsFileHandler(FileSystemEventHandler):
    """Watch keyword files for changes and trigger reloads."""

    def __init__(self, filepath: str, callback):
        super().__init__()
        self.filepath = Path(filepath).resolve()
        self.callback = callback

    def on_modified(self, event):
        if event.src_path and Path(event.src_path).resolve() == self.filepath:
            logger.info("Keyword file changed, reloading: %s", self.filepath)
            time.sleep(0.5)
            self.callback(str(self.filepath))

    def on_created(self, event):
        if event.src_path and Path(event.src_path).resolve() == self.filepath:
            logger.info("Keyword file created, loading: %s", self.filepath)
            self.callback(str(self.filepath))

    def on_moved(self, event):
        """Handle file replacement via os.replace()/rename (triggered by os.replace on Windows)."""
        target = getattr(event, 'dest_path', None) or event.src_path
        if target and Path(target).resolve() == self.filepath:
            logger.info("Keyword file replaced (on_moved), reloading: %s", self.filepath)
            time.sleep(0.5)
            self.callback(str(self.filepath))


def start_file_watcher(filepath: str, callback) -> Optional[Observer]:
    """Start the file watcher thread."""
    watch_path = Path(filepath).resolve()
    watch_dir = watch_path.parent if watch_path.parent.exists() else watch_path

    if not watch_dir.exists():
        logger.error("Watch directory does not exist: %s", watch_dir)
        return None

    observer = Observer()
    observer.schedule(
        KeywordsFileHandler(filepath, callback),
        path=str(watch_dir),
        recursive=False,
    )
    observer.daemon = True
    observer.start()
    logger.info("File watcher started (dir: %s, file: %s)", watch_dir, filepath)
    return observer


# ═══════════════════════════════════════════════════════════════
# Core replacement logic
# ═══════════════════════════════════════════════════════════════

def apply_request_replacements(text: str) -> tuple[str, list[str]]:
    """
    Apply all keyword replacement rules to a text.
    Returns (replaced_text, list_of_matched_keywords).
    """
    hit_keywords: list[str] = []
    result = text
    with request_rules_lock:
        snapshot = list(compiled_request_rules)

    for pattern, replacement in snapshot:
        new_result, count = pattern.subn(replacement, result)
        if count > 0:
            hit_keywords.append(pattern.pattern)
        result = new_result

    return result, hit_keywords

def apply_response_replacements(text: str) -> tuple[str, list[str]]:
    """
    Apply all response keyword replacement rules to a text.
    Returns (replaced_text, list_of_matched_keywords).
    """
    hit_keywords: list[str] = []
    result = text
    with response_rules_lock:
        snapshot = list(compiled_response_rules)

    for pattern, replacement in snapshot:
        new_result, count = pattern.subn(replacement, result)
        if count > 0:
            hit_keywords.append(pattern.pattern)
        result = new_result

    return result, hit_keywords


# ═══════════════════════════════════════════════════════════════
# Webhook endpoints
# ═══════════════════════════════════════════════════════════════

@app.route("/request", methods=["POST"])
def handle_request():
    try:
        data = request.get_json(force=True)
    except Exception:
        return jsonify({
            "action": {
                "body": "Invalid request body",
                "status_code": 400,
                "reason": "Failed to parse request JSON"
            }
        }), 200

    messages = data.get("body", {}).get("messages", [])
    if not messages:
        return jsonify({"action": {"reason": "No messages to filter"}})

    any_changed = False
    all_hits: list[str] = []
    filtered_messages = []

    for msg in messages:
        role = msg.get("role", "")
        content = msg.get("content", "")

        if isinstance(content, str):
            new_content, hits = apply_request_replacements(content)
            if hits:
                any_changed = True
                all_hits.extend(hits)
            filtered_messages.append({"role": role, "content": new_content})
        elif isinstance(content, list):
            new_parts = []
            for part in content:
                if isinstance(part, dict) and part.get("type") == "text":
                    text = part.get("text", "")
                    new_text, hits = apply_request_replacements(text)
                    if hits:
                        any_changed = True
                        all_hits.extend(hits)
                    new_parts.append({"type": "text", "text": new_text})
                else:
                    new_parts.append(part)
            filtered_messages.append({"role": role, "content": new_parts})
        else:
            filtered_messages.append({"role": role, "content": content})

    if any_changed:
        reason = f"Keywords replaced: {', '.join(all_hits)}"
        logger.info("Request content keywords replaced: %s", reason)
        return jsonify({
            "action": {
                "body": {
                    "messages": filtered_messages
                },
                "reason": reason
            }
        })
    else:
        return jsonify({"action": {"reason": "No keywords matched"}})

@app.route("/response", methods=["POST"])
def handle_response():
    """Handle agentgateway response webhook calls and filter response content."""
    try:
        data = request.get_json(force=True)
    except Exception:
        return jsonify({
            "action": {
                "body": "Invalid response body",
                "status_code": 400,
                "reason": "Failed to parse response JSON"
            }
        }), 200

    # Response content may be under body.choices[].message.content or body.message.content
    body = data.get("body", {})
    any_changed = False
    all_hits: list[str] = []

    # OpenAI format: body.choices[].message.content / reasoning_content
    choices = body.get("choices", [])
    if choices:
        for choice in choices:
            message = choice.get("message", {})
            content = message.get("content", "")
            if isinstance(content, str):
                new_content, hits = apply_response_replacements(content)
                if hits:
                    any_changed = True
                    all_hits.extend(hits)
                    message["content"] = new_content
            # Handle reasoning_content (chain-of-thought)
            # Note: reasoning_content sits on the choice level (sibling of message),
            # not inside message, so read from the choice and write back there.
            reasoning = choice.get("reasoning_content", "")
            if isinstance(reasoning, str):
                new_reasoning, hits = apply_response_replacements(reasoning)
                if hits:
                    any_changed = True
                    all_hits.extend(hits)
                    choice["reasoning_content"] = new_reasoning

    # Non-OpenAI format: body.message.content
    elif body.get("message"):
        message = body.get("message", {})
        content = message.get("content", "")
        if isinstance(content, str):
            new_content, hits = apply_response_replacements(content)
            if hits:
                any_changed = True
                all_hits.extend(hits)
                body["message"]["content"] = new_content

    if any_changed:
        reason = f"Response keywords replaced: {', '.join(all_hits)}"
        logger.info("Response content keywords replaced: %s", reason)
        return jsonify({
            "action": {
                "body": body,
                "reason": reason
            }
        })
    else:
        return jsonify({"action": {"reason": "No keywords matched in response"}})

@app.route("/health", methods=["GET"])
def health_check():
    """Health check endpoint."""
    with request_rules_lock:
        req_rule_count = len(compiled_request_rules)
    with response_rules_lock:
        resp_rule_count = len(compiled_response_rules)
    return jsonify({
        "status": "healthy",
        "request_rules_loaded": req_rule_count,
        "response_rules_loaded": resp_rule_count,
        "request_keywords_file": REQUEST_KEYWORDS_FILE,
        "response_keywords_file": RESPONSE_KEYWORDS_FILE
    })


# ═══════════════════════════════════════════════════════════════
# Entry point
# ═══════════════════════════════════════════════════════════════

if __name__ == "__main__":
    # Initialize logging
    agw_init_config_log.setup_logging(LOG_FILE)

    # Load keywords initially
    reload_request_keywords()
    reload_response_keywords()

    # Start file watchers
    observer1 = start_file_watcher(REQUEST_KEYWORDS_FILE, reload_request_keywords)
    observer2 = start_file_watcher(RESPONSE_KEYWORDS_FILE, reload_response_keywords)

    logger.info("=" * 60)
    logger.info("PII Filter Webhook started")
    logger.info("  Listen address:      http://%s:%d", FLASK_HOST, FLASK_PORT)
    logger.info("  Request endpoint:    POST /request")
    logger.info("  Response endpoint:   POST /response")
    logger.info("  Health check:        GET  /health")
    logger.info("  Request keyword file:  %s", REQUEST_KEYWORDS_FILE)
    logger.info("  Response keyword file: %s", RESPONSE_KEYWORDS_FILE)
    logger.info("=" * 60)

    try:
        app.run(host=FLASK_HOST, port=FLASK_PORT, threaded=True)
    finally:
        for obs in [observer1, observer2]:
            if obs:
                obs.stop()
                obs.join()
