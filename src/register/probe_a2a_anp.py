"""
A2A + ANP unified probe module.

Periodically reads registered A2A and ANP agents from MySQL, performs HTTP GET
health checks, and reports results as Prometheus metrics.

Each probe type has its own circuit breaker; they run sequentially in one polling loop.

Architecture:
    - Tier 3 circuit breaker: consecutive failures >= threshold -> unhealthy; auto-recover
    - Tier 4 probe chain: simple HTTP GET probe
"""
import asyncio
import json
import time
import urllib.error
import urllib.request
from typing import Dict, Tuple

import pymysql

import probe_config as _config
from register import agw_reg_agent_resource as _agent_res
from register import agw_reg_anp_resource as _anp_res
from register.probe_prometheus import get_a2a_metrics, get_anp_metrics

_log = _config.a2a_anp_log

# ==================== Database configuration ====================
from init.agw_init_db import db_config

DB_CONFIG = db_config()


# ==================== Circuit breaker state (shared class, separate instances) ====================
class CircuitBreaker:
    """Tier 3: circuit breaker - tracks consecutive failures and health per target (A2A / ANP)"""

    def __init__(self, protocol: str):
        self._protocol = protocol  # "A2A" or "ANP"
        self._fail_count: Dict[str, int] = {}
        self._healthy: Dict[str, bool] = {}
        self._latency: Dict[str, float] = {}

    def record_success(self, name: str, latency: float):
        prev_was_unhealthy = not self._healthy.get(name, True)
        self._fail_count[name] = 0
        self._healthy[name] = True
        self._latency[name] = latency

        if prev_was_unhealthy:
            _log.info("%s BREAKER: %s recovered → healthy (latency=%.3fs)",
                      self._protocol, name, latency)
        return True, latency

    def record_failure(self, name: str):
        count = self._fail_count.get(name, 0) + 1
        self._fail_count[name] = count
        is_healthy = count < _config.FAILURE_THRESHOLD

        if not is_healthy:
            prev_was_healthy = self._healthy.get(name, True)
            if prev_was_healthy:
                _log.warning(
                    "%s BREAKER: %s tripped! fail_count=%d >= threshold=%d → UNHEALTHY",
                    self._protocol, name, count, _config.FAILURE_THRESHOLD,
                )
            self._healthy[name] = False

        return self._healthy.get(name, True), self._latency.get(name, 0.0)

    def get_status(self, name: str) -> dict:
        return {
            "healthy": self._healthy.get(name, True),
            "fail_count": self._fail_count.get(name, 0),
            "latency_seconds": self._latency.get(name, 0.0),
        }


_breaker_a2a = CircuitBreaker("A2A")
_breaker_anp = CircuitBreaker("ANP")


# ==================== HTTP GET probing (shared) ====================
class HttpHealthProber:
    """Tier 4: HTTP GET probe - GET endpoint, HTTP 200 means healthy"""

    @staticmethod
    async def probe(protocol: str, name: str, base_url: str,
                    health_endpoint: str) -> Tuple[bool, float]:
        """Probe the endpoint and return (is_healthy, latency_seconds)."""
        _log.debug("Probing %s: %s → %s", protocol, name, base_url)

        health_url = base_url.rstrip("/") + health_endpoint
        start = time.monotonic()

        try:
            req = urllib.request.Request(
                health_url,
                headers={"Accept": "application/json"},
            )
            resp = urllib.request.urlopen(req, timeout=_config.PROBE_TIMEOUT)
            elapsed = time.monotonic() - start

            if resp.status == 200:
                _log.debug("  %s: %s health → SUCCESS (%.3fs)", protocol, name, elapsed)
                return True, elapsed
            else:
                _log.warning("  %s: %s health → HTTP %d (%.3fs)",
                             protocol, name, resp.status, elapsed)
                return False, elapsed

        except Exception as e:
            elapsed = time.monotonic() - start
            _log.debug("  %s: %s health → %s (%.3fs)",
                        protocol, name, type(e).__name__, elapsed)
            return False, 0.0


# ==================== Database queries ====================
def _get_a2a_agents_from_db() -> list:
    """Fetch all registered A2A agents from MySQL (single query includes current health_status)."""
    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)
        cursor.execute("SELECT name, url, port, health_status, probe_latency_seconds "
                       "FROM agent_resource")
        rows = cursor.fetchall()
        cursor.close()
        conn.close()
        return rows
    except Exception as e:
        _log.error("Failed to fetch A2A agents from DB: %s", e)
        return []


def _get_anp_agents_from_db() -> list:
    """Fetch all registered ANP agents from MySQL."""
    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)
        cursor.execute("SELECT name, url, port, health_status, probe_latency_seconds "
                       "FROM anp_resource")
        rows = cursor.fetchall()
        cursor.close()
        conn.close()
        return rows
    except Exception as e:
        _log.error("Failed to fetch ANP agents from DB: %s", e)
        return []

async def _probe_round(protocol: str, fetch_fn, breaker: CircuitBreaker,
                        metrics, health_endpoint: str):
    """
    Run one probe round: fetch from DB -> probe each -> update breakers -> push metrics.
    protocol: "A2A" / "ANP"
    fetch_fn: callback returning the target list
    breaker: circuit breaker for this protocol
    metrics: Prometheus metrics for this protocol
    health_endpoint: health check URL path
    """
    targets = fetch_fn()
    if not targets:
        _log.debug("No %s targets found in database, skip this round", protocol)
        return

    _log.info("%s probe round: %d target(s)", protocol, len(targets))

    for target in targets:
        name = target.get("name", "unknown")
        url = target.get("url", "")
        if not url:
            _log.warning("%s: skipping %s: empty URL", protocol, name)
            continue

        # Current MySQL health/delay from the initial query, used as the baseline for writeback comparison.
        # db_latency is None when never recorded (legacy/new rows); allow one write to initialize it.
        db_healthy = target.get("health_status")
        db_latency = target.get("probe_latency_seconds")

        try:
            is_healthy, latency = await HttpHealthProber.probe(
                protocol, name, url, health_endpoint
            )
        except Exception as e:
            _log.error("%s probe exception for %s: %s", protocol, name, e)
            is_healthy, latency = False, 0.0

        # Update circuit breaker state
        if is_healthy:
            healthy, final_latency = breaker.record_success(name, latency)
        else:
            healthy, final_latency = breaker.record_failure(name)

        # Collect full status
        status = breaker.get_status(name)
        status["latency_seconds"] = final_latency

        # Push Prometheus metrics
        metrics.record_probe(
            name, healthy,
            latency_seconds=final_latency,
            fail_count=status["fail_count"],
        )

        # ===== Pre-writeback recheck: target may have been unregistered (hard deleted) =====
        # If the URL no longer exists in MySQL it was unregistered;
        # skip writeback to avoid resurrecting stale state.
        if protocol == "A2A":
            exists = _agent_res.check_agent_resource_item_exists(url)
        else:
            exists = _anp_res.check_anp_resource_item_exists(url)
        if not exists:
            _log.info("%s %s unregistered during probe, skip all writes", protocol, name)
            continue

        # Write health status and probe latency: A2A -> agent_resource, ANP -> anp_resource
        _push_health_to_mysql(protocol, name, url, status, db_healthy, db_latency)


def _push_health_to_mysql(protocol: str, agent_name: str, agent_url: str,
                          status: dict, db_healthy=None, db_latency=None):
    """Write agent health status and probe latency to the matching MySQL table.

    - protocol == "A2A" -> agent_resource (updated by url)
    - protocol == "ANP" -> anp_resource (updated by url)

    Uses db_healthy / db_latency from the initial query (health_status /
    probe_latency_seconds) as the single source of truth:
    - skip when health unchanged and latency already set; UPDATE on health flip or first init (NULL);
    - db_healthy None means row missing (unregistered): skip to avoid writing;
    - on error log a warning only, never break the probe loop.
    """
    healthy = bool(status["healthy"])
    target = 1 if healthy else 0

    if db_healthy is None:
        _log.debug("Skip MySQL update (row not found, maybe unregistered): %s", agent_name)
        return
    if db_healthy == target and db_latency is not None:
        _log.debug("Skip MySQL update (healthy unchanged & latency initialized): %s", agent_name)
        return

    # Record the measured value only when healthy; when unhealthy status holds the last success value;
    # if never succeeded (0.0) pass None so the column stays NULL instead of a bogus 0.
    latency = status["latency_seconds"]
    latency_to_write = latency if (healthy or latency) else None
    try:
        if protocol == "A2A":
            _agent_res.update_agent_resource_health(agent_url, healthy, latency_to_write)
        elif protocol == "ANP":
            _anp_res.update_anp_resource_health(agent_url, healthy, latency_to_write)
        else:
            _log.warning("Unknown protocol for MySQL health update: %s", protocol)
            return
    except Exception as e:
        _log.warning("MySQL health update failed for %s: %s", agent_name, e)


# ==================== Unified probe loop ====================
async def probe_loop():
    """
    A2A + ANP unified probe loop.
    In one asyncio event loop, probe A2A first, then ANP each round.

    Invoked via asyncio.run() from a daemon thread in agw_init_main.py.
    """
    _log.info("A2A+ANP unified probe loop starting (interval=%ss, threshold=%s)",
              _config.POLL_INTERVAL,
              _config.FAILURE_THRESHOLD if _config.FAILURE_THRESHOLD >= 0 else "disabled")

    if _config.STARTUP_DELAY > 0:
        _log.info("A2A+ANP: waiting startup delay: %ss...", _config.STARTUP_DELAY)
        await asyncio.sleep(_config.STARTUP_DELAY)

    # Critical: ensure the column exists before the first SELECT health_status (idempotent for existing tables)
    _agent_res._ensure_agent_health_columns()
    _anp_res._ensure_anp_health_columns()

    # Mark A2A + ANP metrics ready
    a2a_metrics = get_a2a_metrics()
    a2a_metrics.mark_ready()
    anp_metrics = get_anp_metrics()
    anp_metrics.mark_ready()

    while True:
        round_start = time.monotonic()

        # Round 1: A2A probe
        await _probe_round(
            "A2A", _get_a2a_agents_from_db, _breaker_a2a,
            a2a_metrics, _config.A2A_HEALTH_ENDPOINT,
        )

        # Round 2: ANP probe
        await _probe_round(
            "ANP", _get_anp_agents_from_db, _breaker_anp,
            anp_metrics, _config.ANP_HEALTH_ENDPOINT,
        )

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
