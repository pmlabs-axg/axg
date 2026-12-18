"""
Unified probe configuration (shared by MCP / A2A / ANP).

Provides all probe and circuit breaker settings, overridable via environment variables.
Imported by probe_mcp / probe_a2a_anp and probe_prometheus.
"""
import os
import tempfile
import logging
from logging.handlers import RotatingFileHandler

# ==================== General probe settings ====================
# Per-probe timeout in seconds
PROBE_TIMEOUT = float(os.environ.get("PROBE_TIMEOUT", "5"))

# ==================== Circuit breaker and failure handling ====================
# Consecutive failures before marking unhealthy (-1 disables)
FAILURE_THRESHOLD = int(os.environ.get("PROBE_FAILURE_THRESHOLD", "1"))

# ==================== Probe polling ====================
# Probe polling interval in seconds
POLL_INTERVAL = float(os.environ.get("PROBE_POLL_INTERVAL", "60"))

# Delay before the first probe after startup (seconds), to let servers start
STARTUP_DELAY = float(os.environ.get("PROBE_STARTUP_DELAY", "10"))

# ==================== Unified Prometheus port ====================
METRICS_PORT = int(os.environ.get("PROBE_METRICS_PORT", "9116"))

# ==================== MCP-specific settings ====================
# MCP probe chain: try these MCP methods in order; any success means healthy
# "skip" skips remaining checks and marks healthy directly (throughput mode)
MCP_HEALTH_CHECK_CHAIN = os.environ.get(
    "MCP_HEALTH_CHECK_CHAIN", "ping,list_tools,list_prompts,list_resources"
).split(",")

# MCP method not found error code (MCP JSON-RPC spec)
MCP_METHOD_NOT_FOUND = -32601

# ==================== A2A-specific settings ====================
# A2A health endpoint (standard discovery endpoint, A2A v0.3.0+)
A2A_HEALTH_ENDPOINT = os.environ.get(
    "A2A_HEALTH_ENDPOINT", "/.well-known/agent-card.json"
)

# ==================== ANP-specific settings ====================
# ANP health endpoint
ANP_HEALTH_ENDPOINT = os.environ.get(
    "ANP_HEALTH_ENDPOINT", "/.well-known/ad.json"
)

# ==================== Logging ====================
# The two probes run in separate threads and write to separate log files for easier debugging.
# Names are hierarchical: agent-probe.<protocol>, propagate=False, so logs never mix.
def _init_logger(name, file_base, env_key, level=logging.DEBUG):
    """Attach a dedicated file handler to the named logger.

    - Log file: /var/log/<file_base>.log on POSIX; %TEMP%/agw/ on Windows.
    - Override the path with env var env_key.
    - File only, no console: avoids mixing into agw.log via stderr redirection.
    - propagate=False: do not propagate to parent loggers, keeping protocol logs separate.
    - Guards against adding handlers more than once on repeated import.
    """
    logger = logging.getLogger(name)
    logger.setLevel(level)
    logger.propagate = False

    if logger.handlers:
        return logger

    # Resolve log file path
    log_file = os.environ.get(env_key)
    if not log_file:
        if os.name == "posix":
            log_file = "/var/log/%s.log" % file_base
        else:
            log_dir = os.path.join(tempfile.gettempdir(), "agw")
            os.makedirs(log_dir, exist_ok=True)
            log_file = os.path.join(log_dir, "%s.log" % file_base)

    # Ensure parent directory exists
    parent = os.path.dirname(log_file)
    if parent:
        os.makedirs(parent, exist_ok=True)

    fmt = logging.Formatter(
        "%(asctime)s [%(levelname)s] %(name)s: %(message)s",
        datefmt="%Y-%m-%dT%H:%M:%S",
    )

    # File handler (rotating, 10MB per file, keep 10 backups)
    fh = RotatingFileHandler(
        log_file, maxBytes=10 * 1024 * 1024, backupCount=10, encoding="utf-8"
    )
    fh.setFormatter(fmt)
    logger.addHandler(fh)

    return logger


# Shared logger (Prometheus metrics etc.)
log = _init_logger("agent-probe", "agent-probe", "AGENT_PROBE_LOG_FILE")
# MCP probe log (separate thread -> separate file)
mcp_log = _init_logger("agent-probe.mcp", "agent-probe.mcp", "AGENT_PROBE_MCP_LOG_FILE")
# A2A / ANP probe log (separate thread -> separate file)
a2a_anp_log = _init_logger(
    "agent-probe.a2a-anp", "agent-probe.a2a-anp", "AGENT_PROBE_A2A_ANP_LOG_FILE"
)
