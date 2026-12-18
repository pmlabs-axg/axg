"""Unified .env loading and configuration defaults for the gateway.

This is the only module that reads the .env file directly.
Precedence: process environment variables > .env > DEFAULTS.
"""

import os
from pathlib import Path

from dotenv import dotenv_values, load_dotenv

ENV_FILE = Path(__file__).resolve().parent / ".env"

# Deprecated: GW_NODE_ADDR is no longer configurable; kept as a fixed
# placeholder for frontend/API compatibility.
GW_NODE_ADDR = "fd00::100"

# Single source of truth for gateway .env keys and defaults.
# Keep in sync with .env.example and agentgw-manager.sh.
DEFAULTS = {
    "AGENTGATEWAY_HOST": "",        # empty: configure later in /ui/
    "MCP_AGENT_PORT": "3000",
    "GW_DOMAIN": "beijing-dc",
}

# Renamed keys: the new name takes precedence, the legacy name is still accepted.
LEGACY_KEYS = {
    "MCP_AGENT_PORT": "MCP_AGNET_PORT",
}


def load_env() -> None:
    """Load .env; existing process environment variables take precedence."""
    load_dotenv(ENV_FILE, override=False)


def _clean(value) -> str:
    return (value or "").strip()


def _lookup(pairs, key: str) -> str:
    value = _clean(pairs.get(key))
    if value:
        return value
    legacy = LEGACY_KEYS.get(key)
    return _clean(pairs.get(legacy)) if legacy else ""


def env_value(key: str) -> str:
    """Resolve a setting from process env / .env, falling back to DEFAULTS."""
    return _lookup(os.environ, key) or DEFAULTS.get(key, "")


def read_env_file() -> dict:
    """Return the key/value pairs persisted in .env (empty dict if absent)."""
    if not ENV_FILE.exists():
        return {}
    return {key: _clean(value) for key, value in dotenv_values(ENV_FILE).items()}


def get_env_values() -> dict:
    """Return persisted .env values for known gateway keys, with defaults applied."""
    pairs = read_env_file()
    return {key: _lookup(pairs, key) or default for key, default in DEFAULTS.items()}
