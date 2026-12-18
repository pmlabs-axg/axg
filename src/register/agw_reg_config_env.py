import logging
import os
import re
from pathlib import Path
import tempfile

from init import agw_init_env as init_env

logger = logging.getLogger(__name__)

file_name = Path(__file__).resolve().stem

ENV_FILE = str(init_env.ENV_FILE)


def read_env_file():
    """Return key/value pairs persisted in .env."""
    return init_env.read_env_file()


def get_env_config():
    """Return effective gateway config (same defaults as startup) for the UI/API."""
    values = init_env.get_env_values()
    return {
        # GW_NODE_ADDR is deprecated: fixed placeholder for frontend validation.
        "gw_node_addr": init_env.GW_NODE_ADDR,
        "gw_domain": values["GW_DOMAIN"],
        "agentgateway_host": values["AGENTGATEWAY_HOST"],
        "mcp_agent_port": values["MCP_AGENT_PORT"],
    }


def update_env_config(key_values):
    if not os.path.exists(ENV_FILE):
        logger.info(f"{file_name}: {ENV_FILE} not found")
        return False

    allowed_keys = {"GW_DOMAIN", "AGENTGATEWAY_HOST"}

    for k in key_values:
        if k not in allowed_keys:
            logger.info(f"{file_name}: unknown key '{k}'")
            return False

    with open(ENV_FILE, "r", encoding="utf-8") as f:
        lines = f.readlines()

    updated_keys = set()
    new_lines = []
    for line in lines:
        stripped = line.strip()
        m = re.match(r"^([A-Za-z_][A-Za-z0-9_]*)\s*=", stripped)
        if m and m.group(1) in key_values:
            key = m.group(1)
            new_lines.append(f"{key}={key_values[key]}\n")
            updated_keys.add(key)
        else:
            new_lines.append(line)

    # Ensure the last line ends with a newline before appending so keys do not stick together.
    if new_lines and not new_lines[-1].endswith("\n"):
        new_lines[-1] = new_lines[-1] + "\n"

    for k, v in key_values.items():
        if k not in updated_keys:
            new_lines.append(f"{k}={v}\n")

    fd, tmp_path = tempfile.mkstemp(dir=os.path.dirname(ENV_FILE), suffix=".tmp")
    try:
        # Rewrite the original file in place: it is a bind-mounted single file,
        # so replacing it by rename would fail with EBUSY in the container.
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.writelines(new_lines)
        with open(tmp_path, "r", encoding="utf-8") as f_tmp:
            content = f_tmp.read()
        with open(ENV_FILE, "w", encoding="utf-8") as f_env:
            f_env.write(content)
    except Exception:
        if os.path.exists(tmp_path):
            os.unlink(tmp_path)
        raise

    logger.info(f"{file_name}: update_env_config {key_values} OK")
    return True
