"""
MCP health probe module (MCP Health Probe).

Periodically reads registered MCP servers from MySQL and probes them with standard MCP methods
(ping -> list_tools -> list_prompts -> list_resources fallback chain),
then reports results:
    1. Push Prometheus metrics

Architecture (Tier 3 circuit breaker + Tier 4 probe chain, inspired by ContextForge):
    - Tier 3 circuit breaker: consecutive failures >= threshold -> unhealthy; auto-recover when healthy
    - Tier 4 probe chain: graceful fallback; skip METHOD_NOT_FOUND; OSError means dead
    - Handshake: initialize first to capture Mcp-Session-Id, then send notifications/initialized,
        and include the session header on later requests for Streamable HTTP servers requiring a session
"""

import asyncio
import json
import time
import urllib.error
import urllib.request
from typing import Dict, Optional, Tuple

import pymysql

import probe_config as _config
from register import agw_reg_mcp_resource as _mcp_res
from register.probe_prometheus import get_mcp_metrics as _get_metrics

_log = _config.mcp_log


# ==================== Database configuration ====================
from init.agw_init_db import db_config

DB_CONFIG = db_config()


# ==================== Circuit breaker state ====================
class CircuitBreaker:
    """Tier 3: circuit breaker - tracks consecutive failures and health per MCP server"""

    def __init__(self):
        # {mcp_server_name: consecutive_failure_count}
        self._fail_count: Dict[str, int] = {}
        # {mcp_server_name: bool} last known health status
        self._healthy: Dict[str, bool] = {}
        # {mcp_server_name: float} last probe latency in seconds
        self._latency: Dict[str, float] = {}

    def record_success(self, name: str, latency: float):
        """Record a successful probe -> clear failure counter, mark healthy"""
        prev_was_unhealthy = not self._healthy.get(name, True)
        self._fail_count[name] = 0
        self._healthy[name] = True
        self._latency[name] = latency

        if prev_was_unhealthy:
            _log.info("BREAKER: %s recovered → healthy (latency=%.3fs)", name, latency)
        return True, latency

    def record_failure(self, name: str):
        """Record a failed probe -> increment counter; mark unhealthy when threshold reached"""
        count = self._fail_count.get(name, 0) + 1
        self._fail_count[name] = count
        is_healthy = count < _config.FAILURE_THRESHOLD

        if is_healthy:
            # Below threshold: keep previous status
            pass
        else:
            # Threshold reached -> mark unhealthy
            prev_was_healthy = self._healthy.get(name, True)
            if prev_was_healthy:
                _log.warning(
                    "BREAKER: %s tripped! fail_count=%d >= threshold=%d → UNHEALTHY",
                    name, count, _config.FAILURE_THRESHOLD,
                )
            self._healthy[name] = False

        return self._healthy.get(name, True), self._latency.get(name, 0.0)

    def is_healthy(self, name: str) -> bool:
        """Return current health status"""
        if _config.FAILURE_THRESHOLD < 0:
            return True  # Breaker disabled
        return self._healthy.get(name, True)

    def get_status(self, name: str) -> dict:
        """Return current state for reporting"""
        return {
            "healthy": self._healthy.get(name, True),
            "fail_count": self._fail_count.get(name, 0),
            "latency_seconds": self._latency.get(name, 0.0),
        }


_breaker = CircuitBreaker()


# ==================== MCP protocol probe chain (Tier 4, inspired by ContextForge) ====================
class McpHealthProber:
    """Tier 4: MCP protocol probe chain - graceful fallback across standard MCP methods"""

    # MCP JSON-RPC request templates
    _PING_REQUEST = json.dumps({
        "jsonrpc": "2.0",
        "method": "ping",
        "id": 1,
    })
    _LIST_TOOLS_REQUEST = json.dumps({
        "jsonrpc": "2.0",
        "method": "tools/list",
        "id": 2,
    })
    _LIST_PROMPTS_REQUEST = json.dumps({
        "jsonrpc": "2.0",
        "method": "prompts/list",
        "id": 3,
    })
    _LIST_RESOURCES_REQUEST = json.dumps({
        "jsonrpc": "2.0",
        "method": "resources/list",
        "id": 4,
    })

    # Method name -> JSON-RPC request body
    _METHOD_MAP = {
        "ping": _PING_REQUEST,
        "list_tools": _LIST_TOOLS_REQUEST,
        "list_prompts": _LIST_PROMPTS_REQUEST,
        "list_resources": _LIST_RESOURCES_REQUEST,
    }

    # Handshake requests: initialize to get Mcp-Session-Id, then notifications/initialized
    _INITIALIZE_REQUEST = json.dumps({
        "jsonrpc": "2.0",
        "id": 0,
        "method": "initialize",
        "params": {
            "protocolVersion": "2024-11-05",
            "capabilities": {},
            "clientInfo": {"name": "agw-health-probe", "version": "1.0.0"},
        },
    })
    _NOTIFICATIONS_INITIALIZED = json.dumps({
        "jsonrpc": "2.0",
        "method": "notifications/initialized",
    })

    @staticmethod
    def _send_mcp_request(
        url: str,
        request_body: str,
        timeout: float,
        session_id: Optional[str] = None,
        token: Optional[str] = None,
    ) -> Tuple[bool, dict, Optional[str]]:
        """Send an HTTP POST to the MCP server.

        Returns (success, response_dict, session_id):
            - success: HTTP succeeded (no connection/transport error)
            - response_dict: parsed JSON-RPC response (may be an empty dict)
            - session_id: session ID from the Mcp-Session-Id response header (may be None)

        session_id: when provided, send the Mcp-Session-Id header for Streamable HTTP
        servers that require a session (otherwise they return 400 Missing Mcp-Session-Id).
        token: credential for protected MCP servers; accept a full header value ("Bearer xxx")
                      or a raw token (auto-prefixed with "Bearer "); None/empty means anonymous.
        """
        headers = {
            "Content-Type": "application/json",
            # Streamable HTTP may return JSON or SSE
            "Accept": "application/json, text/event-stream",
        }
        if session_id:
            headers["Mcp-Session-Id"] = session_id
        _token = (token or "").strip()
        if _token:
            headers["Authorization"] = _token if " " in _token else f"Bearer {_token}"
        req = urllib.request.Request(url, data=request_body.encode(), headers=headers)
        try:
            resp = urllib.request.urlopen(req, timeout=timeout)
            # Header names are case-insensitive (spec says Mcp-Session-Id; some implementations use lowercase)
            sid = resp.headers.get("Mcp-Session-Id") or resp.headers.get("mcp-session-id")
            body = resp.read().decode("utf-8", errors="replace")
            # SSE format compatibility (some MCP servers respond with SSE)
            if body.startswith("event:") or body.startswith("data:"):
                _log.debug("SSE response detected, parsing...")
                for line in body.splitlines():
                    if line.startswith("data:"):
                        body = line[5:].strip()
                        break
            return True, (json.loads(body) if body else {}), sid
        except json.JSONDecodeError as e:
            return True, {"error": str(e)}, None  # HTTP ok but JSON parse failed = service up, bad response
        except Exception:
            return False, {}, None

    @staticmethod
    def _handshake(url: str, timeout: float, token: Optional[str] = None) -> Tuple[Optional[str], bool]:
        """Perform the MCP handshake: initialize -> capture Mcp-Session-Id -> notifications/initialized.

        Returns (session_id, ok):
            - session_id: session ID issued by the server, may be None (stateless servers)
            - ok: whether the handshake succeeded (initialize reachable without protocol error)

        Failure to send notifications/initialized is tolerated (best effort): most servers
        accept later requests right after initialize.
        """
        ok, resp, session_id = McpHealthProber._send_mcp_request(
            url, McpHealthProber._INITIALIZE_REQUEST, timeout, token=token
        )
        if not ok:
            _log.debug("  handshake: initialize → CONNECTION FAILED")
            return None, False
        # initialize must return a result, otherwise handshake failed (e.g. unsupported protocol version)
        if resp.get("error"):
            _log.debug("  handshake: initialize → MCP error %s", resp.get("error"))
            return None, False

        # Send notifications/initialized (notification, no response expected, expects 202)
        ok2, _, _ = McpHealthProber._send_mcp_request(
            url, McpHealthProber._NOTIFICATIONS_INITIALIZED, timeout,
            session_id=session_id, token=token
        )
        if not ok2:
            _log.debug("  handshake: notifications/initialized → failed, continue best-effort")
        return session_id, True

    @staticmethod
    async def probe(server_name: str, server_url: str, token: Optional[str] = None) -> Tuple[bool, float]:
        """
        Run the MCP probe chain and return (is_healthy, latency_seconds).

        Probe logic (inspired by ContextForge _probe_health, method 1: explicit handshake):
            0. Complete the MCP handshake: initialize -> Mcp-Session-Id -> notifications/initialized;
                  later ping/tools/list requests carry Mcp-Session-Id for Streamable HTTP servers
                  requiring a session (otherwise they are misjudged UNHEALTHY, false negative).
            1. Try methods in HEALTH_CHECK_CHAIN order
            2. METHOD_NOT_FOUND (-32601) -> skip, try next method
            3. Timeout -> skip, try next method
            4. ConnectError / OSError -> immediately unhealthy
            5. "skip" -> immediately healthy (trust mode)
        """
        _log.debug("Probing MCP server: %s → %s", server_name, server_url)

        # Method 1: handshake before each probe, then probe with the session ID
        session_id, handshake_ok = McpHealthProber._handshake(server_url, _config.PROBE_TIMEOUT, token)
        if not handshake_ok:
            # Handshake cannot even connect -> connection-level failure, immediately unhealthy (skip fallback chain)
            _log.warning("  %s: handshake failed → UNHEALTHY", server_name)
            return False, 0.0
        if session_id:
            _log.debug("  %s: handshake OK, session_id=%s", server_name, session_id)
        else:
            _log.debug("  %s: handshake OK (stateless server, no session-id)", server_name)

        for method in _config.MCP_HEALTH_CHECK_CHAIN:
            method = method.strip()
            if not method:
                continue

            if method == "skip":
                _log.debug("  %s: skip → healthy (trust mode)", server_name)
                return True, 0.0

            request_body = McpHealthProber._METHOD_MAP.get(method)
            if request_body is None:
                _log.debug("  %s: unknown method '%s' → skip", server_name, method)
                continue

            start = time.monotonic()
            try:
                ok, response, _ = McpHealthProber._send_mcp_request(
                    server_url, request_body, _config.PROBE_TIMEOUT,
                    session_id=session_id, token=token
                )
                elapsed = time.monotonic() - start

                if not ok:
                    # Connection-level failure (ConnectionError / OSError)
                    _log.debug("  %s: %s → CONNECTION FAILED (%.3fs)", server_name, method, elapsed)
                    # Real failure, but try the next method first
                    continue

                # HTTP ok, inspect JSON-RPC response
                error = response.get("error")
                if error and isinstance(error, dict):
                    error_code = error.get("code", 0)
                    if error_code == _config.MCP_METHOD_NOT_FOUND:
                        _log.debug(
                            "  %s: %s → METHOD_NOT_FOUND (%.3fs) → try next",
                            server_name, method, elapsed,
                        )
                        continue
                    else:
                        # Other MCP errors -> service up but problematic
                        _log.warning(
                            "  %s: %s → MCP error code=%d msg=%s (%.3fs) → try next",
                            server_name, method, error_code,
                            error.get("message", ""), elapsed,
                        )
                        continue

                # Success!
                _log.debug("  %s: %s → SUCCESS (%.3fs)", server_name, method, elapsed)
                return True, elapsed

            except Exception as e:
                elapsed = time.monotonic() - start
                _log.debug("  %s: %s → exception %s (%.3fs) → try next",
                             server_name, method, type(e).__name__, elapsed)
                continue

        # All methods failed
        _log.warning("  %s: ALL methods failed → UNHEALTHY", server_name)
        return False, 0.0


# ==================== Fetch MCP server list ====================
def _get_mcp_servers_from_db() -> list:
    """Fetch all registered MCP servers from MySQL (single query includes current health_status).

    Each row includes health_status (0/1), used as the single source of truth
    when comparing before writes to the vector store / MySQL, avoiding extra remote reads.
    """
    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)
        cursor.execute("SELECT name, url, port, health_status, gw_apikey_token, "
                       "probe_latency_seconds FROM mcp_resource")
        rows = cursor.fetchall()
        cursor.close()
        conn.close()
        return rows
    except Exception as e:
        _log.error("Failed to fetch MCP servers from DB: %s", e)
        return []


def _push_health_to_mysql(server_name: str, status: dict, db_healthy=None, db_latency=None):
    """Write health status and probe latency to MySQL mcp_resource.

    Uses db_healthy / db_latency from the initial query (mcp_resource.health_status /
    probe_latency_seconds) as the single source of truth:
    - skip when health unchanged and latency already set; UPDATE on health flip or first init (NULL);
    - db_healthy None means row missing (unregistered): skip to avoid stale writes;
    - on error log a warning only, never break the probe loop.
    """
    healthy = bool(status["healthy"])
    target = 1 if healthy else 0

    if db_healthy is None:
        _log.debug("Skip MySQL update (row not found, maybe unregistered): %s", server_name)
        return
    if db_healthy == target and db_latency is not None:
        _log.debug("Skip MySQL update (healthy unchanged & latency initialized): %s", server_name)
        return

    # Record the measured value only when healthy; when unhealthy status holds the last success value;
    # if never succeeded (0.0) pass None so the column stays NULL instead of a bogus 0.
    latency = status["latency_seconds"]
    try:
        _mcp_res.update_mcp_resource_health(
            server_name, healthy, latency if (healthy or latency) else None
        )
    except Exception as e:
        _log.warning("MySQL health update failed for %s: %s", server_name, e)


async def probe_loop():
    """
    Main probe loop (async).
    Periodically reads the MCP server list from MySQL, probes each server, and updates state.

    Invoked via asyncio.run() from a daemon thread in agw_init_main.py.
    """
    _log.info("MCP probe loop starting (interval=%ss, chain=%s, threshold=%s)",
              _config.POLL_INTERVAL, _config.MCP_HEALTH_CHECK_CHAIN,
              _config.FAILURE_THRESHOLD if _config.FAILURE_THRESHOLD >= 0 else "disabled")

    # Wait after startup to give MCP servers time to come up
    if _config.STARTUP_DELAY > 0:
        _log.info("Waiting startup delay: %ss...", _config.STARTUP_DELAY)
        await asyncio.sleep(_config.STARTUP_DELAY)

    # Critical: ensure the column exists before the first SELECT health_status (idempotent)
    _mcp_res._ensure_mcp_health_columns()

    metrics = _get_metrics()
    metrics.mark_ready()

    while True:
        round_start = time.monotonic()
        servers = _get_mcp_servers_from_db()

        if not servers:
            _log.debug("No MCP servers found in database, waiting...")
        else:
            _log.info("Probe round: %d MCP server(s)", len(servers))

            for server in servers:
                name = server.get("name", "unknown")
                url = server.get("url", "")
                if not url:
                    _log.warning("Skipping %s: empty URL", name)
                    continue

                # Health/latency from the initial query, used as the baseline for all three writes.
                # db_latency None means latency was never recorded (legacy/new row);
                # allow one write to initialize it, otherwise an always-healthy MCP never gets a latency.
                db_healthy = server.get("health_status")
                db_latency = server.get("probe_latency_seconds")

                # Ensure URL ends with /mcp (MCP protocol endpoint)
                if not url.endswith("/mcp") and "/mcp" not in url:
                    url = url.rstrip("/") + "/mcp"

                # Protected MCP needs credentials; otherwise 401 is misjudged UNHEALTHY
                token = server.get("gw_apikey_token")

                # Run probe
                try:
                    is_healthy, latency = await McpHealthProber.probe(name, url, token)
                except Exception as e:
                    _log.error("Probe exception for %s: %s", name, e)
                    is_healthy, latency = False, 0.0

                # Update circuit breaker state
                if is_healthy:
                    healthy, final_latency = _breaker.record_success(name, latency)
                else:
                    healthy, final_latency = _breaker.record_failure(name)

                # Collect full status
                status = _breaker.get_status(name)
                status["latency_seconds"] = final_latency

                # Push Prometheus metrics
                metrics.record_probe(
                    name, healthy,
                    latency_seconds=final_latency,
                    fail_count=status["fail_count"],
                )

                # ===== Pre-writeback recheck: target may have been unregistered (hard deleted) =====
                # If the name no longer exists in MySQL it was unregistered;
                # skip writeback to avoid resurrecting stale state.
                if not _mcp_res.check_mcp_resource_item_exists(name):
                    _log.info("MCP %s unregistered during probe, skip all writes", name)
                    continue

                # Write MySQL health status and latency (on flip or first init)
                _push_health_to_mysql(name, status, db_healthy, db_latency)


        # Compute wait time for the next round
        elapsed = time.monotonic() - round_start
        wait = max(0, _config.POLL_INTERVAL - elapsed)
        if wait > 0:
            await asyncio.sleep(wait)


# ==================== Test entry ====================
if __name__ == "__main__":
    import logging
    logging.basicConfig(
        level=logging.DEBUG,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
        datefmt="%Y-%m-%dT%H:%M:%S",
    )
    asyncio.run(probe_loop())
