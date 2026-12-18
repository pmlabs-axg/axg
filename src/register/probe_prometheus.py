"""
Unified probe Prometheus metrics service (shared by MCP / A2A / ANP).

Exposes three families of Prometheus metrics on a separate port (default 9116):
  mcp_probe_*  /  a2a_probe_*  /  anp_probe_*
for Prometheus/Grafana scraping. Provides liveness, readiness, and probe metrics.
Provides: liveness check, readiness check, and probe metrics.
"""
import http.server
import json
import threading

import probe_config as _config

_log = _config.log


# ==================== Common metrics collector ====================
class ProbeCollector:
    """Thread-safe probe metrics collector (MCP/A2A/ANP)."""

    def __init__(self, prefix: str):
        self._lock = threading.Lock()
        self.prefix = prefix
        # Probe counter
        self.probe_total = 0
        self.probe_success = 0
        self.probe_failure = 0
        # Health status grouped by server
        # {"server_name": {"healthy": bool, "latency_seconds": float, "fail_count": int, ...}}
        self.server_status = {}
        # Metrics ready flag
        self.ready = True

    def record_probe(self, server_name, healthy, latency_seconds=None, fail_count=0):
        with self._lock:
            self.probe_total += 1
            if healthy:
                self.probe_success += 1
            else:
                self.probe_failure += 1
            prev = self.server_status.get(server_name, {})
            self.server_status[server_name] = {
                "healthy": healthy,
                "latency_seconds": latency_seconds or prev.get("latency_seconds", 0.0),
                "fail_count": fail_count,
                "last_probe": "now",
            }

    def mark_not_ready(self):
        self.ready = False

    def mark_ready(self):
        self.ready = True


# ==================== Three collector instances ====================
_mcp_collector = ProbeCollector("mcp")
_a2a_collector = ProbeCollector("a2a")
_anp_collector = ProbeCollector("anp")


# ==================== Public getters ====================
def get_mcp_metrics():
    """Return the MCP metrics instance."""
    return _mcp_collector


def get_a2a_metrics():
    """Return the A2A metrics instance."""
    return _a2a_collector


def get_anp_metrics():
    """Return the ANP metrics instance."""
    return _anp_collector


# ==================== Prometheus text format export ====================
def _format_collector_metrics(collector):
    """Format one collector's metrics as Prometheus text format."""
    lines = []
    p = collector.prefix

    lines.append(f"# HELP {p}_probe_total Total number of {p.upper()} probes.")
    lines.append(f"# TYPE {p}_probe_total counter")
    lines.append(f"{p}_probe_total {collector.probe_total}")

    lines.append(f"# HELP {p}_probe_success_total Total successful {p.upper()} probes.")
    lines.append(f"# TYPE {p}_probe_success_total counter")
    lines.append(f"{p}_probe_success_total {collector.probe_success}")

    lines.append(f"# HELP {p}_probe_failure_total Total failed {p.upper()} probes.")
    lines.append(f"# TYPE {p}_probe_failure_total counter")
    lines.append(f"{p}_probe_failure_total {collector.probe_failure}")

    lines.append(f"# HELP {p}_server_healthy {p.upper()} server health status (1=healthy, 0=unhealthy).")
    lines.append(f"# TYPE {p}_server_healthy gauge")
    with collector._lock:
        for name, status in collector.server_status.items():
            healthy_val = 1 if status["healthy"] else 0
            safe_name = name.replace(".", "_").replace("-", "_")
            lines.append(
                f'{p}_server_healthy{{server="{safe_name}",name="{name}"}} {healthy_val}'
            )

    lines.append(f"# HELP {p}_server_probe_latency_seconds {p.upper()} probe latency in seconds.")
    lines.append(f"# TYPE {p}_server_probe_latency_seconds gauge")
    with collector._lock:
        for name, status in collector.server_status.items():
            safe_name = name.replace(".", "_").replace("-", "_")
            lines.append(
                f'{p}_server_probe_latency_seconds{{server="{safe_name}",name="{name}"}} '
                f'{status["latency_seconds"]:.6f}'
            )

    lines.append(f"# HELP {p}_server_fail_count Consecutive failure count.")
    lines.append(f"# TYPE {p}_server_fail_count gauge")
    with collector._lock:
        for name, status in collector.server_status.items():
            safe_name = name.replace(".", "_").replace("-", "_")
            lines.append(
                f'{p}_server_fail_count{{server="{safe_name}",name="{name}"}} '
                f'{status["fail_count"]}'
            )

    return "\n".join(lines)


def _format_prometheus():
    """Build the aggregated Prometheus text payload for all three families."""
    parts = []
    for c in [_mcp_collector, _a2a_collector, _anp_collector]:
        parts.append(_format_collector_metrics(c))
    parts.append("")
    return "\n".join(parts)


# ==================== HTTP Handler ====================
class MetricsHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        pass  # Silence access logs

    def do_GET(self):
        if self.path == "/health" or self.path == "/healthz":
            self._json(200, {"status": "healthy", "service": "agent-probe-metrics"})
        elif self.path == "/ready" or self.path == "/readyz":
            all_ready = (_mcp_collector.ready and
                         _a2a_collector.ready and
                         _anp_collector.ready)
            if all_ready:
                self._json(200, {"status": "ready"})
            else:
                self._json(503, {"status": "not_ready"})
        elif self.path == "/metrics":
            body = _format_prometheus().encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        elif self.path == "/":
            self._json(200, {
                "service": "agent-probe-metrics",
                "collectors": ["mcp", "a2a", "anp"],
                "endpoints": ["/health", "/ready", "/metrics"],
            })
        else:
            self._json(404, {"error": "not found"})

    def _json(self, status, data):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


# ==================== Server startup ====================
def start_metrics_server(port=None):
    """Start the Prometheus metrics HTTP server on a dedicated port (blocking); call from a daemon thread."""
    if port is None:
        port = _config.METRICS_PORT
    server = http.server.ThreadingHTTPServer(("", port), MetricsHandler)
    _log.info("Unified Prometheus metrics server on :%d (MCP + A2A + ANP)", port)
    _log.info("  GET /health  - liveness check")
    _log.info("  GET /ready   - readiness check")
    _log.info("  GET /metrics - Prometheus metrics (mcp_*/a2a_*/anp_*)")
    server.serve_forever()
