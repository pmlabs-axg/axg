"""
MCP tool resource health check (mcp_tool_resource).

Scope (strictly separate from mcp_resource probing):
    - mcp_resource: registered MCP (Python/Agent registration), synced to the vector store
    - mcp_tool_resource: target set is pushed by API into the database (no longer loaded from config.yaml);
        this script only probes continuously and writes back health status, no vector sync or other writes.

This script does one thing (continuous probe loop):
    - Probe loop (_probe_loop, every POLL_INTERVAL):
         polls every row in mcp_tool_resource (transport fixed to streamable HTTP), calls
         McpHealthProber.probe for each row, and writes health_status / probe_latency_seconds back.
         CRUD of the target set is handled by the external API; this script only refreshes health status.

Probing reuses probe_mcp.McpHealthProber.probe (same handshake + fallback chain + circuit breaker),
with no cross-component synchronization.

Startup:
    launched as a daemon thread by agw_init_main.py (run() entry).
"""

import asyncio
import os
import sys
import time

# ---- sys.path bootstrap: allow `python probe_mcp_tool.py` and
#      `from register import probe_mcp_tool` (same as agw_init_main).
#      Prefer adding the parent of the `register` package so both `register.` and sibling imports work.
_HERE = os.path.dirname(os.path.abspath(__file__))
_PARENT = os.path.dirname(_HERE)
for _p in (_PARENT, _HERE):
    if _p not in sys.path:
        sys.path.insert(0, _p)

# Reuse existing MCP health probe (handshake / fallback chain / protocol compatibility)
from probe_mcp import McpHealthProber, CircuitBreaker as _CircuitBreaker
import probe_config as cfg

# mcp_tool_resource data layer: create table / query targets / write health status
import agw_reg_mcp_tool_resource as tr

file_name = os.path.splitext(os.path.basename(__file__))[0]
log = cfg.mcp_log

# Probe interval in seconds: each round probes every row in the table
POLL_INTERVAL = float(os.environ.get("MCP_TOOL_POLL_INTERVAL", "60"))
# Delay before first run (seconds), to let the gateway/config load
STARTUP_DELAY = float(os.environ.get("MCP_TOOL_STARTUP_DELAY", "5"))


# Reuse probe_mcp circuit breaker (same as mcp_resource probe, avoid duplicated logic)
_breaker = _CircuitBreaker()


def fetch_tools(server_name: str, server_endpoint: str, token: str = None):
    """Return the tools exposed by the MCP server as (ok, tool_list).

    tool_list is a comma-separated string of tool names (e.g. "weather,search,calculator"),
    or "" when there are no tools or the call fails. Reuses McpHealthProber handshake + tools/list,
    compatible with Streamable HTTP servers that require a session.

    - handshake failed -> (False, "")
    - tools/list connection failed -> (False, "")
    - tools/list returned METHOD_NOT_FOUND -> (True, "") (tools unsupported, not a failure)
    - other MCP errors -> (False, "")
    """
    # Convention: endpoint passed at registration is already normalized (with /mcp); use as-is.
    session_id, handshake_ok = McpHealthProber._handshake(server_endpoint, cfg.PROBE_TIMEOUT, token)
    if not handshake_ok:
        log.warning("%s: handshake failed → cannot fetch tools", server_name)
        return False, ""

    ok, response, _ = McpHealthProber._send_mcp_request(
        server_endpoint, McpHealthProber._LIST_TOOLS_REQUEST, cfg.PROBE_TIMEOUT,
        session_id=session_id, token=token)
    if not ok:
        log.warning("%s: tools/list → CONNECTION FAILED", server_name)
        return False, ""

    error = response.get("error")
    if error and isinstance(error, dict):
        if error.get("code") == cfg.MCP_METHOD_NOT_FOUND:
            # Server does not support tools/list; treat as no tools (not a failure)
            return True, ""
        log.warning("%s: tools/list → MCP error %s", server_name, error)
        return False, ""

    result = response.get("result") or {}
    tools = result.get("tools") or []
    names = [t.get("name") for t in tools if isinstance(t, dict) and t.get("name")]
    tool_list = ",".join(names)
    log.debug("%s: tools/list → %d tool(s)", server_name, len(names))
    return True, tool_list


async def _probe_once():
    """Run one probe round: poll every row, probe each, write back health status.

    The target set is managed by the external API; this only refreshes health status.
    Chain: endpoint already normalized (with /mcp) -> probe -> breaker -> write back.
    """
    rows = tr.find_mcp_tool_items()
    if not rows:
        log.debug("[probe] no targets in mcp_tool_resource, skip")
        return

    for row in rows:
        name = row["name"]
        endpoint = row.get("endpoint", "")
        # Protected MCP servers need credentials, otherwise 401 is misclassified as unhealthy
        token = row.get("gw_apikey_token")

        if not endpoint:
            log.warning("[probe] %s: empty endpoint, skip", name)
            continue

        # Run probe
        try:
            is_healthy, latency = await McpHealthProber.probe(name, endpoint, token)
        except Exception as e:
            log.exception("[probe] %s probe error: %s", name, e)
            is_healthy, latency = False, 0.0

        # Update circuit breaker state
        if is_healthy:
            healthy, final_latency = _breaker.record_success(name, latency)
        else:
            healthy, final_latency = _breaker.record_failure(name)

        # Match by name+endpoint; endpoint is identical to the stored value (neither normalized), so it matches.
        # If the row was deleted or its endpoint changed, no match (not_found) and the write is skipped.
        status = tr.update_mcp_tool_resource_health(
            name, endpoint, 1 if healthy else 0, final_latency if healthy else 0.0)
        log.info("[probe] %s endpoint=%s healthy=%s latency=%.3fs writeback=%s",
                 name, endpoint, healthy, final_latency, status)


async def _probe_loop():
    """Probe loop: poll every row every POLL_INTERVAL and write back health status.

    Compensated wait: subtract the round duration from the interval; longer rounds wait less.
    Keeps the POLL_INTERVAL cadence (no overlap, no unbounded drift).
    """
    while True:
        round_start = time.monotonic()
        try:
            await _probe_once()
        except Exception as e:
            log.exception("[probe] unexpected error: %s", e)
        wait = max(0.0, POLL_INTERVAL - (time.monotonic() - round_start))
        if wait > 0:
            await asyncio.sleep(wait)


async def _main_loop():
    log.info("%s started. probe=%ss", file_name, POLL_INTERVAL)
    # Ensure table exists (targets are pushed by API, but the schema must exist first)
    tr.create_mcp_tool_resource_table()
    await asyncio.sleep(STARTUP_DELAY)
    # Continuous probe loop
    await _probe_loop()


def run():
    """No-arg entry called from the main process thread (agw_init_main uses lambda: asyncio.run(run()))."""
    asyncio.run(_main_loop())
