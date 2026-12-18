"""Dashboard (first page) backend implementation.

Data sources (4 resource tables; also the concatenation order of the agents list):

        mcp_resource         -> local MCP
        agent_resource       -> local A2A
        anp_resource         -> local ANP

Two additional counters:

        LLM models   -> number of guard_model rows (sync_llm_models syncs config.yaml first)
        rules        -> number of guard_pii rows

Health status semantics (column names differ by table):

    agent_resource / mcp_resource / anp_resource -> health_status   (1=healthy / 0=unhealthy)

Latency semantics:

        Always use each table's probe_latency_seconds (stored in seconds) and output milliseconds.
        When an agent is unhealthy, probe latency is meaningless: output "-";
        healthy with no valid value (NULL = not measured / column missing / invalid) also outputs "-",
        so the field has only two forms: millisecond number or "-".

Success rate / token semantics (column names and windows differ by table):

        successRate -> local tables (agent_resource / mcp_resource / anp_resource):
                                      use success_rate (10-minute window)
        tokens      -> local tables use tokens

        Both are windowed historical stats independent of current probe health:
        output even when unhealthy; only NULL / missing column / invalid shows "-".

Note: all find_* do SELECT *, so health_status / mcp_healthy / probe_latency_seconds /
    success_rate / tokens / avg_tokens / total_success_rate / total_tokens
        come back with the row; this module adds no SQL.
"""

import logging
logger = logging.getLogger(__name__)

from pathlib import Path
import os
import sys

file_name = Path(__file__).resolve().stem

# Add agentgw_src to sys.path so "from guard import ..." works
# (same import style as agw_reg_endpoint.py).
_SRC_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _SRC_DIR not in sys.path:
    sys.path.insert(0, _SRC_DIR)

from . import agw_reg_manager as reg_manager
from guard import agw_grd_endpoint_process as grd_endpoint_process
from guard import agw_grd_llm_tables as llm_tables
from guard import agw_grd_pii_table as pii_table


# Health status strings: match agw_reg_topology /topology/data contract;
# frontend colors them via .status-online / .status-offline CSS classes.
_STATUS_ONLINE = "online"
_STATUS_OFFLINE = "offline"

# Protocol types
_PROTO_A2A = "A2A"
_PROTO_MCP = "MCP"
_PROTO_ANP = "ANP"

# Agent ownership
_LOCAL = "local"
_REMOTE = "remote"

# Numeric placeholders: "-" when latency is meaningless or rate/token is NULL
_PLACEHOLDER = "-"


def _is_healthy(item, health_key):
    """Extract the health flag from a resource row and normalize to bool.

    health_key: "health_status" (local tables) or "mcp_healthy" (remote table)
      1 / "1" / True -> True
        0 / NULL / missing column / invalid -> False (conservative: only healthy when confirmed)
    """
    if not isinstance(item, dict):
        return False
    try:
        return int(item.get(health_key)) == 1
    except (TypeError, ValueError):
        return False


def _latency_ms(item):
    """Convert probe_latency_seconds (seconds) to milliseconds with 2 decimals.

    Returns "-" when no valid value (NULL / missing column / non-numeric),
    matching the unhealthy display so the frontend does not handle null separately.
    """
    if not isinstance(item, dict):
        return _PLACEHOLDER
    raw = item.get("probe_latency_seconds")
    if raw is None:
        return _PLACEHOLDER
    try:
        return round(float(raw) * 1000, 2)
    except (TypeError, ValueError):
        return _PLACEHOLDER


def _success_rate(item, rate_key="success_rate"):
    """Convert a success rate to an integer 0..100; NULL / missing / invalid -> "-".

    rate_key: local tables use "success_rate";
                        remote table uses "total_success_rate" - it has a success_rate column
                        (10-minute window) but the dashboard never uses it.
    The DB column is DOUBLE; the API contract is an integer 0..100 without decimals, so round.
    Note 0 is valid (0% success rate) and outputs 0, not "-".
    """
    if not isinstance(item, dict):
        return _PLACEHOLDER
    raw = item.get(rate_key)
    if raw is None:
        return _PLACEHOLDER
    try:
        return int(round(float(raw)))
    except (TypeError, ValueError):
        return _PLACEHOLDER


def _tokens(item, token_key):
    """Convert tokens to an integer; NULL / missing / invalid -> "-".

    token_key: local tables use "tokens"; remote table uses "avg_tokens" (names differ).
    """
    if not isinstance(item, dict):
        return _PLACEHOLDER
    raw = item.get(token_key)
    if raw is None:
        return _PLACEHOLDER
    try:
        return int(float(raw))
    except (TypeError, ValueError):
        return _PLACEHOLDER


def _build_agent_item(item, agent_type, location, health_key, token_key,
                      rate_key="success_rate"):
    """Normalize one resource table row into a unified dashboard agent entry.

    health_key: local "health_status" / remote "mcp_healthy"
    token_key:  local "tokens"        / remote "total_tokens"
    rate_key:   local "success_rate"  / remote "total_success_rate"
    """
    if not isinstance(item, dict):
        item = {}
    healthy = _is_healthy(item, health_key)
    return {
        "name": item.get("name", "unknown"),
        "agentType": agent_type,
        "location": location,
        "status": _STATUS_ONLINE if healthy else _STATUS_OFFLINE,
        # Latency is meaningless when unhealthy: output "-"
        "probeLatencyMs": _latency_ms(item) if healthy else _PLACEHOLDER,
        # success_rate / tokens are historical stats independent of probe health:
        # output when unhealthy too; only NULL / missing / invalid shows "-"
        "successRate": _success_rate(item, rate_key),
        "tokens": _tokens(item, token_key),
    }


def _build_counts(agents):
    """Compute counters from the dashboard agent list.

    Health counters use the same vocabulary as item status (online / offline),
    so the frontend can reuse one CSS class without mapping healthy->online.

    byProtocol groups the full agent list by protocol, so:
        byProtocol.A2A + byProtocol.MCP + byProtocol.ANP == total
    remote/local fields are kept for API compatibility; remote is unsupported and always 0, local == total.
    """
    counts = {
        "total": len(agents),
        "local": 0,
        "remote": 0,
        "online": 0,
        "offline": 0,
        "byProtocol": {
            _PROTO_A2A: 0,
            _PROTO_MCP: 0,
            _PROTO_ANP: 0,
        },
    }

    for agent in agents:
        if agent["location"] == _REMOTE:
            counts["remote"] += 1
        else:
            counts["local"] += 1

        # Same vocabulary as agents[].status: online + offline == total
        if agent["status"] == _STATUS_ONLINE:
            counts["online"] += 1
        else:
            counts["offline"] += 1

        if agent["agentType"] in counts["byProtocol"]:
            counts["byProtocol"][agent["agentType"]] += 1

    return counts


def _sync_llm_models():
    """Trigger a full config.yaml -> guard_model sync.

    guard_model is not populated at startup; it is only synced when GET /guard/llm/models
    is called, so the dashboard syncs once up front to keep the model count consistent.

    Returns: True=sync ok / False=sync failed (reason logged by sync_llm_models)

    Side effect: sync_llm_models() upserts models from config.yaml and deletes orphan rows
    no longer present in config.yaml - every call writes to the DB.
    """
    try:
        ok, result = grd_endpoint_process.sync_llm_models()
    except Exception as e:
        logger.info(f"{file_name}: sync_llm_models raised: {e}")
        return False

    if not ok:
        logger.info(f"{file_name}: sync_llm_models failed: {result}")
        return False
    return True


def _get_llm_model_count():
    """LLM model count: sync config.yaml llm.models first, then count guard_model rows.

    Sync failure is not fatal: still return the current table count so the dashboard
    does not fail entirely when config.yaml lacks an llm section. Returns 0 on error.
    """
    _sync_llm_models()

    try:
        ok, rows = llm_tables.find_all_guard_model_item()
    except Exception as e:
        logger.info(f"{file_name}: count guard_model failed: {e}")
        return 0

    if not ok or not isinstance(rows, list):
        return 0
    return len(rows)


def _count_pii_rules():
    """Rule count: number of guard_pii rows.

    find_all_guard_pii_item() returns (True, [rows]) on success;
    (False, None) when the table is missing or the query fails; treat as 0, never raise.
    """
    try:
        ok, rows = pii_table.find_all_guard_pii_item()
    except Exception as e:
        logger.info(f"{file_name}: count guard_pii failed: {e}")
        return 0

    if not ok or not isinstance(rows, list):
        return 0
    return len(rows)


def get_firstpage_data():
    """Dashboard data: agent health / latency / success rate / tokens details + counters.

    Returns:
        {
            "agents": [
                {
                    "name": "xxx",            # Agent name
                    "agentType": "A2A",       # Protocol: A2A / MCP / ANP
                    "location": "local",      # Ownership: local=this gateway / remote=remote
                    "status": "online",       # Health: online / offline
                    "probeLatencyMs": 12.34,  # Latency (ms); "-" when unhealthy/not measured
                    "successRate": 88,        # Success rate (0..100 int); "-" when no data
                    "tokens": 30208           # Token usage (int); "-" when no data
                },
                ...
            ],
            "counts": {
                "total": 0,               # 1) Total registered agents (sum of all types)
                "local": 0,               #    of which local (extra field for reconciliation)
                "remote": 0,              #    remote agents (unsupported, always 0)
                "online": 0,              # 3) Online agents
                "offline": 0,             # 3) Offline agents
                "byProtocol": {           # 4) Agents per protocol
                    "A2A": 0,
                    "MCP": 0,
                    "ANP": 0
                },
                "llmModels": 0,           # 5) LLM model count (guard_model rows;
                                          #    syncs config.yaml llm.models first)
                "rules": 0                # 6) Rule count (guard_pii rows)
            }
        }

    Any data source read failure is treated as empty; never raise
    (same behavior as agw_reg_topology.get_basic_data).
    """
    agents = []

    # 1. Local MCP - mcp_resource (health_status / success_rate / tokens)
    ret, items = reg_manager.mcp_get_all()
    if ret and isinstance(items, list):
        for item in items:
            agents.append(_build_agent_item(item, _PROTO_MCP, _LOCAL, "health_status", "tokens"))

    # 2. Local A2A - agent_resource (health_status / success_rate / tokens)
    ret, items = reg_manager.a2a_get_all()
    if ret and isinstance(items, list):
        for item in items:
            agents.append(_build_agent_item(item, _PROTO_A2A, _LOCAL, "health_status", "tokens"))

    # 3. Local ANP - anp_resource (health_status / success_rate / tokens)
    ret, items = reg_manager.anp_get_all()
    if ret and isinstance(items, list):
        for item in items:
            agents.append(_build_agent_item(item, _PROTO_ANP, _LOCAL, "health_status", "tokens"))

    # 5. LLM model count - guard_model (sync config.yaml via sync_llm_models, then count)
    llm_models = _get_llm_model_count()

    # 6. Rule count - guard_pii
    rules = _count_pii_rules()

    counts = _build_counts(agents)
    counts["llmModels"] = llm_models
    counts["rules"] = rules

    return {
        "agents": agents,
        "counts": counts
    }
