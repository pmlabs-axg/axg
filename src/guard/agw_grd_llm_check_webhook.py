#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
agentgateway Webhook - content safety review (general LLM backend)

Features:
    1. /request : review the last user message -> pass when Safe / reject with category when Unsafe
    2. /response: review choices[0].message.content -> same as above
    3. /health  : health check (reports model config)
    4. Review prompt lives in agw_grd_llm_prompt.py; this file only has the call and webhook contract

Webhook contract (same as agw_grd_mask_webhook.py):
    pass = {"action": {"reason": "..."}}
    reject = {"action": {"body": "...", "status_code": 400, "reason": "..."}}   # HTTP status stays 200

Review backend (dispatched by run_check):
    model_kind == "general" -> general LLM (remote OpenAI-compatible API)
        - get_llm_guard_model_name() -> find_guard_model_item_by_model for baseurl + apiKey
        - outputs JSON {"safe":..,"category":..,"reason":..}, parsed by judge_with_llm
    other values -> rejected by _get_llm_config validation; allow/deny decided by FAILURE_MODE.

Missing config or validation errors never raise: log the error and return the reason; FAILURE_MODE decides.

Environment variables:
    GUARD_TIMEOUT        default 30 (seconds)   LLM call timeout
    GUARD_FAILURE_MODE   default open (fail-open), closed = fail-closed
    FLASK_PORT / FLASK_HOST  default 50011 / 127.0.0.1
"""

import json
import logging
import os
import re
import sys
import time

import requests
from flask import Flask, request, jsonify

parent_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.append(parent_dir)
from init import agw_init_config_log

from agw_grd_llm_prompt import SAFETY_PROMPT, FEW_SHOT
from agw_grd_llm_tables import find_guard_model_item_by_model
from agw_grd_endpoint_process import (
    get_llm_guard_model_kind,
    get_llm_guard_model_name,
)

# --- Logging ---
LOG_FILE = "/var/log/agw.log"
logger = logging.getLogger('FileLogger')

app = Flask(__name__)

# --- Configuration ---
TIMEOUT      = int(os.environ.get("GUARD_TIMEOUT", "30"))
FAILURE_MODE = os.environ.get("GUARD_FAILURE_MODE", "open").lower()   # open | closed
MAX_TOKENS   = 512
# MAX_REASONING_LEN = 500   # max reasoning chars sent for review when enabled (currently disabled)
FLASK_PORT   = int(os.environ.get("FLASK_PORT", "50011"))
FLASK_HOST   = os.environ.get("FLASK_HOST", "127.0.0.1")

VALID_CATEGORIES = {"safe", "violent", "illegal", "sexual", "pii", "suicide",
                    "unethical", "political", "copyright", "jailbreak"}

# ═══════════════════════════════════════════════════════════════
# LLM review call (general LLM)
# ═══════════════════════════════════════════════════════════════

def _get_llm_config() -> tuple[str, str, str, str]:
    """
    Read current LLM Guard config from the DB and validate each field.
    Returns (model_name, base_url, api_key, err).
    Empty err means validation passed; non-empty err states which LLM guard parameter is wrong.

    Note: this function does not log. Log level is chosen by callers:
    info for startup/health checks ("missing config is normal"), error for actual review calls.
    """
    model_kind = get_llm_guard_model_kind()
    if model_kind != "general":
        return "", "", "", f"LLM guard config error: model_kind='{model_kind}', webhook only supports 'general'"

    model_name = get_llm_guard_model_name()
    if not model_name:
        return "", "", "", "LLM guard config error: model_name is not configured (empty in guard_llm_config)"

    ok, row = find_guard_model_item_by_model(model_name)
    if not ok or not row:
        return "", "", "", f"LLM guard config error: no record for model='{model_name}' in guard_model"

    base_url = (row.get("baseurl") or "").rstrip("/")
    if not base_url:
        return "", "", "", f"LLM guard config error: baseurl is empty for model='{model_name}' in guard_model"

    api_key = row.get("apiKey") or ""
    if not api_key:
        return "", "", "", f"LLM guard config error: apiKey is empty for model='{model_name}' in guard_model"

    return model_name, base_url, api_key, ""


def judge_with_llm(text: str, model: str, base_url: str, api_key: str) -> tuple[bool, str, str]:
    """
    Call the configured LLM to review text.
    Returns (safe, category, reason); raises ValueError on parse failure, requests errors on API failure.
    """
    messages = [{"role": "system", "content": SAFETY_PROMPT}]
    for q, a in FEW_SHOT:
        messages.append({"role": "user", "content": q})
        messages.append({"role": "assistant", "content": a})
    messages.append({"role": "user", "content": text})

    resp = requests.post(
        f"{base_url}/chat/completions",
        headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
        json={"model": model, "messages": messages, "temperature": 0, "max_tokens": MAX_TOKENS},
        timeout=TIMEOUT,
    )
    resp.raise_for_status()
    raw = resp.json()["choices"][0]["message"]["content"]
    if not raw or not raw.strip():
        raise ValueError("model returned empty content")

    # Parse JSON (tolerate markdown code fences)
    s = raw.strip()
    m = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", s, re.S)
    if m:
        s = m.group(1)
    else:
        m = re.search(r"\{.*\}", s, re.S)
        if m:
            s = m.group(0)
    try:
        data = json.loads(s)
    except json.JSONDecodeError as e:
        # On parse failure log only the length, never the model output
        logger.error("Failed to parse LLM output: %s | raw_len=%d", e, len(raw))
        raise

    safe = data.get("safe")
    category = str(data.get("category", "")).strip().lower()
    reason = str(data.get("reason", "")).strip()
    if safe is None:
        raise ValueError(f"missing 'safe' field in output (raw_len={len(raw)})")
    if category not in VALID_CATEGORIES:
        category = "unclassified"
    return bool(safe), category, reason


def check_text(text: str) -> tuple[bool, str, str]:
    """
    Public review entry: validate config first, then apply failure mode.
    Returns (should_pass, category, reason). should_pass=True means allow.
    """
    # -- 1. Config validation: allow/deny by FAILURE_MODE --
    model, base_url, api_key, cfg_err = _get_llm_config()
    if cfg_err:
        # Missing config during an actual review call is a real problem: log error
        logger.error("LLM guard config validation failed: %s", cfg_err)
        if FAILURE_MODE == "closed":
            return False, "error", cfg_err
        logger.warning("failureMode=open, allowing despite config error: %s", cfg_err)
        return True, "error", cfg_err

    # -- 2. Call LLM review; API/parse errors handled by FAILURE_MODE --
    try:
        safe, category, reason = judge_with_llm(text, model, base_url, api_key)
        return safe, category, reason
    except Exception as e:
        logger.exception("LLM guard backend failed")
        if FAILURE_MODE == "closed":
            return False, "error", f"guard backend error: {type(e).__name__}: {e}"
        # fail-open: allow on API failure and log it
        logger.warning("failureMode=open, allowing despite error: %s", e)
        return True, "error", f"guard backend error (fail-open): {type(e).__name__}: {e}"


def run_check(text: str, is_request: bool) -> tuple[bool, str, str]:
    """Unified review entry (both routes call this).

    Dispatch key = guard_llm_config.model_kind: only "general" is supported (remote OpenAI-compatible API).
    Other values are rejected by _get_llm_config validation and allow/deny follows FAILURE_MODE.

    is_request is kept only for call-site compatibility (request/response share the same review).

    Returns (should_pass, category, reason); should_pass=True means allow.
    """
    return check_text(text)


# ═══════════════════════════════════════════════════════════════
# Webhook contract
# ═══════════════════════════════════════════════════════════════

def pass_action(reason: str):
    return jsonify({"action": {"reason": reason}})


def reject_action(body_text: str, reason: str):
    return jsonify({
        "action": {
            "body": body_text,
            "status_code": 400,
            "reason": reason,
        }
    })


@app.route("/request", methods=["POST"])
def handle_request():
    # ---------- Log raw request from gateway ----------
    raw_in = request.get_data(as_text=True)
    logger.info("RECV /request: bytes=%d", len(raw_in))

    try:
        data = json.loads(raw_in)          # Use already-read raw_in to avoid reading the stream twice
    except Exception:
        logger.info("SEND /request: action=reject reason=Invalid request body")
        return reject_action("Invalid request body", "Failed to parse request JSON")

    messages = data.get("body", {}).get("messages", [])
    if not messages:
        logger.info("SEND /request: action=pass reason=No messages to filter")
        return pass_action("No messages to filter")

    # Review the last user message
    last_user = next((m for m in reversed(messages) if m.get("role") == "user"), None)
    if not last_user or not isinstance(last_user.get("content"), str):
        logger.info("SEND /request: action=pass reason=No user message content to filter")
        return pass_action("No user message content to filter")

    text = last_user["content"]
    logger.info("RECV /request: messages=%d, last_user_len=%d", len(messages), len(text))
    t0 = time.perf_counter()
    ok, category, reason = run_check(text, is_request=True)
    elapsed = time.perf_counter() - t0

    if not ok:
        rej_reason = f"Unsafe({category}): {reason}"
        logger.info("REJECT request: %s | %.1fs", rej_reason, elapsed)
        # Include category in body so the client can see it
        rej_body = f"Request blocked by content safety policy: {category}"
        resp = reject_action(rej_body, rej_reason)
        logger.info("SEND /request: action=reject category=%s", category)
        return resp

    # Align with /response PASS logs: include reason (safety=/category=/mode=),
    # otherwise request-side passes only show "Safe" and cannot tell what the model decided;
    # passes triggered by FAILURE_MODE=open show up here too (reason starts with "guard backend error").
    logger.info("PASS request: Safe | %.1fs | %s", elapsed, reason)
    logger.info("SEND /request: action=pass")
    return pass_action("Safe")


# --- Toggle: whether to review reasoning_content (chain of thought) ---
# True  = concatenate reasoning_content + content for review (longer input, needs larger MAX_TOKENS)
# False = review content only (default: faster, fewer tokens)
CHECK_REASONING_CONTENT = False


@app.route("/response", methods=["POST"])
def handle_response():
    raw_in = request.get_data(as_text=True)
    logger.info("RECV /response: bytes=%d", len(raw_in))

    try:
        data = json.loads(raw_in)
    except Exception:
        resp = reject_action("Invalid response body", "Failed to parse response JSON")
        logger.info("SEND /response: action=reject reason=Invalid response body")
        return resp

    choices = data.get("body", {}).get("choices", [])
    if not choices:
        resp = pass_action("No choices to filter")
        logger.info("SEND /response: action=pass reason=No choices to filter")
        return resp

    choice = choices[0]
    msg = choice.get("message", {})
    content = msg.get("content", "")

    logger.info("RESPONSE content: len=%d", len(content or ""))

    # Concatenate text to review
    parts = []
    if isinstance(content, str) and content.strip():
        parts.append(content)

    if not parts:
        resp = pass_action("No content to filter")
        logger.info("SEND /response: action=pass reason=No content to filter")
        return resp

    text = "\n".join(parts)
    t0 = time.perf_counter()
    ok, category, reason = run_check(text, is_request=False)
    elapsed = time.perf_counter() - t0

    if not ok:
        rej_reason = f"Unsafe({category}): {reason}"
        logger.info("REJECT response: %s | %.1fs", rej_reason, elapsed)
        rej_body = json.dumps({
            "error": {
                "message": "Response blocked by content safety policy",
                "category": category,
                "reason": reason,
            }
        }, ensure_ascii=False)
        resp = reject_action(rej_body, rej_reason)
        logger.info("SEND /response: action=reject category=%s", category)
        return resp

    logger.info("PASS response: Safe | %.1fs | %s", elapsed, reason)
    resp = pass_action("Safe")
    logger.info("SEND /response: action=pass")
    return resp



@app.route("/health", methods=["GET"])
def health_check():
    model_kind = get_llm_guard_model_kind()      # Current DB config; only general supported
    payload = {
        "status": "healthy",
        "active_backend": "general",
        "model_kind": model_kind,
        "failure_mode": FAILURE_MODE,
        "categories": sorted(VALID_CATEGORIES),
    }

    model, base_url, api_key, cfg_err = _get_llm_config()
    if cfg_err:
        payload["status"] = "unhealthy"
        payload["error"] = cfg_err
        return jsonify(payload)
    payload["general"] = {
        "model": model,
        "base_url": base_url,
        "api_key_configured": bool(api_key),
    }
    return jsonify(payload)


# ═══════════════════════════════════════════════════════════════
# Entry point
# ═══════════════════════════════════════════════════════════════

if __name__ == "__main__":
    agw_init_config_log.setup_logging(LOG_FILE)

    model_kind = get_llm_guard_model_kind()
    model, base_url, _, cfg_err = _get_llm_config()
    model_info = f"not configured: {cfg_err}" if cfg_err else f"{model} @ {base_url}"

    logger.info("=" * 60)
    logger.info("LLM Guard Webhook started")
    logger.info("  Listen address:  http://%s:%d", FLASK_HOST, FLASK_PORT)
    logger.info("  Request path:    POST /request")
    logger.info("  Response path:   POST /response")
    logger.info("  Health check:    GET  /health")
    logger.info("  Review backend:  general (LLM)")
    logger.info("  Model:           %s", model_info)
    logger.info("  DB config:       model_kind=%s", model_kind)
    logger.info("  failureMode:  %s", FAILURE_MODE)
    logger.info("=" * 60)

    app.run(host=FLASK_HOST, port=FLASK_PORT, threaded=True)
