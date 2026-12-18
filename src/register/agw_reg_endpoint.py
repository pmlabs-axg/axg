import logging

from flask import Flask, request, jsonify, Response
import ipaddress
import json
import os
import re

import subprocess

from . import agw_reg_manager as reg_manager
from . import agw_reg_topology as topology
from . import agw_reg_firstpage as firstpage
from . import agw_reg_config_env as config_env
from . import agw_reg_instance_id_manager as instance_id_manager
from init import agw_init_config as init_config
from init.agw_init_config_log import sanitize_payload
from auth.apikey.agw_auth_blueprint import auth_bp, get_agent_by_client_id, delete_agent_authorizations, _invalidate_agents_cache
from guard import agw_grd_endpoint_process as grd_endpoint_process

logger = logging.getLogger(__name__)


# Management endpoints on this app (/register/*, /guard/*, /topology/*) are unauthenticated by design
# for single-node/local deployment. Enforce access control at the reverse proxy or firewall; do not
# expose port 50001 (or nginx :10001, which proxies /agent-api/ and /guard/ here) to the public
# network. See SECURITY.md.

# Initialize Flask app
reg_app = Flask(__name__)

reg_app.config["JSON_AS_ASCII"] = False
reg_app.json.ensure_ascii = False  # Flask >= 2.2 compatibility

reg_app.register_blueprint(auth_bp)

# ====================== CORS support (manual response headers) ======================
@reg_app.after_request
def add_cors_headers(response):
    """Add CORS headers to all responses"""
    # Wildcard CORS is a browser cross-origin convenience only, not an access control boundary.
    # It can be restricted to a specific frontend origin in production; access control must be
    # enforced by the network or reverse proxy (see SECURITY.md).
    response.headers['Access-Control-Allow-Origin'] = '*'
    response.headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization'
    response.headers['Access-Control-Allow-Methods'] = 'GET, POST, PUT, DELETE, OPTIONS'
    return response

# Invalidate the short-TTL get_all_agents cache (agw_auth_blueprint._AGENTS_CACHE) after agent
# register/unregister/update so the authorization page sees the latest agent list immediately
_AGENT_MUTATION_PREFIXES = (
    "/register/a2a", "/register/anp", "/register/mcp"
)

@reg_app.after_request
def invalidate_agents_cache_after_mutation(response):
    try:
        if (request.method in ("POST", "PUT", "DELETE")
                and request.path.startswith(_AGENT_MUTATION_PREFIXES)
                and response.status_code < 400):
            _invalidate_agents_cache()
    except Exception as e:
        logger.info(f"Invalidate agents cache hook error: {e}")
    return response

@reg_app.route('/', defaults={'path': ''}, methods=['OPTIONS'])
@reg_app.route('/<path:path>', methods=['OPTIONS'])
def handle_options(path):
    """Handle OPTIONS preflight requests"""
    response = jsonify({'status': 'ok'})
    # Same wildcard CORS policy as add_cors_headers (see comment there).
    response.headers['Access-Control-Allow-Origin'] = '*'
    response.headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization'
    response.headers['Access-Control-Allow-Methods'] = 'GET, POST, PUT, DELETE, OPTIONS'
    return response, 200

# ====================== A2A business methods ======================
def ep_a2a_agent_register(json_data):
    """Register an A2A agent"""
    json_str = json.dumps(json_data)
    logger.info(f"json_str: {sanitize_payload(json_data)}")

    regRet,regRsp = reg_manager.a2a_agent_register(json_str)
    if not regRet:
        if regRsp:
            return jsonify({"code": -32602, "message": f"{regRsp}", "data": f"{regRsp}"}), 400
        else:
            return jsonify({"code": -32603, "message": "Register failed: Internal Error", "data": f"Register failed"}), 500

    return jsonify(regRsp), 200


def ep_a2a_agent_unregister(json_data, auth_header):
    """Unregister an A2A agent"""
    json_str = json.dumps(json_data)
    logger.info(f"json_str: {sanitize_payload(json_data)}")

    unregRet, unregRsp = reg_manager.a2a_agent_unregister(json_str, auth_header)
    if not unregRet:
        if unregRsp:
            return jsonify({"code": -32602, "message": f"{unregRsp}", "data": f"{unregRsp}"}), 400
        else:
            return jsonify({"code": -32603, "message": "Unregister failed: Internal Error", "data": f"Unregister failed"}), 500

    # Clean up authorization config (DB client_name/backend_name + config.yaml)
    agent_name = json_data.get("name") or json_data.get("agentName")
    if agent_name:
        _, credential, _, _ = get_agent_by_client_id(agent_name)
        delete_agent_authorizations(agent_name, credential)
        logger.info(f"Cleaned authorizations for agent: {agent_name}")
    else:
        logger.info("Warning: No agent name in unregister request, skipping authorization cleanup")

    return jsonify("unregister success!"), 200


def ep_a2a_agent_update(json_data):
    """Update an A2A agent"""
    json_str = json.dumps(json_data)
    logger.info(f"json_str: {sanitize_payload(json_data)}")

    updateRet,updateRsp = reg_manager.a2a_agent_update(json_str)
    if not updateRet:
        if updateRsp:
            return jsonify({"code": -32602, "message": f"{updateRsp}", "data": f"{updateRsp}"}), 400
        else:
            return jsonify({"code": -32603, "message": "Update failed: Internal Error", "data": f"Update failed"}), 500

    return jsonify(updateRsp), 200

def ep_a2a_list_agents():
    """Get registered A2A agent info"""

    getRet, getItems = reg_manager.a2a_get_all()
    if not getRet:
        if getItems:
            return jsonify({"code": -32602, "message": f"{getItems}", "data": f"{getItems}"}), 400
        else:
            return jsonify({"code": -32603, "message": "Get failed: Internal Error", "data": f"Get failed"}), 500

    formatted_items = []
    for item in getItems:
        item["source"] = "local"
        formatted_items.append(item)
    return jsonify(formatted_items), 200

# ====================== A2A HTTP endpoints ======================
@reg_app.route("/register/a2a", methods=["POST", "DELETE", "PUT"])

def register_a2a_endpoint():
    """Register A2A endpoint"""

    logger.info("register A2A endpoint start processing requests ...")

    # 1. Parse request
    try:
        request_data = request.get_json()
        logger.info(f"request_data: {sanitize_payload(request_data)}")
    except json.JSONDecodeError:
        return {"error": -32700, "message": "Parsing error, Invalid JSON format"}

    method = request.method
    logger.info(f"HTTP Method: {method}")

    # 2. Process request
    if method == 'POST':
        ok, err = _validate_gateway_host()
        if not ok:
            return jsonify({"error": -32602, "message": err}), 400
        agent_name = request_data.get("agentName", "")
        agent_url = request_data.get("agentUrl", "")
        instance_id = instance_id_manager.allocate_instance_id(agent_name, agent_url)
        if instance_id is None:
            return jsonify({"code": -32603, "message": "No available instance ID"}), 500
        request_data["instanceId"] = str(instance_id)
        resp, status = ep_a2a_agent_register(request_data)
        if status != 200:
            instance_id_manager.release_instance_id(agent_name, instance_id)
        return resp, status
    elif method == 'DELETE':
        auth_header = request.headers.get('Authorization')
        if not auth_header:
            return jsonify({"error": -32602, "message": "Miss Authorization"}), 401
        agent_resource_name = request_data.get("agentName", "")
        if not agent_resource_name:
            return jsonify({"error": -32602, "message": "Missing agentResourceName"}), 400
        request_data["agentResourceName"] = agent_resource_name
        resp, status = ep_a2a_agent_unregister(request_data, auth_header)
        if status == 200:
            parts = agent_resource_name.split(".a2a.", 1)
            if len(parts) == 2:
                tail = parts[1]
                instance_idx = tail.rfind(".instance-")
                if instance_idx != -1:
                    agent_name = tail[:instance_idx]
                    instance_id = tail[instance_idx + len(".instance-"):]
                    instance_id_manager.release_instance_id(agent_name, int(instance_id))
        return resp, status
    elif method == 'PUT':
        agent_name = request_data.get("agentName", "")
        agent_url = request_data.get("agentUrl", "")
        instance_id = instance_id_manager.find_instance_id(agent_name, agent_url)
        if instance_id is not None:
            request_data["instanceId"] = str(instance_id)
        return ep_a2a_agent_update(request_data)
    else:
        return jsonify({"error": -32602, "message": "Method not allowed"}), 405

@reg_app.route("/register/a2a-internal", methods=["GET"])
def get_a2a_endpoint():
    """Get A2A agent list (GET)"""
    logger.info("GET request for A2A endpoint ...")
    return ep_a2a_list_agents()
# ====================== MCP business methods ======================
def ep_mcp_agent_register(json_data):
    """Register an MCP agent"""
    json_str = json.dumps(json_data)
    logger.info(f"json_str: {sanitize_payload(json_data)}")

    regRet,regRsp = reg_manager.mcp_agent_register_split_mode(json_str)
    if not regRet:
        if regRsp:
            return jsonify({"code": -32602, "message": f"{regRsp}", "data": f"{regRsp}"}), 400
        else:
            return jsonify({"code": -32603, "message": "Register failed: Internal Error", "data": f"Register failed"}), 500

    return jsonify(regRsp), 200


def ep_mcp_agent_unregister(json_data, auth_header):
    """Unregister an MCP agent"""
    json_str = json.dumps(json_data)
    logger.info(f"json_str: {sanitize_payload(json_data)}")

    unregRet, unregRsp = reg_manager.mcp_agent_unregister_split_mode(json_str, auth_header)
    if not unregRet:
        if unregRsp:
            return jsonify({"code": -32602, "message": f"{unregRsp}", "data": f"{unregRsp}"}), 400
        else:
            return jsonify({"code": -32603, "message": "Unregister failed: Internal Error", "data": f"Unregister failed"}), 500

    agent_name = json_data.get("name") or json_data.get("agentName")
    if agent_name:
        _, credential, _, _ = get_agent_by_client_id(agent_name)
        delete_agent_authorizations(agent_name, credential)
        logger.info(f"Cleaned authorizations for agent: {agent_name}")
    else:
        logger.info("Warning: No agent name in unregister request, skipping authorization cleanup")

    return jsonify("unregister success!"), 200


def ep_mcp_agent_update(json_data):
    """Update an MCP agent"""
    json_str = json.dumps(json_data)
    logger.info(f"json_str: {sanitize_payload(json_data)}")

    updateRet,updateRsp = reg_manager.mcp_update(json_str)
    if not updateRet:
        if updateRsp:
            return jsonify({"code": -32602, "message": f"{updateRsp}", "data": f"{updateRsp}"}), 400
        else:
            return jsonify({"code": -32603, "message": "Update failed: Internal Error", "data": f"Update failed"}), 500

    return jsonify(updateRsp), 200

def ep_mcp_list_agents():
    """Get registered local MCP agent info"""
    getRet, getItems = reg_manager.mcp_get_all()
    if not getRet:
        if getItems:
            return jsonify({"code": -32602, "message": f"{getItems}", "data": f"{getItems}"}), 400
        else:
            return jsonify({"code": -32603, "message": "Get failed: Internal Error", "data": f"Get failed"}), 500

    formatted_items = []
    for item in getItems:
        item["source"] = "local"
        formatted_items.append(item)

    return jsonify(formatted_items), 200

# ====================== ANP business methods ======================
def ep_anp_agent_register(json_data):
    """Register an ANP agent"""
    json_str = json.dumps(json_data)
    logger.info(f"json_str: {sanitize_payload(json_data)}")

    regRet, regRsp = reg_manager.anp_agent_register(json_str)
    if not regRet:
        if regRsp:
            return jsonify({"code": -32602, "message": f"{regRsp}", "data": f"{regRsp}"}), 400
        else:
            return jsonify({"code": -32603, "message": "Register failed: Internal Error", "data": f"Register failed"}), 500

    return jsonify(regRsp), 200

def ep_anp_agent_unregister(json_data, auth_header):
    """Unregister an ANP agent"""
    json_str = json.dumps(json_data)
    logger.info(f"json_str: {sanitize_payload(json_data)}")

    unregRet, unregRsp = reg_manager.anp_agent_unregister(json_str, auth_header)
    if not unregRet:
        if unregRsp:
            return jsonify({"code": -32602, "message": f"{unregRsp}", "data": f"{unregRsp}"}), 400
        else:
            return jsonify({"code": -32603, "message": "Unregister failed: Internal Error", "data": f"Unregister failed"}), 500

    agent_name = json_data.get("name") or json_data.get("agentName")
    if agent_name:
        _, credential, _, _ = get_agent_by_client_id(agent_name)
        delete_agent_authorizations(agent_name, credential)
        logger.info(f"Cleaned authorizations for ANP agent: {agent_name}")
    else:
        logger.info("Warning: No agent name in unregister request, skipping authorization cleanup")

    return jsonify("unregister success!"), 200

def ep_anp_list_agents():
    """Get registered ANP agent info"""
    getRet, getItems = reg_manager.anp_get_all()
    if not getRet:
        if getItems:
            return jsonify({"code": -32602, "message": f"{getItems}", "data": f"{getItems}"}), 400
        else:
            return jsonify({"code": -32603, "message": "Get failed: Internal Error", "data": f"Get failed"}), 500

    formatted_items = []
    for item in getItems:
        formatted_items.append(item)
    logger.info(f"ep_anp_list_agents formatted_items: {formatted_items}")
    return jsonify(formatted_items), 200

# ====================== ANP HTTP endpoints ======================
@reg_app.route("/register/anp", methods=["POST", "DELETE"])
def register_anp_endpoint():
    """Register ANP endpoint"""

    logger.info("register ANP endpoint start processing requests ...")

    # 1. Parse request
    try:
        request_data = request.get_json()
        logger.info(f"request_data: {sanitize_payload(request_data)}")
    except json.JSONDecodeError:
        return {"error": -32700, "message": "Parsing error, Invalid JSON format"}

    method = request.method
    logger.info(f"HTTP Method: {method}")

    # 2. Process request
    if method == 'POST':
        ok, err = _validate_gateway_host()
        if not ok:
            return jsonify({"error": -32602, "message": err}), 400
        agent_name = request_data.get("agentName", "")
        agent_url = request_data.get("agentUrl", "")
        instance_id = instance_id_manager.allocate_instance_id(agent_name, agent_url)
        if instance_id is None:
            return jsonify({"code": -32603, "message": "No available instance ID"}), 500
        request_data["instanceId"] = str(instance_id)
        resp, status = ep_anp_agent_register(request_data)
        if status != 200:
            instance_id_manager.release_instance_id(agent_name, instance_id)
        return resp, status
    elif method == 'DELETE':
        auth_header = request.headers.get('Authorization')
        if not auth_header:
            return jsonify({"error": -32602, "message": "Miss Authorization"}), 401
        agent_resource_name = request_data.get("agentName", "")
        if not agent_resource_name:
            return jsonify({"error": -32602, "message": "Missing agentResourceName"}), 400
        request_data["agentResourceName"] = agent_resource_name
        resp, status = ep_anp_agent_unregister(request_data, auth_header)
        if status == 200:
            parts = agent_resource_name.split(".anp.", 1)
            if len(parts) == 2:
                tail = parts[1]
                instance_idx = tail.rfind(".instance-")
                if instance_idx != -1:
                    agent_name = tail[:instance_idx]
                    instance_id = tail[instance_idx + len(".instance-"):]
                    instance_id_manager.release_instance_id(agent_name, int(instance_id))
        return resp, status
    else:
        return jsonify({"error": -32602, "message": "Method not allowed"}), 405

@reg_app.route("/register/anp-internal", methods=["GET"])
def get_anp_endpoint():
    """Get ANP agent list (GET)"""
    logger.info("GET request for ANP endpoint ...")
    return ep_anp_list_agents()

# ====================== MCP HTTP endpoints ======================
@reg_app.route("/register/mcp", methods=["POST", "DELETE", "PUT"])
def register_mcp_endpoint():
    """Register MCP endpoint"""

    logger.info("register MCP endpoint start processing requests ...")

    # 1. Parse request
    try:
        request_data = request.get_json()
        logger.info(f"request_data: {sanitize_payload(request_data)}")
    except json.JSONDecodeError:
        return {"error": -32700, "message": "Parsing error, Invalid JSON format"}

    method = request.method
    logger.info(f"HTTP Method: {method}")

    # 2. Process request
    if method == 'POST':
        ok, err = _validate_gateway_host()
        if not ok:
            return jsonify({"error": -32602, "message": err}), 400
        agent_name = request_data.get("agentName", "")
        agent_url = request_data.get("agentUrl", "")
        instance_id = instance_id_manager.allocate_instance_id(agent_name, agent_url)
        if instance_id is None:
            return jsonify({"code": -32603, "message": "No available instance ID"}), 500
        request_data["instanceId"] = str(instance_id)
        resp, status = ep_mcp_agent_register(request_data)
        if status != 200:
            instance_id_manager.release_instance_id(agent_name, instance_id)
        return resp, status
    elif method == 'DELETE':
        auth_header = request.headers.get('Authorization')
        if not auth_header:
            return jsonify({"error": -32602, "message": "Miss Authorization"}), 401
        mcp_resource_name = request_data.get("agentName", "")
        if not mcp_resource_name:
            return jsonify({"error": -32602, "message": "Missing mcpResourceName"}), 400
        request_data["mcpResourceName"] = mcp_resource_name
        resp, status = ep_mcp_agent_unregister(request_data, auth_header)
        if status == 200:
            parts = mcp_resource_name.split(".mcp.", 1)
            if len(parts) == 2:
                tail = parts[1]
                instance_idx = tail.rfind(".instance-")
                if instance_idx != -1:
                    agent_name = tail[:instance_idx]
                    instance_id = tail[instance_idx + len(".instance-"):]
                    instance_id_manager.release_instance_id(agent_name, int(instance_id))
        return resp, status
    elif method == 'PUT':
        agent_name = request_data.get("agentName", "")
        agent_url = request_data.get("agentUrl", "")
        instance_id = instance_id_manager.find_instance_id(agent_name, agent_url)
        if instance_id is not None:
            request_data["instanceId"] = str(instance_id)
        return ep_mcp_agent_update(request_data)
    else:
        return jsonify({"error": -32602, "message": "Method not allowed"}), 405


def _validate_mcp_tool_auth(auth_key):
    """Validate the optional authKey object (authentication config).

    Shape: {"gwToken": str, "gwClientId": str, "gwClientSecret": str}
    All three fields are optional but must be strings (None means not provided).
    Returns (ok: bool, payload: dict, message: str); payload is {} when not provided.
    """
    if auth_key is None:
        return True, {}, ""
    if not isinstance(auth_key, dict):
        return False, None, "Invalid field: authKey (must be a JSON object)"

    payload = {}
    for key in ("gwToken", "gwClientId", "gwClientSecret"):
        value = auth_key.get(key)
        if value is None:
            continue
        if not isinstance(value, str):
            return False, None, f"Invalid field: authKey.{key} (must be a string)"
        value = value.strip()
        if value:
            payload[key] = value
    return True, payload, ""


def _validate_mcp_tool_data(data):
    """Validate required toolName / endpoint and optional authKey (for registration).

    toolName is the raw tool name; the business layer joins it into the full resource name.
    Transport is always streamable HTTP; no type field anymore.

    Returns (ok: bool, payload: dict, message: str):
        - ok=True: payload contains normalized toolName / endpoint / authKey;
        - on failure: message is the error text.
    """
    if not isinstance(data, dict):
        return False, None, "Request body must be a JSON object"

    tool_name = (data.get("toolName") or "").strip()
    endpoint = (data.get("endpoint") or "").strip()

    if not tool_name:
        return False, None, "Missing required field: toolName"
    if not endpoint:
        return False, None, "Missing required field: endpoint"

    ok, auth_payload, err = _validate_mcp_tool_auth(data.get("authKey"))
    if not ok:
        return False, None, err

    return True, {
        "toolName": tool_name,
        "endpoint": endpoint,
        "authKey": auth_payload,
    }, ""


def _validate_mcp_tool_unregister_data(data):
    """Validate required toolName / endpoint for unregistration.

    Unlike registration, toolName here is the FULL resource name already assembled
    (e.g. guangzhou-dc1.mcp-tool.demo.instance-1), returned by the query API and passed back as-is;
    the business layer does not re-assemble it, consistent with mcpResourceName in mcp_resource.

    Returns (ok: bool, payload: dict, message: str):
        - ok=True: payload contains toolName / endpoint;
        - on failure: message is the error text.
    """
    if not isinstance(data, dict):
        return False, None, "Request body must be a JSON object"

    tool_name = (data.get("toolName") or "").strip()
    endpoint = (data.get("endpoint") or "").strip()

    if not tool_name:
        return False, None, "Missing required field: toolName"
    if not endpoint:
        return False, None, "Missing required field: endpoint"

    return True, {
        "toolName": tool_name,
        "endpoint": endpoint,
    }, ""


@reg_app.route("/register/mcp-tool", methods=["POST", "DELETE"])
def register_mcp_tool_endpoint():
    """HTTP entry for MCP Tool resource registration / unregistration.

    Only parses the request body and dispatches by HTTP method; business logic is in
      - POST   → ep_mcp_tool_register()
      - DELETE → ep_mcp_tool_unregister()
    """

    logger.info("register MCP Tool endpoint start processing requests ...")

    try:
        request_data = request.get_json()
    except json.JSONDecodeError:
        return jsonify({"code": -32700, "message": "Parsing error, Invalid JSON format"}), 400
    if not isinstance(request_data, dict) or not request_data:
        return jsonify({
            "code": -32602,
            "message": "Request body must be a non-empty JSON object",
        }), 400

    logger.info(f"request_data: {sanitize_payload(request_data)}")

    if request.method == "DELETE":
        return ep_mcp_tool_unregister(request_data)
    return ep_mcp_tool_register(request_data)


def ep_mcp_tool_register(request_data):
    """Register an MCP Tool resource.

    Request body (authKey and its fields are optional):
        {
            "toolName": "demo",
            "endpoint": "http://<host>:<port>/mcp",
            "authKey": {
                "gwToken": "xxx",
                "gwClientId": "xxx",
                "gwClientSecret": "xxx"
            }
        }

    Stored name is built the same way as mcp_resource; type segment is fixed to mcp-tool,
    instance number fixed to 1 (no multi-instance support):
        {GW_DOMAIN}.mcp-tool.{toolName}.instance-1

    Response:
        {
            "code": 0,
            "message": "ok",
            "tool_list": "tool_a,tool_b"
        }
    """
    ok, payload, err = _validate_mcp_tool_data(request_data)
    if not ok:
        return jsonify({"code": -32602, "message": err}), 400

    ret, tool_list, message = reg_manager.register_mcp_tool_resource(payload)
    if not ret:
        return jsonify({"code": -32603, "message": message}), 400

    return jsonify({
        "code": 0,
        "message": "ok",
        "tool_list": tool_list or "",
    }), 200


def ep_mcp_tool_unregister(request_data):
    """Unregister an MCP Tool resource.

    Request body:
        {
            "toolName": "guangzhou-dc1.mcp-tool.demo.instance-1",
            "endpoint": "http://<host>:<port>/mcp"
        }

    toolName is the FULL resource name returned by the query API, passed back as-is
    (consistent with mcpResourceName in mcp_resource).

    Response:
        {"code": 0, "message": "Unregister success!"}
    """
    ok, payload, err = _validate_mcp_tool_unregister_data(request_data)
    if not ok:
        return jsonify({"code": -32602, "message": err}), 400

    ret, message = reg_manager.delete_mcp_tool_resource(payload)
    if not ret:
        return jsonify({"code": -32603, "message": message}), 400

    return jsonify({
        "code": 0,
        "message": message,
    }), 200


@reg_app.route("/register/mcp-tool-internal", methods=["GET"])
def get_mcp_tool_endpoint():
    """List registered MCP Tool resources (GET).

    Returns name / endpoint / gwApikeyToken / tool_list / status / probeLatencyMs for each row;
    display field rules are in reg_manager.list_mcp_tool_resources.
    """

    logger.info("GET request for MCP Tool endpoint ...")

    data = reg_manager.list_mcp_tool_resources()
    return jsonify({"code": 0, "data": data}), 200


@reg_app.route("/register/mcp-internal", methods=["GET"])
def get_mcp_endpoint():
    """Get MCP agent list (GET)"""
    logger.info("GET request for MCP endpoint ...")
    return ep_mcp_list_agents()

# ====================== Gateway config endpoints ======================
@reg_app.route("/register/config", methods=["GET", "POST"])
def register_config_endpoint():
    if request.method == "GET":
        config = config_env.get_env_config()
        return jsonify(config), 200

    try:
        data = request.get_json()
    except json.JSONDecodeError:
        return jsonify({"error": -32700, "message": "Invalid JSON format"}), 400

    if not isinstance(data, dict) or not data:
        return jsonify({"error": -32602, "message": "Request body must be a non-empty JSON object"}), 400

    allowed_keys = {"gw_node_addr", "gw_domain"}
    unknown = [k for k in data if k not in allowed_keys]
    if unknown:
        return jsonify({"error": -32602, "message": f"Unknown keys: {unknown}"}), 400

    if "gw_domain" in data:
        val = data["gw_domain"]
        if not val or not re.match(r"^[a-zA-Z0-9\-]+$", str(val)):
            return jsonify({"error": -32602, "message": "gw_domain must be non-empty, alphanumeric and hyphens only"}), 400

    # gw_node_addr is deprecated: accepted for frontend compatibility, not validated, written, or applied
    env_map = {}
    if "gw_domain" in data:
        env_map["GW_DOMAIN"] = data["gw_domain"]

    ok = config_env.update_env_config(env_map)
    if not ok:
        return jsonify({"error": -32603, "message": "Failed to write .env file"}), 500

    if "GW_DOMAIN" in env_map:
        os.environ["GW_DOMAIN"] = env_map["GW_DOMAIN"]
        init_config.GW_DOMAIN = env_map["GW_DOMAIN"]
        logger.info(f"register_config GW_DOMAIN: {init_config.GW_DOMAIN}")
    return jsonify({"status": "ok"}), 200


@reg_app.route("/register/config/<key>", methods=["GET"])
def register_config_key_endpoint(key):
    allowed = {"gw_node_addr", "gw_domain"}
    if key not in allowed:
        return jsonify({"error": -32602, "message": f"Unknown key: {key}"}), 404

    config = config_env.get_env_config()
    val = config.get(key, "")
    return jsonify({key: val}), 200


# ====================== Global gateway address endpoint ======================
def _get_local_ip_addresses():
    """Return all local interface IP addresses (IPv4 + IPv6) parsed via iproute2."""
    addrs = set()
    try:
        r = subprocess.run(
            ["ip", "-o", "addr", "show"],
            capture_output=True, text=True, timeout=5,
        )
        if r.returncode != 0:
            return addrs
        for line in r.stdout.splitlines():
            parts = line.split()
            for i, token in enumerate(parts):
                if token in ("inet", "inet6") and i + 1 < len(parts):
                    cidr = parts[i + 1]
                    ip_str = cidr.split("/")[0]
                    try:
                        if token == "inet":
                            ipaddress.IPv4Address(ip_str)
                        else:
                            ipaddress.IPv6Address(ip_str)
                        addrs.add(ip_str)
                    except ipaddress.AddressValueError:
                        pass
    except Exception:
        pass
    return addrs


def _validate_gateway_host():
    """Validate that init_config.AGENTGATEWAY_HOST is set and is a local interface address.
    Returns (ok: bool, error_message: str).
    """
    gw_host = init_config.AGENTGATEWAY_HOST
    logger.info(f"Current gateway host: {gw_host}")
    if not gw_host:
        return False, "Please configure the gateway address on the configuration page first"
    raw_ip = gw_host.strip("[]")
    local_addrs = _get_local_ip_addresses()
    if local_addrs and raw_ip not in local_addrs:
        return False, "Gateway address %s is not a local interface address; pick a local interface address on the configuration page" % raw_ip
    return True, ""


@reg_app.route("/register/gateway", methods=["GET", "POST"])
def register_gateway_endpoint():
    """Global gateway address config (dedicated endpoint; manages AGENTGATEWAY_HOST only)"""
    if request.method == "GET":
        config = config_env.get_env_config()
        gw_host = config.get("agentgateway_host", "")
        # Strip IPv6 brackets in the response
        if gw_host.startswith("[") and gw_host.endswith("]"):
            gw_host = gw_host[1:-1]
        return jsonify({"agentgateway_host": gw_host}), 200

    try:
        data = request.get_json()
    except json.JSONDecodeError:
        return jsonify({"error": -32700, "message": "Invalid JSON format"}), 400

    if not isinstance(data, dict) or not data:
        return jsonify({"error": -32602, "message": "Request body must be a non-empty JSON object"}), 400

    if "agentgateway_host" not in data:
        return jsonify({"error": -32602, "message": "Missing required key: agentgateway_host"}), 400

    val = data["agentgateway_host"]
    if not val or not isinstance(val, str):
        return jsonify({"error": -32602, "message": "agentgateway_host must be a non-empty string"}), 400

    # Format validation: auto-detect IPv6/IPv4; IPv6 without [ ], added internally
    val = val.strip()

    # 1) Try IPv6 (without brackets)
    try:
        ipaddress.IPv6Address(val)
        val = "[%s]" % val  # Add brackets automatically
    except ipaddress.AddressValueError:
        # 2) Not IPv6: try IPv4
        if ":" in val or "/" in val or "[" in val or "]" in val:
            return jsonify({"error": -32602, "message": "Invalid address format: IPv4 must be a bare address without port or mask"}), 400
        try:
            ipaddress.IPv4Address(val)
        except ipaddress.AddressValueError:
            return jsonify({"error": -32602, "message": "Invalid IPv4/IPv6 address: %s" % val}), 400

    # Validate that it is a local interface address
    raw_ip = val.strip("[]")  # Strip IPv6 brackets for comparison
    local_addrs = _get_local_ip_addresses()
    if local_addrs and raw_ip not in local_addrs:
        return jsonify({
            "error": -32602,
            "message": "%s is not a local interface address; check the configuration" % raw_ip,
        }), 400

    ok = config_env.update_env_config({"AGENTGATEWAY_HOST": val})
    if not ok:
        return jsonify({"error": -32603, "message": "Failed to write .env file"}), 500

    os.environ["AGENTGATEWAY_HOST"] = val
    init_config.AGENTGATEWAY_HOST = val
    logger.info(f"register_gateway AGENTGATEWAY_HOST: {init_config.AGENTGATEWAY_HOST}")
    return jsonify({"status": "ok"}), 200


# ====================== Dashboard endpoints ======================
@reg_app.route('/firstpage/data', methods=['GET'])
def get_firstpage_data():
    """Get dashboard basic data (agent details + counters)"""
    logger.info("get firstpage data ...")
    data = firstpage.get_firstpage_data()
    return jsonify(data), 200

# ====================== Topology endpoints ======================
@reg_app.route('/topology/data', methods=['GET'])
def get_topology_data():
    """Get topology basic data"""
    logger.info("get topology basic data ...")
    data = topology.get_basic_data()
    return jsonify(data), 200

@reg_app.route('/topology/agent', methods=['GET'])
def get_topology_agent():
    """Get agent details"""
    logger.info(f"get topology agent request: {request}")
    ret, data = topology.get_agent_info(request)
    if not ret:
        return jsonify({"code": -32602, "message": data, "data": data}), 500
    return jsonify(data), 200

@reg_app.route('/topology/gateway', methods=['GET'])
def get_topology_gateway():
    """Get agentgateway details"""
    logger.info(f"get topology gateway request: {request}")
    ret, data = topology.get_gateway_info(request)
    if not ret:
        return jsonify({"code": -32602, "message": data, "data": data}), 500
    return jsonify(data), 200

@reg_app.route('/topology/tool', methods=['GET'])
def get_topology_tool():
    """Get tool details"""
    logger.info(f"get topology tool request: {request}")
    ret, data = topology.get_tool_info(request)
    if not ret:
        return jsonify({"code": 404, "message": data}), 404
    return jsonify(data), 200

@reg_app.route('/topology/tool-summary', methods=['GET'])
def get_topology_tool_summary():
    """Get tool summary: all tools and the tool count"""
    logger.info(f"get topology tool summary request: {request}")
    data = topology.get_tool_summary()
    return jsonify(data), 200


# ====================== Guard endpoints ======================
@reg_app.route("/guard/request", methods=["POST", "GET"])
def guard_request_endpoint():
    """Guard request endpoint"""

    method = request.method
    logger.info(f"guard request endpoint, HTTP Method: {method}")

    if method == 'GET':
        ok, rows = grd_endpoint_process.get_pii_rules("request")
        if ok is None:
            return jsonify({"code": -32603, "message": "Query failed"}), 500
        return Response(json.dumps({"code": 0, "message": "OK", "data": rows}, ensure_ascii=False),
                        mimetype='application/json'), 200

    logger.info("guard request endpoint start processing requests ...")
    try:
        request_data = request.get_json()
        logger.info(f"request_data: {sanitize_payload(request_data)}")
    except json.JSONDecodeError:
        return {"error": -32700, "message": "Parsing error, Invalid JSON format"}

    # Process request
    result, msg, status_code = grd_endpoint_process.process_pii_rules(request_data, "request")
    return Response(json.dumps({"code": 0 if result else -1, "message": msg}, ensure_ascii=False),
                    mimetype='application/json'), status_code if not result else 200

@reg_app.route("/guard/response", methods=["POST", "GET"])
def guard_response_endpoint():
    """Guard response endpoint"""

    method = request.method
    logger.info(f"guard response endpoint, HTTP Method: {method}")

    if method == 'GET':
        ok, rows = grd_endpoint_process.get_pii_rules("response")
        if ok is None:
            return jsonify({"code": -32603, "message": "Query failed"}), 500
        return Response(json.dumps({"code": 0, "message": "OK", "data": rows}, ensure_ascii=False),
                        mimetype='application/json'), 200

    logger.info("guard response endpoint start processing requests ...")
    try:
        request_data = request.get_json()
        logger.info(f"request_data: {sanitize_payload(request_data)}")
    except json.JSONDecodeError:
        return {"error": -32700, "message": "Parsing error, Invalid JSON format"}

    # Process request
    result, msg, status_code = grd_endpoint_process.process_pii_rules(request_data, "response")
    return Response(json.dumps({"code": 0 if result else -1, "message": msg}, ensure_ascii=False),
                    mimetype='application/json'), status_code if not result else 200

@reg_app.route("/guard/llm/models", methods=["GET"])
def guard_llm_models_get_endpoint():
    """Extract LLM models from config.yaml, sync to guard_model, then return them"""
    logger.info("guard llm models endpoint, syncing from config.yaml ...")

    ok, result = grd_endpoint_process.sync_llm_models()
    if not ok:
        return Response(json.dumps({"code": -32603, "message": result, "data": []}, ensure_ascii=False),
                        mimetype='application/json'), 500

    return Response(json.dumps({"code": 0, "message": "OK", "data": result}, ensure_ascii=False),
                    mimetype='application/json'), 200


@reg_app.route("/guard/llm/model_use", methods=["GET"])
def guard_llm_model_use_endpoint():
    """Check whether the given model is currently used by LLM Guard.
    GET /guard/llm/model_use?model_name=deepseek-v4-flash
    Returns: {"code": 0, "message": "OK", "data": true/false}
    """
    model_name = request.args.get("model_name", "").strip()
    logger.info(f"guard llm model_use endpoint, model_name={model_name}")

    result, msg, status_code = grd_endpoint_process.process_llm_model_use(model_name)
    return Response(json.dumps({"code": 0 if result else -1, "message": msg if not result else "OK",
                                "data": msg if result else None}, ensure_ascii=False),
                    mimetype='application/json'), status_code if not result else 200

@reg_app.route("/guard/llm", methods=["GET", "POST"])
def guard_llm_endpoint():
    """LLM Guard config management: GET to read, POST to update"""
    if request.method == "GET":
        ok, config = grd_endpoint_process.get_llm_guard_config()
        if not ok:
            return Response(json.dumps({"code": -32603, "message": "Query failed", "data": None}, ensure_ascii=False),
                            mimetype='application/json'), 500
        return Response(json.dumps({"code": 0, "message": "OK", "data": config}, ensure_ascii=False),
                        mimetype='application/json'), 200

    # POST
    try:
        request_data = request.get_json()
        request_fields = list(request_data.keys()) if isinstance(request_data, dict) else type(request_data).__name__
        logger.info(f"guard llm config request fields: {request_fields}")
    except json.JSONDecodeError:
        return Response(json.dumps({"code": -32700, "message": "Invalid JSON format"}, ensure_ascii=False),
                        mimetype='application/json'), 400

    result, msg, status_code = grd_endpoint_process.process_llm_guard(request_data)
    return Response(json.dumps({"code": 0 if result else -1, "message": msg}, ensure_ascii=False),
                    mimetype='application/json'), status_code if not result else 200


