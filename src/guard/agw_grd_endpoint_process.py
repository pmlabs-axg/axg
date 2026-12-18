# -*- coding: utf-8 -*-
"""
agentgateway PII endpoint rule processing

Features:
    1. Parse the rules JSON and check for duplicate keywords across rules
    2. Write each rule to the guard_pii DB table (keywords stored as-is, not split)

JSON input format:
{
  "enabled": true,
  "rules": [
    {
      "keyword": "_PHONE_NUMBER",
      "replacement": "-",
      "action": "mask"
    },
    {
      "keyword": "alice;bob;charlie",
      "replacement": "<employee>",
      "action": "reject"
    }
  ]
}

guard_pii table structure:
  id         INT AUTO_INCREMENT PRIMARY KEY
    name       VARCHAR(100)  - LLM name (default "default")
  direction  VARCHAR(20)   — request / response
  action     VARCHAR(20)   — reject / mask
    isbuiltin  BOOLEAN       - True when keyword starts with _
    keyword    VARCHAR(500)  - keywords (may contain semicolon-separated terms)
    mask       VARCHAR(200)  - replacement string
"""

import logging
logger = logging.getLogger(__name__)

import copy
import json
import os
import shutil
import sys
import tempfile
from pathlib import Path

import pymysql
from pymysql import MySQLError

import yaml


class _NoAliasDumper(yaml.Dumper):
    """Disable PyYAML anchors/aliases so identical dicts are not emitted as &id001 / *id001."""
    def ignore_aliases(self, data):
        return True

# Add the current directory to sys.path so sibling modules are importable
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from agw_grd_pii_table import (
    check_guard_pii_exists,
    create_guard_pii_table,
    insert_guard_pii_item,
    delete_guard_pii_item_by_direction,
    find_guard_pii_items_by_direction,
    DB_CONFIG,
)
from agw_grd_llm_tables import (
    check_guard_model_exists,
    create_guard_model_table,
    insert_guard_model_item,
    upsert_guard_model_item,
    find_all_guard_model_item,
    delete_guard_model_item_by_model,
    check_guard_llm_config_exists,
    create_guard_llm_config_table,
    upsert_guard_llm_config,
    find_guard_llm_config,
    delete_guard_llm_config,
)

# --- mask_custom JSON file path ---
MASK_KEYWORDS_FILE_MAP = {
    "request": os.environ.get(
        "REQUEST_KEYWORDS_FILE",
        os.path.join(os.path.dirname(os.path.abspath(__file__)), "request_keywords.json")
    ),
    "response": os.environ.get(
        "RESPONSE_KEYWORDS_FILE",
        os.path.join(os.path.dirname(os.path.abspath(__file__)), "response_keywords.json")
    ),
}

# --- YAML config file path ---
CONFIG_YAML_PATH = os.environ.get(
    "CONFIG_YAML_FILE",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "lib", "agentgateway", "config.yaml")
)

# --- builtin keyword mapping: _XXX -> YAML builtin name ---
BUILTIN_KEYWORD_MAP = {
    "_PHONE_NUMBER": "phoneNumber",
    "_EMAIL": "email",
    "_CN_ID_CARD": "cnIdCard",
}

# --- Global enabled state ---
GUARD_ENABLED_STATUS = {"request": False, "response": False}


# --- LLM Guard config (persisted in guard_llm_config) ---

def _load_llm_guard_config():
    """
    Read config from guard_llm_config and return a normalized dict.
    directions is stored as a comma-separated string in the DB and returned as a list.
    """
    ok, row = find_guard_llm_config()
    if not ok or not row:
        return {
            "enabled": False,
            "directions": [],
            "model_kind": "general",
            "model_name": None,
            "mode": None,
        }
    directions_str = row.get("directions", "") or ""
    return {
        "enabled": bool(row.get("enabled", False)),
        "directions": [d.strip() for d in directions_str.split(",") if d.strip()],
        "model_kind": row.get("model_kind", "general"),
        "model_name": row.get("model_name") or None,
        "mode": row.get("mode") or None,
    }


def get_llm_guard_config():
    """
    Return the current LLM Guard config.
    Returns: (True, config_dict)
    """
    return True, _load_llm_guard_config()


def get_llm_guard_model_kind():
    """Return the current model_kind"""
    return _load_llm_guard_config()["model_kind"]


def get_llm_guard_model_name():
    """Return the current model_name"""
    return _load_llm_guard_config()["model_name"]


def check_llm_model_in_use(model_name):
    """
    Check whether the given model is currently used by LLM Guard.

    Rule: model_name equals the current model_name in guard_llm_config
    and the config is enabled (enabled=true) -> "in use".

    Args: model_name
    Returns: (True, in_use) on success; in_use is True/False
                   (False, err_msg) when params are missing or the query fails
    """
    if not model_name:
        return False, "model_name is required"

    try:
        cfg = _load_llm_guard_config()
    except Exception as e:
        logger.info(f"ERR: check_llm_model_in_use failed to load config: {e}")
        return False, f"Failed to load guard config: {e}"

    configured_name = cfg.get("model_name")
    in_use = bool(cfg.get("enabled")) and bool(configured_name) and configured_name == model_name
    return True, in_use


def process_llm_model_use(model_name):
    """
    Handle GET /guard/llm/model_use: return whether the model is used by LLM Guard.

    Args: model_name (query param)
    Returns: (result, msg, status_code)
        - success: (True, in_use_bool, 200), in_use_bool is True/False
        - failure: (False, error text, 400)
    """
    if not model_name:
        msg = "model_name is required"
        logger.info(f"ERR: {msg}")
        return False, msg, 400

    ok, in_use = check_llm_model_in_use(model_name)
    if not ok:
        logger.info(f"ERR: {in_use}")
        return False, in_use, 400

    return True, in_use, 200


def process_llm_guard(json_data):
    """
    Handle POST /guard/llm.

    enabled=false: clear all config and reset to defaults
    enabled=true:  validate and save directions / model_kind / model_name

    Returns: (bool, str, int) - (True, "success message", 200) or (False, "error text", 400)
    """
    if not isinstance(json_data, dict):
        return False, "Request body must be a JSON object", 400

    enabled = json_data.get("enabled", False)

    # -- enabled=false: clear all config + remove yaml webhook --
    if not enabled:
        # Remove the webhook from config.yaml (empty directions list -> remove both directions)
        yaml_ok, yaml_msg = _sync_llm_guard_yaml_webhook([])
        if not yaml_ok:
            logger.info(f"WARN: Failed to remove webhook from config.yaml: {yaml_msg}")

        delete_guard_llm_config()
        msg = "LLM guard disabled, all config cleared"
        logger.info(f" --- {msg} --- ")
        return True, msg, 200

    # -- enabled=true: validate and save --

    # 1. directions: at least one, only input/output
    directions = json_data.get("directions", [])
    if not directions or not isinstance(directions, list):
        return False, "directions is required and must be a non-empty array", 400
    valid_dirs = {"input", "output"}
    for d in directions:
        if d not in valid_dirs:
            return False, f"Invalid direction: {d}, must be 'input' or 'output'", 400

    # 2. model_kind: only general is supported (remote OpenAI-compatible API)
    model_kind = json_data.get("model_kind", "")
    if model_kind != "general":
        return False, f"Invalid model_kind: {model_kind}, must be 'general'", 400

    # 3. model_name: required
    model_name = json_data.get("model_name", None)
    if not model_name:
        return False, "model_name is required when enabled=true", 400

    # 4. mode: deprecated, always None; accept null from clients for compatibility
    mode = json_data.get("mode", None)
    if mode is not None:
        logger.info(f"WARN: field 'mode' is deprecated and ignored, got {mode!r}")
    mode = None

    # -- First sync the webhook guardrail in config.yaml --
    yaml_ok, yaml_msg = _sync_llm_guard_yaml_webhook(directions)
    if not yaml_ok:
        return False, f"Failed to update config.yaml webhook: {yaml_msg}", 500

    # -- Then save to the database (directions list -> comma-separated string) --
    item = {
        "enabled": True,
        "directions": ",".join(directions),
        "model_kind": model_kind,
        "model_name": model_name,
        "mode": mode,
    }
    ok = upsert_guard_llm_config(item)
    if not ok:
        return False, "Failed to save LLM guard config to database", 500

    msg = f"LLM guard enabled: directions={directions}, model_kind={model_kind}, model_name={model_name}, mode={mode}"
    logger.info(f" --- {msg} --- ")
    return True, msg, 200


# --- LLM Guard webhook target (must match agw_grd_llm_check_webhook.py) ---
LLM_GUARD_WEBHOOK_HOST = "127.0.0.1:50011"


def _sync_llm_guard_yaml_webhook(directions):
    """
    Sync the webhook rule under llm.policies.guardrails in config.yaml for the given directions.

    Rules:
    - directions contains "input"  -> append the webhook target to the request list (if absent)
    - directions contains "output" -> append the webhook target to the response list (if absent)
    - otherwise remove the webhook entry for that direction (matching webhook/target/host only)
    - do not touch other guardrail rules (promptGuard, PII mask, etc.)
    - keep the webhook entry at the end of the request/response list

    Returns: (True, None) or (False, "error description")
    """
    if not os.path.exists(CONFIG_YAML_PATH):
        msg = f"config.yaml not found: {CONFIG_YAML_PATH}"
        logger.info(f"ERR: {msg}")
        return False, msg

    try:
        with open(CONFIG_YAML_PATH, "r", encoding="utf-8") as f:
            config = yaml.safe_load(f)
    except Exception as e:
        logger.info(f"ERR: Failed to read {CONFIG_YAML_PATH}: {e}")
        return False, f"Failed to read config.yaml: {e}"

    if not isinstance(config, dict):
        return False, "config.yaml is empty or invalid"

    # llm must exist
    if not config.get("llm"):
        return False, "llm is not enabled, please enable llm first"

    llm = config["llm"]

    # Create llm.policies / llm.policies.guardrails if missing
    if not isinstance(llm.get("policies"), dict):
        llm["policies"] = {}
    llm_policies = llm["policies"]
    if not isinstance(llm_policies.get("guardrails"), dict):
        llm_policies["guardrails"] = {}
    guardrails = llm_policies["guardrails"]

    # Fixed shape of the webhook entry
    webhook_entry = {"webhook": {"target": {"host": LLM_GUARD_WEBHOOK_HOST}}}

    # direction -> yaml key mapping
    direction_map = {"input": "request", "output": "response"}

    for direction_key, yaml_key in direction_map.items():
        has_direction = direction_key in directions

        # Existing rule list for this direction (excluding webhooks)
        existing = guardrails.get(yaml_key, [])
        if not isinstance(existing, list):
            existing = []

        # Split entries: LLM guard webhook (50011) / other webhooks (e.g. 50010 PII) / non-webhooks (regex etc.)
        llm_guard_entries = []
        other_webhook_entries = []
        non_webhook_entries = []
        for item in existing:
            if isinstance(item, dict) and "webhook" in item:
                host = item.get("webhook", {}).get("target", {}).get("host", "")
                if host == LLM_GUARD_WEBHOOK_HOST:
                    llm_guard_entries.append(item)
                else:
                    other_webhook_entries.append(item)
            else:
                non_webhook_entries.append(item)

        if has_direction:
            # Webhook needed: non-webhooks first, then other webhooks, LLM guard webhook always last
            if not llm_guard_entries:
                # No LLM webhook yet: append one
                new_list = non_webhook_entries + other_webhook_entries + [webhook_entry]
            else:
                # LLM webhook exists: keep it last
                new_list = non_webhook_entries + other_webhook_entries + llm_guard_entries
            guardrails[yaml_key] = new_list
        else:
            # Webhook not needed: keep non-webhook entries only
            if non_webhook_entries:
                guardrails[yaml_key] = non_webhook_entries
            else:
                guardrails.pop(yaml_key, None)

    # Clean empty nested structures: remove request/response when empty, remove guardrails when empty
    for yaml_key in ("request", "response"):
        if yaml_key in guardrails and not guardrails[yaml_key]:
            del guardrails[yaml_key]
    if not guardrails:
        llm_policies.pop("guardrails", None)
    if not llm_policies:
        llm.pop("policies", None)

    # Atomic write
    try:
        fd, tmp_path = tempfile.mkstemp(
            suffix=".tmp", prefix=".config_yaml_",
            dir=str(Path(CONFIG_YAML_PATH).parent)
        )
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                yaml.dump(config, f, default_flow_style=False, allow_unicode=True, sort_keys=False, Dumper=_NoAliasDumper)
            os.replace(tmp_path, CONFIG_YAML_PATH)
        except BaseException:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
            raise
        logger.info(f" --- LLM guard webhook synced: directions={directions} → {CONFIG_YAML_PATH} --- ")
    except IOError as e:
        logger.info(f"ERR: Failed to write {CONFIG_YAML_PATH}: {e}")
        return False, f"Failed to write config.yaml: {e}"

    return True, None


def _build_prompt_guard_policies(classified, direction):
    """
    Build the promptGuard policies list from classified.

    classified shape:
        classified["reject"]      - reject entries
        classified["mask_default"] - mask entries (builtin + <masked>)
        classified["mask_custom"] - mask_custom entries

    direction: request / response

    Returns the policies list, e.g.:
      [
        {"regex": {"action": "reject", "rules": [...]}},
        {"regex": {"action": "mask", "rules": [...]}},
        {"webhook": {"target": {"host": "127.0.0.1:50010"}}}
      ]
    """
    policies = []

    # reject: one regex with action reject
    if classified["reject"]:
        rules = []
        for entry in classified["reject"]:
            keyword = entry["keyword"]
            # Check whether builtin
            if keyword in BUILTIN_KEYWORD_MAP:
                rules.append({"builtin": BUILTIN_KEYWORD_MAP[keyword]})
            else:
                rules.append({"pattern": keyword})
        policies.append({"regex": {"action": "reject", "rules": rules}})

    # mask_default: one regex with action mask
    if classified["mask_default"]:
        rules = []
        for entry in classified["mask_default"]:
            keyword = entry["keyword"]
            if keyword in BUILTIN_KEYWORD_MAP:
                rules.append({"builtin": BUILTIN_KEYWORD_MAP[keyword]})
            else:
                rules.append({"pattern": keyword})
        policies.append({"regex": {"action": "mask", "rules": rules}})

    # mask_custom: one webhook when non-empty
    if classified["mask_custom"]:
        policies.append({
            "webhook": {"target": {"host": "127.0.0.1:50010"}}
        })

    return policies


def _update_yaml_prompt_guard(classified, direction):
    """
    Fully replace the promptGuard rules for the given direction in config.yaml llm.policies.guardrails.

    Rule mount path:
      llm:
        port: 4000
        models: [...]
        providers: []
        virtualModels: []
        policies:
          guardrails:
            request:
            - regex:
                action: reject
                rules:
                - builtin: email
                - builtin: phoneNumber
            - webhook:
                target:
                  host: 127.0.0.1:50010

    Preconditions:
        - Top-level llm must exist (LLM service enabled), otherwise return an English error.
        - Auto-create llm.policies if missing.

    Returns: (True, None) or (False, English error message)
    """
    if not os.path.exists(CONFIG_YAML_PATH):
        msg = "config.yaml not found"
        logger.info(f"ERR: {msg}: {CONFIG_YAML_PATH}")
        return False, msg

    try:
        with open(CONFIG_YAML_PATH, "r", encoding="utf-8") as f:
            config = yaml.safe_load(f)
    except Exception as e:
        logger.info(f"ERR: Failed to read {CONFIG_YAML_PATH}: {e}")
        return False, f"Failed to read config.yaml: {e}"

    if not isinstance(config, dict):
        msg = "config.yaml is empty or invalid"
        logger.info(f"ERR: {msg}")
        return False, msg

    # Top-level llm must exist (LLM service enabled)
    if not config.get("llm"):
        msg = "llm is not enabled, please enable llm first"
        logger.info(f"ERR: {msg}")
        return False, msg

    llm = config["llm"]

    # Create llm.policies if missing
    if not isinstance(llm.get("policies"), dict):
        llm["policies"] = {}
    llm_policies = llm["policies"]

    # Create llm.policies.guardrails if missing
    if not isinstance(llm_policies.get("guardrails"), dict):
        llm_policies["guardrails"] = {}
    guardrails = llm_policies["guardrails"]

    # Build guardrail content; replace only promptGuard entries for this direction, keep others (e.g. LLM guard webhook)
    new_policies = _build_prompt_guard_policies(classified, direction)

    # Split existing entries: regex + 50010 webhook (PII mask) -> replace; other webhooks (e.g. 50011 LLM guard) -> keep
    existing = guardrails.get(direction, [])
    if not isinstance(existing, list):
        existing = []

    pii_webhook_host = "127.0.0.1:50010"
    llm_guard_webhook_host = "127.0.0.1:50011"
    llm_guard_entries = []  # LLM guard webhook; lowest priority, placed last
    other_entries = []      # other entries to keep
    for item in existing:
        if isinstance(item, dict):
            if "regex" in item:
                continue  # PII regex entry, replaced
            if "webhook" in item:
                host = item.get("webhook", {}).get("target", {}).get("host", "")
                if host == pii_webhook_host:
                    continue  # PII mask webhook, replaced
                if host == llm_guard_webhook_host:
                    llm_guard_entries.append(item)  # LLM guard webhook, collected separately
                    continue
        other_entries.append(item)

    # Merge: other kept entries first, new promptGuard entries next, LLM guard webhook always last
    merged = other_entries + new_policies + llm_guard_entries

    if merged:
        guardrails[direction] = merged
    else:
        guardrails.pop(direction, None)

    # Clean empty nested structures to keep config tidy
    if not guardrails:
        llm_policies.pop("guardrails", None)
    if not llm_policies:
        llm.pop("policies", None)

    try:
        fd, tmp_path = tempfile.mkstemp(
            suffix=".tmp", prefix=".config_yaml_",
            dir=str(Path(CONFIG_YAML_PATH).parent)
        )
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                yaml.dump(config, f, default_flow_style=False, allow_unicode=True, sort_keys=False, Dumper=_NoAliasDumper)
            os.replace(tmp_path, CONFIG_YAML_PATH)
        except BaseException:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
            raise
        logger.info(f" --- YAML guardrails updated ({direction}) in {CONFIG_YAML_PATH} --- ")
    except IOError as e:
        logger.info(f"ERR: Failed to write {CONFIG_YAML_PATH}: {e}")
        return False, f"Failed to write config.yaml: {e}"

    return True, None


def _normalize_keyword(keyword_str):
    """
    Sanitize a keyword string: trim leading/trailing ";", collapse ";;" into ";".
    Example: ";;alice;bob;;charlie;" -> "alice;bob;charlie"
    Returns the sanitized string
    """
    if not keyword_str:
        return keyword_str
    # Split on ";", drop empty tokens and whitespace, rejoin with a single ";"
    parts = [p.strip() for p in keyword_str.split(";") if p.strip()]
    return ";".join(parts)


def _validate_input(json_data, direction):
    """
    Validate input: JSON format, enabled state, non-empty rules.
    Also sanitize each rule keyword (remove extra semicolons).
    Returns (True, rules_list) or (False, None)
    """
    if not isinstance(json_data, dict):
        logger.info("ERR: json_data must be a dict")
        return False, None

    enabled = json_data.get("enabled", False)
    if not enabled:
        return True, None  # Special: enabled=false is handled by _handle_disabled

    rules = json_data.get("rules", [])
    if not rules:
        return True, []  # enabled=true but no rules: update global state only

    # Sanitize each rule keyword
    for rule in rules:
        if "keyword" in rule:
            original = rule["keyword"]
            cleaned = _normalize_keyword(original)
            if original != cleaned:
                rule["keyword"] = cleaned
                logger.info(f"WARN: keyword cleaned: '{original}' → '{cleaned}'")

    return True, rules


def _backup_file(filepath):
    """Back up a file and return the backup path, or None if the file does not exist."""
    if filepath and os.path.exists(filepath):
        backup = filepath + ".bak"
        shutil.copy2(filepath, backup)
        return backup
    return None


def _restore_backup(backup_path):
    """Restore the original file from backup, then delete the backup."""
    if backup_path and os.path.exists(backup_path):
        original = backup_path[:-4]  # Remove ".bak"
        shutil.copy2(backup_path, original)
        os.unlink(backup_path)


def _cleanup_backup(backup_path):
    """Delete the backup file (cleanup on success)."""
    if backup_path and os.path.exists(backup_path):
        try:
            os.unlink(backup_path)
        except OSError:
            pass


def _handle_disabled(direction):
    """
    When enabled=false: clear the database, JSON file, and YAML config.
    Returns: True
    """
    logger.info("PII rules disabled, deleting all rules for direction=%s", direction)
    delete_guard_pii_item_by_direction(direction)
    # Clear the mask_custom JSON file for this direction
    _save_mask_custom_json({"mask_custom": []}, direction)
    # Clear the YAML guardrails config for this direction
    empty_classified = {"reject": [], "mask_default": [], "mask_custom": []}
    ok_update, update_msg = _update_yaml_prompt_guard(empty_classified, direction)
    if not ok_update:
        logger.info(f"WARN: failed to clear YAML guardrails: {update_msg}")
    return True


def _check_duplicate_keywords(rules):
    """
    Check for duplicate keywords in the rules list.
    If a keyword contains ";", split into sub-keywords and check each one.
    Returns None (no duplicates) or an error description string.
    """
    seen = {}  # sub_keyword -> (rule_idx, full_keyword_str)
    for idx, rule in enumerate(rules):
        keyword_str = rule.get("keyword", "")
        if not keyword_str:
            continue
        # Split keyword into sub-keywords by ";"
        sub_keywords = keyword_str.split(";")
        for sub_kw in sub_keywords:
            sub_kw = sub_kw.strip()
            if not sub_kw:
                continue
            if sub_kw in seen:
                prev_idx, prev_full = seen[sub_kw]
                err_msg = f"Duplicate keyword '{sub_kw}' found in rule[{prev_idx}]('{prev_full}') and rule[{idx}]('{keyword_str}')"
                logger.info(f"ERR: {err_msg}")
                return err_msg
            seen[sub_kw] = (idx, keyword_str)
    return None


def _insert_and_classify(rules, direction):
    """
    Ensure guard_pii exists; use a single transaction to clear old data and insert each row.

    Returns (True, classified_dict, conn) or (False, None, None).
           Caller commits conn after all steps succeed, or rolls back on failure.
    """
    if not check_guard_pii_exists():
        create_guard_pii_table()

    conn = None
    cursor = None
    try:
        _db_config = {**DB_CONFIG, "autocommit": False}
        conn = pymysql.connect(**_db_config)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        # Clear old data for this direction
        cursor.execute("DELETE FROM guard_pii WHERE direction = %s", (direction,))

        classified = {"reject": [], "mask_default": [], "mask_custom": []}

        for rule in rules:
            keyword_str = rule.get("keyword", "")
            replacement = rule.get("replacement", "")
            action = rule.get("action", "")

            isbuiltin = keyword_str.startswith("_")

            # Compute priority (which also determines the classified bucket)
            if action == "reject":
                priority = 1
                category = "reject"
            elif action == "mask":
                if isbuiltin or replacement == "<masked>":
                    priority = 2
                    category = "mask_default"
                else:
                    priority = 3
                    category = "mask_custom"
            else:
                priority = 0
                category = None

            item = {
                "direction": direction,
                "action": action,
                "isbuiltin": isbuiltin,
                "keyword": keyword_str,
                "mask": replacement,
                "name": "default",
                "priority": priority,
            }

            fields = list(item.keys())
            set_clause = ", ".join(fields)
            placeholders = ", ".join(["%s"] * len(fields))
            params = tuple(item.values())

            cursor.execute(
                f"INSERT INTO guard_pii ({set_clause}) VALUES ({placeholders})",
                params
            )

            keyword_regex = keyword_str.replace(";", "|")
            entry = {"keyword": keyword_regex, "mask": replacement, "priority": priority}

            if category:
                classified[category].append(entry)

        return True, classified, conn

    except MySQLError as e:
        logger.info(f"ERR: Database operation failed: {e}")
        if conn:
            try:
                conn.rollback()
            except Exception:
                pass
            try:
                conn.close()
            except Exception:
                pass
        return False, None, None


def _save_mask_custom_json(classified, direction):
    """
    Write classified["mask_custom"] to the JSON file for this direction.
    Write an empty list when mask_custom is empty.

    Returns True / False
    """
    filepath = MASK_KEYWORDS_FILE_MAP.get(direction)
    if not filepath:
        return True

    if classified["mask_custom"]:
        replacements = [
            {"keyword": e["keyword"], "replacement": e["mask"]}
            for e in classified["mask_custom"]
        ]
        data = {"replacements": replacements}
        count = len(replacements)
    else:
        data = {"replacements": []}
        count = 0

    try:
        fd, tmp_path = tempfile.mkstemp(
            suffix=".tmp", prefix=".mask_keywords_",
            dir=str(Path(filepath).parent)
        )
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False, indent=2)
            os.replace(tmp_path, filepath)
        except BaseException:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
            raise
        logger.info(f" --- mask_custom saved to {filepath} ({count} items) --- ")
    except IOError as e:
        logger.info(f"ERR: Failed to write {filepath}: {e}")
        return False

    return True


def get_pii_rules(direction="request"):
    """
    Query guard_pii rules for the given direction and return the POST payload format.

    Returns (True/False, rules_data)
        rules_data shape: {"enabled": true, "rules": [...]}
    """
    ok, rows = find_guard_pii_items_by_direction(direction)
    if not ok:
        return None, None

    rules = []
    for row in rows:
        rules.append({
            "keyword": row.get("keyword", ""),
            "replacement": row.get("mask", ""),
            "action": row.get("action", ""),
            "priority": row.get("priority", 0),
        })

    return True, {"enabled": GUARD_ENABLED_STATUS.get(direction, False), "rules": rules}


def process_pii_rules(json_data, direction="request"):
    """
    Parse the PII rule JSON, validate it, write guard_pii, and update config files.
    Everything (DB + files) is treated as one transaction: roll back completed steps on any failure.

    Args:
        json_data - dict containing enabled and rules
        direction - direction (request / response)
    Returns: (bool, str, int) - (True, "success message", 200) or (False, "error text", 400/500)
        400: user input error (format, duplicate keywords, etc.)
        500: internal error (database, file write, etc.)
    """
    # -- Validate input --
    ok, rules = _validate_input(json_data, direction)
    if not ok:
        return False, "Invalid input: json_data must be a dict with rules", 400
    if rules is None:
        # enabled=false: clear
        GUARD_ENABLED_STATUS[direction] = False
        if _handle_disabled(direction):
            return True, "PII rules disabled, all rules cleared", 200
        return False, "Failed to clear PII rules", 500

    # -- Update global enabled state --
    GUARD_ENABLED_STATUS[direction] = True

    # enabled=true with no rules: save global state only
    if not rules:
        return True, "Enabled, no rules provided", 200

    # -- Save the original rules (for DB write) --
    original_rules = copy.deepcopy(json_data.get("rules", []))

    # -- 1. Check duplicate keywords --
    dup_error = _check_duplicate_keywords(rules)
    if dup_error:
        return False, dup_error, 400

    # -- Back up files about to be modified --
    json_filepath = MASK_KEYWORDS_FILE_MAP.get(direction)
    json_backup = _backup_file(json_filepath)
    yaml_backup = _backup_file(CONFIG_YAML_PATH)

    # -- 2. Write to DB and classify (original keywords, transactional connection, uncommitted) --
    ok, classified, conn = _insert_and_classify(original_rules, direction)
    if not ok:
        _cleanup_backup(json_backup)
        _cleanup_backup(yaml_backup)
        return False, "Database operation failed", 500

    success = False
    try:
        # -- 3. Write mask_custom to the JSON file --
        if not _save_mask_custom_json(classified, direction):
            logger.info("ERR: _save_mask_custom_json failed, rolling back")
            return False, "Failed to save mask_custom JSON file", 500

        # -- 4. Fully update config.yaml llm.policies.guardrails --
        ok_update, update_msg = _update_yaml_prompt_guard(classified, direction)
        if not ok_update:
            logger.info("ERR: _update_yaml_prompt_guard failed, rolling back")
            return False, update_msg or "Failed to update config.yaml guardrails", 500

        # -- All succeeded: commit the DB transaction, clean up backups --
        conn.commit()
        success = True
        msg = f"PII rules processed successfully ({len(rules)} rules, direction={direction})"
        logger.info(f" --- {msg} --- ")
        return True, msg, 200
    finally:
        try:
            if not success and conn:
                conn.rollback()
            if conn:
                conn.close()
        except Exception:
            pass

        if success:
            _cleanup_backup(json_backup)
            _cleanup_backup(yaml_backup)
        else:
            # Restore file backups on failure
            _restore_backup(json_backup)
            _restore_backup(yaml_backup)

def sync_llm_models():
    """
    Read llm.models from config.yaml and fully sync the guard_model table.

    provider has two forms:
        1. provider.reference: <name>  -> take apiKey/baseUrl from llm.providers[].params
        2. provider.custom + params.apiKey/baseUrl -> inline model credentials

    Sync strategy (runs on every call):
        - upsert: write/update config.yaml models in guard_model (unique key model)
        - cleanup: delete guard_model rows for models no longer in config.yaml (orphans)

    Returns: (True, model_list) or (False, error_msg)
        model_list shape: [{"name": "example-model"}, ...]
    """
    if not os.path.exists(CONFIG_YAML_PATH):
        msg = "config.yaml not found"
        logger.info(f"ERR: {msg}: {CONFIG_YAML_PATH}")
        return False, msg

    try:
        with open(CONFIG_YAML_PATH, "r", encoding="utf-8") as f:
            config = yaml.safe_load(f)
    except Exception as e:
        logger.info(f"ERR: Failed to read {CONFIG_YAML_PATH}: {e}")
        return False, f"Failed to read config.yaml: {e}"

    if not isinstance(config, dict):
        msg = "config.yaml is empty or invalid"
        logger.info(f"ERR: {msg}")
        return False, msg

    llm = config.get("llm")
    if not llm:
        msg = "llm is not enabled in config.yaml"
        logger.info(f"ERR: {msg}")
        return False, msg

    models = llm.get("models", [])
    providers = llm.get("providers", [])

    # -- 1. Build provider credential map: provider_name -> (apiKey, baseUrl) --
    provider_cred_map = {}
    for p in providers:
        pname = p.get("name", "")
        params = p.get("params", {})
        if pname:
            provider_cred_map[pname] = (params.get("apiKey", ""), params.get("baseUrl", ""))

    # -- 2. Write guard_model: resolve effective credentials per model --
    if not check_guard_model_exists():
        create_guard_model_table()

    model_list = []
    for m in models:
        model_name = m.get("name", "")
        if not model_name:
            logger.info(f"WARN: skip model with empty name: {m}")
            continue

        provider_info = m.get("provider", {})
        params_info = m.get("params", {})

        api_key = ""
        base_url = ""

        if isinstance(provider_info, dict):
            # Case 1: reference -> look up credentials in provider_cred_map
            ref = provider_info.get("reference", "")
            if ref:
                api_key, base_url = provider_cred_map.get(ref, ("", ""))
            # Case 2: custom -> take credentials from the model's own params
            elif provider_info.get("custom") is not None:
                api_key = params_info.get("apiKey", "")
                base_url = params_info.get("baseUrl", "")

        item = {
            "model": model_name,
            "apiKey": api_key,
            "baseurl": base_url,
        }
        ok, action = upsert_guard_model_item(item)
        if not ok:
            logger.info(f"WARN: sync_llm_models skip model '{model_name}': {action}")
            continue
        model_list.append({"name": model_name})

    # -- 3. Full sync: delete model rows no longer in config.yaml --
    config_names = {m.get("name", "") for m in models if m.get("name")}
    all_ok, rows = find_all_guard_model_item()
    if all_ok and rows:
        for row in rows:
            db_model = row.get("model", "")
            if db_model and db_model not in config_names:
                if delete_guard_model_item_by_model(db_model):
                    logger.info(f"INFO: sync_llm_models remove orphan model '{db_model}' from guard_model")
                else:
                    logger.info(f"WARN: failed to remove orphan model '{db_model}'")

    logger.info(f" --- sync_llm_models: {len(model_list)} models --- ")
    return True, model_list


# -------------------------- Test examples --------------------------
if __name__ == "__main__":

    test_data = {
        "enabled": True,
        "rules": [
            {
                "keyword": "_PHONE_NUMBER",
                "replacement": "-",
                "action": "reject"
            },
            {
                "keyword": "_EMAIL",
                "replacement": "-",
                "action": "mask"
            },
            {
                "keyword": "_CN_ID_CARD",
                "replacement": "-",
                "action": "mask"
            },
            {
                "keyword": "alice;bob;charlie",
                "replacement": "<employee>",
                "action": "reject"
            },
            {
                "keyword": "project-a;project-b",
                "replacement": "<project>",
                "action": "reject"
            }
        ]
    }

    ret = process_pii_rules(test_data, direction="request")
    logger.info(f"Result: {ret}")
