import logging

from init.agw_init_env import GW_NODE_ADDR, env_value, load_env

logger = logging.getLogger(__name__)

load_env()

AGENTGATEWAY_HOST = env_value("AGENTGATEWAY_HOST")
MCP_AGENT_PORT = env_value("MCP_AGENT_PORT")
GW_DOMAIN = env_value("GW_DOMAIN")

logger.info(f"AGENTGATEWAY_HOST: {AGENTGATEWAY_HOST}")
logger.info(f"MCP_AGENT_PORT: {MCP_AGENT_PORT}")
logger.info(f"GW_DOMAIN: {GW_DOMAIN}")

if not GW_DOMAIN:
    raise RuntimeError("Startup config check failed:\n  GW_DOMAIN is not configured in .env")
