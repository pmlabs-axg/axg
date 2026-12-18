import logging
import sys
import os
import asyncio
import threading
import socket
import time
import pymysql

logger = logging.getLogger(__name__)

os.environ.setdefault("PROTOCOL_BUFFERS_PYTHON_IMPLEMENTATION", "python")
parent_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.append(parent_dir)

# Add register/generated (protobuf-generated _pb2 modules) to the Python path.
generated_dir = os.path.join(parent_dir, "register", "generated")
sys.path.insert(0, generated_dir)

from init import agw_init_config_log as config_log


# Logging
log_file = "/var/log/agw.log"
if __name__ == "__main__":
    config_log.setup_logging(log_file)


# auth modules
from auth import agw_auth_security
RX_TOKEN_TABLE_NAME = "rx_token_table"


# register modules
from register import agw_reg_port_manager as port_manager
from register import agw_reg_agent_resource as agent_resource
from register import agw_reg_anp_resource as anp_resource
from register import agw_reg_mcp_resource as mcp_resource
from register import agw_reg_config_info as config_info
from register import agw_reg_endpoint as reg_endpoint

# guard modules
from guard import agw_grd_pii_table as guard_pii_table
from guard import agw_grd_llm_tables as guard_llm_tables

from register import agw_reg_instance_id_manager as instance_id_manager
from register import agw_reg_backend_port_manager as backend_port_manager
from register import agw_reg_mcp_tool_resource as mcp_tool_resource
from register import agw_reg_agent_skill_mapping as agent_skill_mapping
from register import agw_reg_skill_resource as skill_resource

def wait_for_mysql(host="127.0.0.1", port=3306, timeout=30, interval=1):
    """
    Wait until MySQL is reachable over TCP before creating tables.

    When container and host start together, MySQL may become ready after agentgateway.
    Creating tables too early raises (2003, Connection refused) and crashes startup.
    Poll until MySQL is reachable; on timeout log a warning and continue (do not block startup).

    Returns: True=ready / False=timeout
    """
    logger.info(f"waiting for MySQL {host}:{port} (timeout={timeout}s) ...")
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with socket.create_connection((host, port), timeout=interval) as sock:
                logger.info(f"MySQL {host}:{port} is ready")
                return True
        except OSError as e:
            logger.info(f"MySQL not ready yet: {e}, retrying in {interval}s ...")
            time.sleep(interval)
    logger.info(f"WARN: MySQL {host}:{port} not ready after {timeout}s, continue anyway")
    return False


# Retryable MySQL error codes during table creation:
#   2003 connection refused (mariadb not ready) / 2013 connection lost
#   1045 bad credentials / 1698 empty password or unix_socket auth (init-db.sh not finished)
#   1049 database does not exist
DB_INIT_RETRY_ERRORS = {2003, 2013, 1045, 1698, 1049}


def init_database(max_attempts: int = 20, interval: int = 3) -> None:
    """Create tables in order; retry a limited number of times while the account is not ready.

    init-db.sh runs in the background from the entrypoint, concurrently with this process
    started by supervisord; the agentgw account may not exist yet. A first auth failure
    used to crash the process (supervisord startretries=3 then FATAL, port 50001 never up).
    """
    for attempt in range(1, max_attempts + 1):
        try:
            # auth module init
            agw_auth_security.create_sql_table(RX_TOKEN_TABLE_NAME)

            # register module init
            agent_resource.create_agent_resource_table()
            anp_resource.create_anp_resource_table()
            mcp_resource.create_mcp_resource_table()
            # config_info: stores agent agent_card / ANP ad.json (table owned by this module)
            config_info.create_config_info_table()
            port_manager.create_port_manager_table()

            # guard modules
            guard_pii_table.create_guard_pii_table()
            guard_llm_tables.create_guard_model_table()
            guard_llm_tables.create_guard_llm_config_table()

            instance_id_manager.create_instance_id_manager_table()
            backend_port_manager.create_backend_port_manager_table()
            mcp_tool_resource.create_mcp_tool_resource_table()
            skill_resource.create_skill_resource_table()
            agent_skill_mapping.create_agent_skill_mapping_table()

            # API key authorization table: agw_auth_blueprint creates it on import, when the account
            # may not be ready yet (warning only, no retry). Create it again here once DB is ready (idempotent).
            from auth.apikey import agw_auth_blueprint
            agw_auth_blueprint.ensure_auth_table()
            return
        except pymysql.err.OperationalError as e:
            code = e.args[0] if e.args else None
            if code not in DB_INIT_RETRY_ERRORS or attempt >= max_attempts:
                raise
            logger.info(f"Database not ready (code {code}), retrying in {interval}s ({attempt}/{max_attempts}): {e}")
            time.sleep(interval)


if __name__ == "__main__":

    # Wait for MySQL before creating tables to avoid Connection refused during startup.
    wait_for_mysql()

    # Create tables (with limited retries while account/database not ready).
    init_database()

    # ==================== Start probe services ====================
    sys.path.insert(0, os.path.join(parent_dir, "register"))

    # Unified Prometheus metrics service (MCP + A2A + ANP metrics, single port)
    from register import probe_prometheus as _probe_metrics
    from register import probe_config as _probe_cfg
    t_metrics = threading.Thread(
        target=_probe_metrics.start_metrics_server,
        args=(_probe_cfg.METRICS_PORT,),
        name="probe-metrics", daemon=True,
    )
    t_metrics.start()
    logger.info("Unified Prometheus metrics server on :%d (MCP + A2A + ANP)" % _probe_cfg.METRICS_PORT)

    # MCP Probe Exporter (tier 3+4: circuit breaker + MCP JSON-RPC fallback chain)
    from register import probe_mcp as _mcp_probe
    logger.info("init t_mcp_probe")
    t_mcp = threading.Thread(target=lambda: asyncio.run(_mcp_probe.probe_loop()),
                             name="mcp-probe", daemon=True)
    logger.info("start mcp probe thread")
    t_mcp.start()
    logger.info("MCP Probe Exporter started: interval=%ss, chain=%s, threshold=%s" % (
        _probe_cfg.POLL_INTERVAL, _probe_cfg.MCP_HEALTH_CHECK_CHAIN,
        _probe_cfg.FAILURE_THRESHOLD if _probe_cfg.FAILURE_THRESHOLD >= 0 else "disabled"))

    # MCP Tool Resource Probe (writes mcp_tool_resource only: continuous probe + health writeback;
    # targets are pushed by API into the DB, no config.yaml scanning, no vector store sync;
    # transport is always streamable HTTP, all rows in the table are probed)
    from register import probe_mcp_tool as _mcp_tool_probe
    t_mcp_tool = threading.Thread(
        target=lambda: _mcp_tool_probe.run(),
        name="mcp-tool-probe", daemon=True)
    t_mcp_tool.start()
    logger.info("MCP Tool Resource Probe started: poll=%ss (targets from DB, pushed by API)" % (
        _mcp_tool_probe.POLL_INTERVAL,))

    # A2A + ANP Probe Exporter (tier 3+4: circuit breaker + HTTP GET probe, sequential in one thread)
    from register import probe_a2a_anp as _a2a_anp_probe
    t_a2a_anp = threading.Thread(target=lambda: asyncio.run(_a2a_anp_probe.probe_loop()),
                                 name="a2a-anp-probe", daemon=True)
    t_a2a_anp.start()
    logger.info("A2A+ANP Probe Exporter started: interval=%ss, threshold=%s" % (
        _probe_cfg.POLL_INTERVAL,
        _probe_cfg.FAILURE_THRESHOLD if _probe_cfg.FAILURE_THRESHOLD >= 0 else "disabled"))

    # Dual-stack listener for the management API. This API has no built-in authentication;
    # expose it only on localhost or a trusted network (see SECURITY.md).
    # use_reloader=False: avoid reloader child rebinding metrics port (9116) and restarting probe threads
    reg_endpoint.reg_app.run(host="::", port=50001, use_reloader=False)

