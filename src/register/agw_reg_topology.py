import logging
import requests
import json
import os

from pathlib import Path

logger = logging.getLogger(__name__)

file_name = Path(__file__).resolve().stem


# health_status (1=healthy, 0=unhealthy) -> topology status string
_STATUS_ONLINE = "online"
_STATUS_OFFLINE = "offline"


def _status_from_health(item):
    """Map a resource row's health_status to a topology status string.

    health_status semantics are documented in the register module columns:
      1 -> healthy   -> "online"
      0 -> unhealthy -> "offline"
    NULL / missing column / invalid value -> "offline" (conservative: only show online when confirmed)
    """
    if not isinstance(item, dict):
        return _STATUS_OFFLINE
    try:
        return _STATUS_ONLINE if int(item.get("health_status")) == 1 else _STATUS_OFFLINE
    except (TypeError, ValueError):
        return _STATUS_OFFLINE


from . import agw_reg_config_info as config_info
from . import agw_reg_agent_resource as agent_resource
from . import agw_reg_manager as reg_manager
from . import agw_reg_mcp_resource as mcp_resource
from . import agw_reg_anp_resource as anp_resource
from . import agw_reg_config_env as config_env
from flask import request
from init import agw_init_config as init_config
from ruamel.yaml import YAML


def _parse_mcp_targets(targets, tools):
    """Parse the MCP targets list, extract tool info, and append it to tools."""
    for target in targets:
        name = target.get("name")
        if not name:
            continue

        url = ""

        # HTTP/HTTPS MCP target
        if "mcp" in target:
            mcp_info = target.get("mcp", {})
            host = mcp_info.get("host", "")
            if host.startswith("http://"):
                url = host
            elif host.startswith("https://"):
                url = host
            elif host:
                path = mcp_info.get("path", "")
                port = mcp_info.get("port", 443)
                scheme = "https" if port == 443 else "http"
                if path:
                    sep = "" if path.startswith("/") else "/"
                    url = f"{scheme}://{host}:{port}{sep}{path}"
                else:
                    url = f"{scheme}://{host}:{port}"

        # stdio MCP target
        elif "stdio" in target:
            stdio_info = target.get("stdio", {})
            cmd = stdio_info.get("cmd", "")
            args = stdio_info.get("args", [])
            if cmd:
                args_str = " ".join(str(a) for a in args) if args else ""
                url = f"stdio://{cmd}" + (f" {args_str}" if args_str else "")

        tools.append({
            "name": name,
            "url": url,
            "status": "online"
        })


def _get_tools_from_config():
    """Read MCP targets under non-MCP-Agent ports from config.yaml as tools."""
    try:
        current_dir = Path(__file__).resolve().parent
        config_path = current_dir / "../../lib/agentgateway/config.yaml"

        yaml = YAML()
        with open(config_path, "r", encoding="utf-8") as f:
            data = yaml.load(f)

        binds = data.get("binds", []) if data else []

        # Local MCP agent ports already registered, used to filter out non-tool MCP targets.
        mcp_ret, mcp_items = reg_manager.mcp_get_all()

        excluded_ports = set()
        if mcp_ret and mcp_items:
            for item in mcp_items:
                port = item.get("port")
                if port is not None:
                    excluded_ports.add(int(port))

        tools = []

        # 1. Read MCP targets from the legacy binds path (backward compatible).
        for bind in binds:
            bind_port = bind.get("port")
            if bind_port is not None and int(bind_port) in excluded_ports:
                continue

            listeners = bind.get("listeners", [])
            if not listeners:
                continue
            routes = listeners[0].get("routes", [])
            if not routes:
                continue
            backends = routes[0].get("backends", [])

            for backend in backends:
                if "mcp" not in backend:
                    continue
                mcp_cfg = backend["mcp"]
                if not mcp_cfg or not isinstance(mcp_cfg, dict):
                    continue
                targets = mcp_cfg.get("targets", [])
                if not targets:
                    continue
                _parse_mcp_targets(targets, tools)

        # 2. Read MCP targets from the new top-level mcp path (1.4.0 schema).
        mcp_section = data.get("mcp", {}) if data else {}
        if mcp_section and isinstance(mcp_section, dict):
            targets = mcp_section.get("targets", [])
            if targets:
                _parse_mcp_targets(targets, tools)

        return tools
    except Exception:
        return []


def get_basic_data():

    agents = []
    gateways = []
    # 1. a2a agent 
    a2a_ret, a2a_items = reg_manager.a2a_get_all()
    if a2a_ret and a2a_items:
        for item in a2a_items:
            agents.append({
                "name": item.get("name", "unknown"),
                "agentType": "A2A",
                "status": _status_from_health(item)
            })

    # 2. mcp agent
    mcp_ret, mcp_items = reg_manager.mcp_get_all()
    if mcp_ret and mcp_items:
        for item in mcp_items:
            agents.append({
                "name": item.get("name", "unknown"),
                "agentType": "MCP",
                "status": _status_from_health(item)
            })

    # 3. anp agent
    anp_ret, anp_items = reg_manager.anp_get_all()
    if anp_ret and anp_items:
        for item in anp_items:
            agents.append({
                "name": item.get("name", "unknown"),
                "agentType": "ANP",
                "status": _status_from_health(item)
            })

    # 4. agent-gateway
    gw_name = init_config.GW_DOMAIN
    logger.info("get_basic_data gw_name: %s", gw_name)
    gateways.append({
        "name": gw_name,
        "type": "internal"
    })

    # 5. tools
    tools = []
    tool_list = _get_tools_from_config()
    for tool in tool_list:
        tools.append({
            "name": tool["name"],
            "status": tool["status"]
        })

    return {
        "agents": agents,
        "gateways": gateways,
        "tools": tools,
        "remote-agents": []
    }

def _parse_config_content(content_str):
    """
    Compatible with both config_info.content formats:
        1. JSON string (A2A/ANP card) -> take description + skills/interfaces
        2. Plain-text description (short ANP form) -> use the text as description
    Returns: (description, skills_list)
    """
    description = ""
    skills = []

    if not content_str:
        return description, skills

    # Try JSON parsing.
    try:
        content = json.loads(content_str)
    except (json.JSONDecodeError, ValueError):
        # Plain-text format: use directly as description.
        return content_str.strip(), []

    # JSON parsed successfully.
    if not isinstance(content, dict):
        return str(content).strip(), []

    description = content.get("description", "") or ""
    # A2A uses skills, ANP uses interfaces; unified fallback.
    skills_list = content.get("skills", []) or content.get("interfaces", [])
    for s in skills_list:
        if isinstance(s, dict) and s.get("description"):
            skills.append(s["description"])

    return description, skills


def get_agent_info(request):
    name = request.args.get('name')
    agentType = request.args.get('agentType')
    gw_name = init_config.GW_DOMAIN
    if not name:
        return False, "Parameter error: name cannot be empty"

    if agentType not in ("A2A", "MCP", "ANP"):
        return False, "Parameter error: agentType must be A2A, MCP or ANP"

    # Detect remote agent: compare the first "."-delimited name segment with gw_name.
    is_remote = False
    prefix = name.split(".")[0] if "." in name else name
    if prefix != gw_name:
        is_remote = True

    # Look up agent info by agentType.
    if agentType == "A2A":
        findRet, findItem = agent_resource.find_agent_resource_item_by_name(name)
        if not findRet:
            return False, f"A2A agent not found: {name}"

        description = ""
        skills = []
        cfg_ret, cfg_item = config_info.find_config_info_item(name)
        if cfg_ret and cfg_item:
            content_str = cfg_item.get("content", "")
            if content_str:
                description, skills = _parse_config_content(content_str)
        return True, {
            "name": findItem.get("name", name),
            "url": findItem.get("url", ""),
            "agentType": "A2A",
            "status": _status_from_health(findItem),
            "description": description,
            "skills": skills
        }
    elif agentType == "MCP":
        if not is_remote:
            # Local MCP agent lookup.
            findRet, findItem = mcp_resource.find_mcp_resource_item_by_name(name)
            if not findRet:
                return False, f"MCP agent not found: {name}"

            description = ""

            return True, {
                "name": findItem.get("name", name),
                "url": findItem.get("url", ""),
                "agentType": "MCP",
                "status": _status_from_health(findItem),
                "description": description
            }
        else:
            return False, f"Remote MCP agent not supported: {name}"
    elif agentType == "ANP":
        findRet, findItem = anp_resource.find_anp_resource_item_by_name(name)
        if not findRet:
            return False, f"ANP agent not found: {name}"

        description = ""
        skills = []
        cfg_ret, cfg_item = config_info.find_config_info_item(name)
        if cfg_ret and cfg_item:
            content_str = cfg_item.get("content", "")
            if content_str:
                description, skills = _parse_config_content(content_str)

        return True, {
            "name": findItem.get("name", name),
            "url": findItem.get("url", ""),
            "agentType": "ANP",
            "status": _status_from_health(findItem),
            "description": description,
            "skills": skills
        }

def get_gateway_info(request):
    name = request.args.get('name')

    if not name:
        return False, "Parameter error: name cannot be empty"

    gw_domain = init_config.GW_DOMAIN

    if name != gw_domain:
        return False, f"Gateway not found: {name}"

    # Local gateway: address comes from /register/gateway GET agentgateway_host (same as routing).
    config = config_env.get_env_config()
    adress = config.get("agentgateway_host", "")
    if adress.startswith("[") and adress.endswith("]"):
        adress = adress[1:-1]
    if not adress:
        adress = init_config.AGENTGATEWAY_HOST   # Fallback to the in-memory value when config is empty.

    # Count A2A/MCP/ANP agents.
    a2a_count = 0
    mcp_count = 0
    a2a_ret, a2a_items = reg_manager.a2a_get_all()
    if a2a_ret and a2a_items:
        a2a_count = len(a2a_items)

    mcp_ret, mcp_items = reg_manager.mcp_get_all()
    if mcp_ret and mcp_items:
        mcp_count = len(mcp_items)

    anp_count = 0
    anp_ret, anp_items = reg_manager.anp_get_all()
    if anp_ret and anp_items:
        anp_count = len(anp_items)

    agentStats = {
        "a2a": a2a_count,
        "mcp": mcp_count,
        "anp": anp_count
    }

    tool_list = _get_tools_from_config()
    toolStats = {
        "total": len(tool_list)
    }

    return True, {
        "name": gw_domain,
        "type": "internal",
        "address": adress,
        "agentStats": agentStats,
        "toolStats": toolStats
    }


def get_tool_info(request):
    """Return tool details."""
    name = request.args.get('name')
    if not name:
        return False, "Parameter error: name cannot be empty"

    tool_list = _get_tools_from_config()
    for tool in tool_list:
        if tool["name"] == name:
            return True, {
                "name": tool["name"],
                "address": tool["url"],
                "status": tool["status"]
            }

    return False, f"can not find tool with name:{name}"


def get_tool_summary():
    """Return tool summary: all tools and the tool count (reuses _get_tools_from_config)."""
    tool_list = _get_tools_from_config()

    tools = []
    for tool in tool_list:
        tools.append({
            "name": tool["name"],
            "address": tool["url"],
            "status": tool["status"]
        })

    return {
        "tools": tools,
        "total": len(tools)
    }



