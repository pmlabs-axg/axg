import logging
import requests
import threading
import json

from pathlib import Path

logger = logging.getLogger(__name__)

file_name = Path(__file__).resolve().stem

from . import agw_reg_config_info as config_info
from . import agw_reg_port_manager as port_manager
from . import agw_reg_agent_resource as agent_resource
from . import agw_reg_anp_resource as anp_resource
from . import agw_reg_mcp_resource as mcp_resource
from . import agw_reg_mcp_tool_resource as mcp_tool_resource
from . import agw_reg_config_yaml as config_yaml
from . import probe_mcp_tool
from auth import agw_auth_security as auth_security

AGW_AGENT_CARD = "agent_gateway"

import init.agw_init_config as init_config
from init.agw_init_config_log import mask_secret

_REG_LOCK = threading.RLock()

def a2a_get_agent_card(agentUrl):
    """
    Fetch the agent_card for the given agentUrl.

    """

    agent_card_url = agentUrl + "/.well-known/agent-card.json"
    logger.info(f"agent_card_url: {agent_card_url}")

    try:
        # 1. Send GET (10s timeout)
        response = requests.get(agent_card_url, timeout=20)

        # 2. Check response status code
        if not response.ok:
            logger.info(f"ERR: Get agent_card fail")
            return False, None

        # 3. Parse JSON response body
        agent_card = response.json()

        # 4. Log result
        logger.info("===== requests call result: =====")
        logger.info(f"Response status code: {response.status_code}")
        logger.info(f"Content-Type: {response.headers.get('Content-Type')}")

    except requests.exceptions.HTTPError as e:
        logger.info(f"HTTP ERR: {e.response.status_code} - {e.response.text}")
        return False, None
    except requests.exceptions.ConnectionError:
        logger.info("ConnectionError: Please check if the server has been started or if the address/port is correct")
        return False, None
    except requests.exceptions.Timeout:
        logger.info("Request Timeout: Server response exceeds 20 seconds")
        return False, None
    except json.JSONDecodeError:
        logger.info("The response is not in a valid JSON format")
        return False, None
    except Exception as e:
        logger.info(f"Unknown error: {str(e)}")
        return False, None

    return True, agent_card



def a2a_agent_register(json_str):
    with _REG_LOCK:
        """
        Register an agent from jsonrpc_data.
        :return: extracted field values or defaults
        """

        json_data = json.loads(json_str)

        # Read JSON info
        logger.info(f"\n ## Get json info")
        agentName = json_data.get("agentName")
        agentUrl = json_data.get("agentUrl")
        gwToken = json_data.get("authKey", {}).get("gwToken")
        gwClientId = json_data.get("authKey", {}).get("gwClientId")
        gwClientSecret = json_data.get("authKey", {}).get("gwClientSecret")
        logger.info(f"agentName: {agentName}")
        logger.info(f"agentUrl: {agentUrl}")
        logger.info(f"gwToken: {mask_secret(gwToken)}")
        logger.info(f"gwClientId: {gwClientId}")
        logger.info(f"gwClientSecret: {gwClientSecret}")

        if agentName and agentUrl:
            logger.info(f"params check pass")
        else:
            logger.info(f"ERR: Missing required fields")
            return False, "Missing required fields"

        instanceId = json_data.get("instanceId")
        logger.info(f"instanceId: {instanceId}")
        if not instanceId:
            logger.info(f"ERR: Missing instanceId")
            return False, "Missing instanceId"
        logger.info(f"a2a_agent_register init_config.GW_DOMAIN:{init_config.GW_DOMAIN}")
        agentInstanceName = f"{init_config.GW_DOMAIN}.a2a.{agentName}.instance-{instanceId}"
        logger.info(f"agentInstanceName: {agentInstanceName}")


        # 1. Check whether the agent is already registered
        findRet,findItem = agent_resource.find_agent_resource_item_by_url(agentUrl)
        if findRet:
            logger.info(f"ERR: The agent-Url has been registered!")
            return False, "The agent-Url has been registered!"

        findRet,findItem = agent_resource.find_agent_resource_item_by_name(agentInstanceName)
        if findRet:
            logger.info(f"ERR: The agent-Name has been registered!")
            return False, "The agent-Name has been registered!"

        # 2. Fetch agent_card
        findRet, agentCard = a2a_get_agent_card(agentUrl)
        if not findRet:
            return False, "Get agent_card fail"
        agentSkills = agentCard["skills"]
        logger.info(f"agentCard: {agentCard}")
        logger.info(f"agentSkills: {agentSkills}")


        # 3. Allocate an AgentGateway port
        logger.info(f"\n ## Alloc AgentGateway listening port")
        agent_port = port_manager.allocate_port()
        logger.info(f"agent_port: {agent_port}")
        if not agent_port:
            logger.info(f"ERR: alloc port invalid")
            return False, None


        # 4. Request auth_key
        logger.info(f"\n ## Apply for auth_key")
        type = 0b11
        try:
            auth_key = auth_security.register_security_table(agentUrl, agentInstanceName, type)
            if not auth_key['result']:
                logger.info(f"ERR: register_security_table fail")
                raise Exception("register_security_table fail")
            else:
                logger.info(f"register_security_table OK")
        except Exception as e:
            port_manager.release_port(agent_port)
            logger.info(f"ERR: register_security_table fail: {e}")
            return False, None

        apikey_token = auth_key['apikey_token']
        client_id = auth_key['client_id']
        client_secret = auth_key['client_secret']

        resp = {'apikey_token':apikey_token, 'client_id':client_id, 'client_secret':client_secret}
        resp['agent_card'] = agentCard

        # 5. Insert into agent_resource
        logger.info(f"\n ## Write agent_resource table")
        resource_item = (['url', agentUrl],
                         ['name', agentInstanceName],
                         ['auth_type', type],
                         ['apikey_token', apikey_token],
                         ['client_id', client_id],
                         ['client_secret', client_secret],
                         ['port', agent_port],
                         ['gw_apikey_token', gwToken],
                         ['gw_client_id', gwClientId],
                         ['gw_client_secret', gwClientSecret],
                         ['instance_id',instanceId]
                        )
        try:
            insertRet = agent_resource.insert_agent_resource_item(resource_item)
            if not insertRet:
                raise Exception("agent_resource.insert_agent_resource_item returned False")   
        except Exception as e:
            auth_security.unregister_security_table(resp)
            port_manager.release_port(agent_port)
            logger.info(f"ERR: agent_resource.insert_agent_resource_item fail: {e}")
            return False,None  

        # 7. Update config.yaml
        logger.info(f"\n ## Update config.yaml")
        yaml_item = {
            "name": agentInstanceName,
            "port": str(agent_port),
            "host": agentUrl.split("://")[1].split("/")[0],
            "apikey": gwToken,
            "apikey_token": apikey_token
        }

        try:
            insertRet = config_yaml.insert_a2a_item(yaml_item)
            logger.info(f"config_yaml insert_a2a_item ret: {insertRet}")
            if not insertRet:
                raise Exception("config_yaml.insert_a2a_item returned False")
        except Exception as e:
            agent_resource.delete_agent_resource_item(agentUrl)
            auth_security.unregister_security_table(resp)
            port_manager.release_port(agent_port)
            logger.info(f"ERR: config_yaml.insert_a2a_item fail: {e}")
            return False, None

        # 8. Update config_info
        # Store the agent_card in config_info
        logger.info(f"\n ## Add new agent_card to config_info table")
        agentCardStr = json.dumps(agentCard, ensure_ascii=False)

        findRet,findItem = config_info.find_config_info_item(agentInstanceName)
        if findRet:
            logger.info(f"ERR: Find old agent card")
            return False, None

        try:
            insertRet = config_info.insert_config_info_item(agentInstanceName, agentCardStr)
            if not insertRet:
                raise Exception("config_info.insert_config_info_item returned False")
        except Exception as e:
            config_yaml.delete_a2a_item(agent_port)
            agent_resource.delete_agent_resource_item(agentUrl)
            auth_security.unregister_security_table(resp)
            port_manager.release_port(agent_port)
            logger.info(f"ERR: config_info.insert_config_info_item fail: {e}")
            return False, None

        return True, resp



def a2a_agent_unregister(json_str, auth_header):
    with _REG_LOCK:
        """
        Unregister an agent from jsonrpc_data.
        Use agentResourceName directly (e.g. guangzhou-dc1.a2a.agentname.instance-1);
        no need to reassemble agentName + agentUrl + instanceId externally.
        :return: extracted field values or defaults
        """

    json_data = json.loads(json_str)

    # Read JSON info
    logger.info(f"\n ## Get json info")
    agentInstanceName = json_data.get("agentResourceName")
    if not agentInstanceName:
        logger.info(f"ERR: Missing agentResourceName")
        return False, "Missing agentResourceName"
    logger.info(f"{file_name} agentInstanceName: {agentInstanceName}")


    # 1. Look up the AgentGateway apikey_token and port
    logger.info(f"\n ## Find AgentGateway item in agent_resource table")
    findRet, findItem = agent_resource.find_agent_resource_item_by_name(agentInstanceName)
    if not findRet:
        logger.info(f"ERR: agentInstanceName:{agentInstanceName} doesn't find in agent_resource table")
        return False, "Can't find the agent"

    agentUrl = dict(findItem)['url']
    agentPort = dict(findItem)['port']
    apikey_token = dict(findItem)['apikey_token']
    client_id = dict(findItem)['client_id']
    client_secret = dict(findItem)['client_secret']
    logger.info(f"agentUrl: {agentUrl}")
    logger.info(f"agentPort: {agentPort}")
    logger.info(f"apikey_token: {mask_secret(apikey_token)}")

    logger.info(f"\n ## Check apikey")
    logger.info(f"auth_header: {mask_secret(auth_header)}")
    if auth_header != apikey_token:
        logger.info(f"ERR: auth_header check failed")
        return False, "auth_header check failed"


    # 2. Delete the agent from config_info
    # Extract agentName from agentInstanceName (format: {domain}.a2a.{agentName}.instance-{id})
    deleteRet = config_info.delete_config_info_item(agentInstanceName)


    # 4. Update config.yaml
    logger.info(f"\n ## Update config.yaml")
    deleteRet = config_yaml.delete_a2a_item(int(agentPort))
    logger.info(f"deleteRet: {deleteRet}")


    # 5. Revoke auth_key
    logger.info(f"\n ## Delete auth_key")
    type = 0b11
    auth_key = {'apikey_token':apikey_token, 'client_id':client_id, 'client_secret':client_secret}
    authRet = auth_security.unregister_security_table(auth_key)
    logger.info(f"authRet: {authRet}")


    # 7. Delete the agent_resource row
    logger.info(f"\n ## Delete agent_resource item")
    deleteRet = agent_resource.delete_agent_resource_item(agentUrl)


    # 8. Release the port in port_manager
    logger.info(f"\n ## Release port_manager listening port")
    releaseRet = port_manager.release_port(int(agentPort))

    return True, None




def a2a_agent_update(json_str):
    """
    Register an agent from jsonrpc_data.
    :return: extracted field values or defaults
    """

    json_data = json.loads(json_str)

    # Read JSON info
    logger.info(f"\n ## Get json info")
    agentName = json_data.get("agentName")
    agentUrl = json_data.get("agentUrl")
    gwToken = json_data.get("authKey", {}).get("gwToken")
    gwClientId = json_data.get("authKey", {}).get("gwClientId")
    gwClientSecret = json_data.get("authKey", {}).get("gwClientSecret")
    logger.info(f"agentName: {agentName}")
    logger.info(f"agentUrl: {agentUrl}")
    logger.info(f"gwToken: {mask_secret(gwToken)}")
    logger.info(f"gwClientId: {gwClientId}")
    logger.info(f"gwClientSecret: {gwClientSecret}")

    if agentName and agentUrl:
        logger.info(f"params check pass")
    else:
        logger.info(f"ERR: Missing required fields")
        return False, "Missing required fields"

    instanceId = json_data.get("instanceId")
    logger.info(f"instanceId: {instanceId}")

    agentInstanceName = f"{init_config.GW_DOMAIN}.a2a.{agentName}.instance-{instanceId}"
    logger.info(f"agentInstanceName: {agentInstanceName}")


    # 1. Check whether the agent is already registered
    findRet,findItem = agent_resource.find_agent_resource_item_by_url(agentUrl)
    if not findRet:
        logger.info(f"ERR: The agent has not been registered!")
        return False, "The agent has not been registered!"


    # 2. Fetch agent_card
    findRet, agentCard = a2a_get_agent_card(agentUrl)
    if not findRet:
        return False, "Get agent_card fail"
    agentSkills = agentCard["skills"]
    logger.info(f"agentCard: {agentCard}")
    logger.info(f"agentSkills: {agentSkills}")


    # 3. Get AgentGateway info
    logger.info(f"\n ## Get AgentGateway listening port")
    agent_port = findItem['port']
    apikey_token = findItem['apikey_token']
    client_id = findItem['client_id']
    client_secret = findItem['client_secret']

    resp = {'apikey_token':apikey_token, 'client_id':client_id, 'client_secret':client_secret}
    logger.info(f"agent_port: {agent_port}")


    # 4. Update agent_resource
    logger.info(f"\n ## Update agent_resource table")
    type = 0b11
    resource_item = (['url', agentUrl],
                     ['name', agentInstanceName],
                     ['auth_type', type],
                     ['apikey_token', apikey_token],
                     ['client_id', client_id],
                     ['client_secret', client_secret],
                     ['port', agent_port],
                     ['gw_apikey_token', gwToken],
                     ['gw_client_id', gwClientId],
                     ['gw_client_secret', gwClientSecret]
                    )

    updateRet = agent_resource.update_agent_resource_item(resource_item)
    if not updateRet:
        logger.info(f"ERR: Update agent_resource fail!")
        return False, None


    # 6. Update config.yaml
    logger.info(f"\n ## Update config.yaml")
    yaml_item = {
        "port": str(agent_port),
        "host": agentUrl.split("://")[1].split("/")[0],
        "apikey": gwToken
    }

    updateRet = config_yaml.update_a2a_item(yaml_item)
    if not updateRet:
        logger.info(f"ERR: Update config.yaml fail!")
        return False, None


    # 7. Update config_info
    # Update the agent_card in config_info
    logger.info(f"\n ## Update agent_card to config_info table")
    agentCardStr = json.dumps(agentCard, ensure_ascii=False)

    findRet,findItem = config_info.find_config_info_item(agentName)
    if not findRet:
        logger.info(f"ERR: Can't find the old agent card")
        return False, None

    UpdateRet = config_info.update_config_info_item(agentName, agentCardStr)
    if not UpdateRet:
        logger.info(f"ERR: Update config_info agent fail!")
        return False, None

    return True, resp


def a2a_get_all():
    """
    :return: extracted field values or defaults
    """

    # Look up the agent
    logger.info("\n ## Look up agent")
    findRet, findItems = agent_resource.find_all_agent_resource_item()
    logger.info(f"findRet: {findRet} \n")
    logger.info(f"findItem: {findItems} \n")

    if not findRet:
        logger.info(f"ERR: Find error!")
        return False, "Can't find the mcp"

    item = findItems
    logger.info(f"item: {item} \n")

    return True, item

#========================================================================================================
# MCP registration and related operations
#========================================================================================================
import uuid
from typing import Tuple, Any, Optional
def parse_sse_response(response_text):
    """Parse an SSE response"""
    lines = response_text.strip().split('\n')
    for line in lines:
        if line.startswith('data: '):
            data_str = line[6:]  # Strip 'data: ' prefix
            try:
                return json.loads(data_str)
            except json.JSONDecodeError:
                continue
    return None

def get_mcp_description(url: str, token: Optional[str] = None) -> Tuple[bool, Any, str]:
    """
    Fetch the tool description of an MCP service.

    :param url:   MCP service address (Streamable HTTP endpoint)
    :param token: credential for the MCP service. Accepts a full header value (e.g. "Bearer eyJ...")
                                 or a raw token (auto-prefixed with "Bearer "); None/empty means anonymous.
    Returns (success, result_or_error, short_str)
        success: bool
            On success, result_or_error is a string (full description), format: "name: description, name: description, ..."
                                short_str is the shortened form (each tool keeps only "name: first sentence")
            On failure, result_or_error is the error text and short_str is ""
    """
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream"
    }

    # ---- Auth header: only add when token exists; otherwise identical to before ----
    # Raw token gets "Bearer " prefix; an existing prefix (e.g. "Bearer xxx") is used as-is
    _token = (token or "").strip()
    if _token:
        headers["Authorization"] = _token if " " in _token else f"Bearer {_token}"

    try:
        # ---------- 1. Initialize ----------
        init_payload = {
            "jsonrpc": "2.0",
            "method": "initialize",
            "params": {
                "protocolVersion": "2024-11-05",
                "capabilities": {},
                "clientInfo": {"name": "my-client", "version": "1.0.0"}
            },
            "id": str(uuid.uuid4())
        }
        resp = requests.post(url, json=init_payload, headers=headers, timeout=10)

        session_id = resp.headers.get("mcp-session-id")
        if not session_id:
            return False, "Failed to obtain session ID (mcp-session-id response header missing)", ""

        headers["mcp-session-id"] = session_id

        # ---------- 2. Initialized notification ----------
        notified_payload = {
            "jsonrpc": "2.0",
            "method": "notifications/initialized"
        }
        resp2 = requests.post(url, json=notified_payload, headers=headers, timeout=10)

        # ---------- 3. tools/list ----------
        list_payload = {
            "jsonrpc": "2.0",
            "method": "tools/list",
            "params": {},
            "id": str(uuid.uuid4())
        }
        resp3 = requests.post(url, json=list_payload, headers=headers, timeout=10)
        resp3.encoding = 'utf-8'

        if resp3.status_code != 200:
            return False, f"tools/list request failed, status {resp3.status_code}, response: {resp3.text[:500]}", ""

        tools_result = parse_sse_response(resp3.text)

        if not tools_result:
            return False, "Failed to parse tools/list response: empty result", ""

        # Check for the expected tools field
        if 'result' in tools_result and 'tools' in tools_result['result']:
            tools = tools_result['result']['tools']

            # Join into the required string format (full description for vector store semantic search)
            tool_str = " ".join(
                f"{tool.get('name', 'unknown')}: {tool.get('description', '')}"
                for tool in tools
            )
            # Short description: keep as-is when the full description is <= 490 bytes;
            # otherwise each tool keeps only "name: first sentence", separated by semicolons
            if len(tool_str.encode("utf-8")) <= 490:
                tool_str_short = tool_str
            else:
                tool_str_short = " ".join(
                    f"{tool.get('name', 'unknown')}: "
                    f"{(tool.get('description', '') or '').strip().split(chr(10))[0]}"
                    for tool in tools
                )
            return True, tool_str, tool_str_short
        else:
            # No tools field in response: treat as failure
            err_detail = json.dumps(tools_result, ensure_ascii=False, indent=2)[:300]
            return False, f"tools field not found in response, raw response: {err_detail}", ""

    except requests.exceptions.Timeout:
        return False, f"Request timed out (url={url})", ""
    except requests.exceptions.ConnectionError as e:
        return False, f"Connection failed ({e})", ""
    except Exception as e:
        return False, f"Unknown error: {e}", ""


def _compact_skills_descr(descr: str, limit: int = 490) -> str:
    """Shorten the skills description: descr is already "name: first sentence" (from get_mcp_description);
    if its UTF-8 byte length exceeds limit, truncate hard (without splitting a multi-byte character).
    """
    if not descr:
        return descr

    raw = descr.encode("utf-8")
    if len(raw) <= limit:
        return descr
    return raw[:limit].decode("utf-8", errors="ignore")


def mcp_agent_register_split_mode(json_str):
    with _REG_LOCK:
        """
        Register an MCP from json_str.
        :return: extracted field values or defaults
        """

        logger.info(f"{file_name} json_str: {json_str}")
        json_data = json.loads(json_str)

        # Read JSON info
        logger.info(f"\n ## Get json info")
        mcpName = json_data.get("agentName")
        mcpUrl = json_data.get("agentUrl")
        gwToken = json_data.get("authKey", {}).get("gwToken")
        logger.info(f"mcpName: {mcpName}")
        logger.info(f"mcpUrl: {mcpUrl}")
        logger.info(f"gwToken: {mask_secret(gwToken)}")

        if mcpName and mcpUrl:
            logger.info(f"params check pass")
        else:
            logger.info(f"ERR: Missing required fields")
            return False, "Missing required fields"

        instanceId = json_data.get("instanceId")
        logger.info(f"instanceId: {instanceId}")
        if not instanceId:
            logger.info(f"ERR: Missing instanceId")
            return False, "Missing instanceId"
        logger.info(f'mcp_agent_register_split_mode init_config.GW_DOMAIN {init_config.GW_DOMAIN}')
        agentInstanceName = f"{init_config.GW_DOMAIN}.mcp.{mcpName}.instance-{instanceId}"
        logger.info(f"agentInstanceName: {agentInstanceName}")


        # 1. Check whether the MCP is already registered
        findRet,findItem = mcp_resource.find_mcp_resource_item_by_name(agentInstanceName)
        if findRet:
            logger.info(f"ERR: The mcp-Name has been registered!")
            return False, "The mcp-Name has been registered!"

        findRet,findItem = mcp_resource.find_mcp_resource_item_by_url(mcpUrl)
        if findRet:
            logger.info(f"ERR: The mcp-Url has been registered!")
            return False, "The mcp-Url has been registered!"

        ret, mcp_descr, mcp_descr_short = get_mcp_description(mcpUrl, gwToken)
        if ret != True:
            logger.info(f"Warning: Theget_mcp_description ret:{ret}, mcp_descr:{mcp_descr}!")
            mcp_descr = mcpName
            mcp_descr_short = mcpName
    
        logger.info(f"mcpUrl:{mcpUrl}, descr:{mcp_descr}, len:{len(mcp_descr)}")
        logger.info(f"descr:{mcp_descr_short}, len:{len(mcp_descr_short)}")

        skills = _compact_skills_descr(mcp_descr_short, limit=490)
        logger.info(f">>>>>>>>>>>skills:{skills}, len:{len(skills)}<<<<<<<<<<")

        # 2. Allocate an AgentGateway port
        logger.info(f"\n ## Alloc AgentGateway listening port")
        agent_port = port_manager.allocate_port()
        logger.info(f"agent_port: {agent_port}")
        if not agent_port:
            logger.info(f"ERR: alloc port invalid")
            return False, None

        # 3. Request auth_key
        logger.info(f"\n ## Apply for auth_key")
        type = 0b11
        try:
            auth_key = auth_security.register_security_table(mcpUrl, agentInstanceName, type)
            if not auth_key['result']:
                logger.info(f"ERR: register_security_table fail")
                raise Exception("register_security_table fail")
            else:
                logger.info(f"register_security_table OK")
        except Exception as e:
            port_manager.release_port(agent_port)
            logger.info(f"ERR: register_security_table fail: {e}")
            return False, None

        apikey_token = auth_key['apikey_token']
        client_id = auth_key['client_id']
        client_secret = auth_key['client_secret']

        resp = {'apikey_token':apikey_token, 'client_id':client_id, 'client_secret':client_secret}

        # 4. Insert into mcp_resource
        logger.info(f"\n ## Write mcp_resource table")
        resource_item = (['name', agentInstanceName],
                         ['url', mcpUrl],
                         ['apikey_token', apikey_token],
                         ['gw_apikey_token', gwToken],
                         ['instance_id', instanceId],
                         ['port', agent_port],
                        )
        logger.info(f"resource_item: {resource_item}")
        try:
            insertRet = mcp_resource.insert_mcp_resource_item(resource_item)
            if not insertRet:
                raise Exception("mcp_resource.insert_mcp_resource_item returned False")
        except Exception as e:    
            auth_security.unregister_security_table(resp)    
            logger.info(f"mcp_resource.insert_mcp_resource_item fail: {e}")
            return False, None
    

        # 5. Update config.yaml for multi-instance load sharing
        logger.info(f"\n ## Update config.yaml")
        yaml_item = {
            "name": agentInstanceName,
            "port": str(agent_port),
            "host": mcpUrl,
            "apikey": gwToken,
            "apikey_for_agent": apikey_token
        }
        is_from_mcp = True

        try:
            insertRet = config_yaml.insert_mcp_split_item(yaml_item)
            logger.info(f"config_yaml insert_a2a_item ret: {insertRet}")
            if not insertRet:
                raise Exception("config_yaml.insert_a2a_item returned False")
        except Exception as e:
            mcp_resource.delete_mcp_resource_item(agentInstanceName)
            auth_security.unregister_security_table(resp)
            port_manager.release_port(agent_port)
            logger.info(f"ERR: config_yaml.insert_a2a_item fail: {e}")
            return False, None

        return True, resp

def mcp_agent_unregister_split_mode(json_str, auth_header):
    with _REG_LOCK:
        """
        Unregister an MCP agent from jsonrpc_data.
        Use mcpResourceName directly (e.g. guangzhou-dc1.mcp.economic.instance-1);
        no need to reassemble agentName + agentUrl + instanceId externally.
        :return: extracted field values or defaults
        """

    json_data = json.loads(json_str)

    # Read JSON info
    logger.info(f"\n ## Get json info")
    agentInstanceName = json_data.get("mcpResourceName")
    if not agentInstanceName:
        logger.info(f"ERR: Missing mcpResourceName")
        return False, "Missing mcpResourceName"
    logger.info(f"{file_name} agentInstanceName: {agentInstanceName}")


    # 1. Look up apikey_token and name in mcp_resource
    logger.info(f"\n ## Find AgentGateway item in mcp_resource table")
    findRet, findItem = mcp_resource.find_mcp_resource_item_by_name(agentInstanceName)
    if not findRet:
        logger.info(f"ERR: agentInstanceName:{agentInstanceName} doesn't find in mcp_resource table")
        return False, "Can't find the mcp"

    mcpUrl = dict(findItem)['url']
    apikey_token = dict(findItem)['apikey_token']
    agent_port = dict(findItem)['port']

    logger.info(f"mcpUrl: {mcpUrl}")
    logger.info(f"apikey_token: {mask_secret(apikey_token)}")

    logger.info(f"\n ## Check apikey")
    logger.info(f"auth_header: {mask_secret(auth_header)}")
    if auth_header != apikey_token:
        logger.info(f"ERR: auth_header check failed")
        return False, "auth_header check failed"


    # 2. Update config.yaml
    logger.info(f"\n ## Update config.yaml")
    deleteRet = config_yaml.delete_mcp_split_item(agent_port)
    logger.info(f"config_yaml deleteRet: {deleteRet}")

    # 4. Revoke auth_key
    logger.info(f"\n ## Delete auth_key")
    type = 0b11
    auth_key = {'apikey_token':apikey_token, 'client_id':'', 'client_secret':''}
    authRet = auth_security.unregister_security_table(auth_key)
    logger.info(f"auth_security unreg authRet: {authRet}")


    # 5. Delete the mcp_resource row
    logger.info(f"\n ## Delete mcp_resource item")
    deleteRet = mcp_resource.delete_mcp_resource_item(agentInstanceName)
    logger.info(f"mcp_resource deleteRet: {deleteRet}")

    deleteRet = port_manager.release_port(agent_port)
    logger.info(f"release_port deleteRet: {deleteRet}")

    return True, None


def mcp_update(json_str):
    """
    Register an MCP agent from jsonrpc_data.
    :return: extracted field values or defaults
    """

    json_data = json.loads(json_str)


    # Read JSON info
    logger.info(f"\n ## Get json info")
    mcpName = json_data.get("agentName")
    mcpUrl = json_data.get("agentUrl")
    gwToken = json_data.get("authKey", {}).get("gwToken")
    logger.info(f"mcpName: {mcpName}")
    logger.info(f"mcpUrl: {mcpUrl}")
    logger.info(f"gwToken: {mask_secret(gwToken)}")

    if mcpName and mcpUrl:
        logger.info(f"params check pass")
    else:
        logger.info(f"ERR: Missing required fields")
        return False, "Missing required fields"


    # 1. Check whether the MCP is already registered
    findRet,findItem = mcp_resource.find_mcp_resource_item_by_name(mcpName)
    if not findRet:
        logger.info(f"ERR: The mcp has not been registered!")
        return False, "The mcp has not been registered!"


    # 2. Fetch mcp_resource info
    logger.info(f"\n ## Get mcp_resource")
    apikey_token = findItem['apikey_token']
    logger.info(f"apikey_token: {mask_secret(apikey_token)}")


    # 3. Update mcp_resource
    logger.info(f"\n ## Update mcp_resource table")
    resource_item = (['name', mcpName],
                     ['url', mcpUrl],
                     ['apikey_token', apikey_token],
                     ['gw_apikey_token', gwToken],
                    )
    updateRet = mcp_resource.update_mcp_resource_item(resource_item)
    if not updateRet:
        logger.info(f"ERR: Update mcp_resource fail!")
        return False, None


    # 4. Update config.yaml
    logger.info(f"\n ## Update config.yaml")
    yaml_item = {
        "name": mcpName,
        "host": mcpUrl,
        "apikey": gwToken
    }

    updateRet = config_yaml.update_mcp_item(yaml_item)
    if not updateRet:
        logger.info(f"ERR: Update config.yaml fail!")
        return False, None

    return True, {'apikey_token':apikey_token}

def mcp_get_all():
    """
    :return: extracted field values or defaults
    """

    # Look up the agent
    logger.info("\n ## Look up agent")
    findRet, findItems = mcp_resource.find_all_mcp_resource_items()
    logger.info(f"findRet: {findRet} \n")
    logger.info(f"findItem: {findItems} \n")
    
    if not findRet:
        logger.info(f"ERR: Find error!")
        return False, "Can't find the mcp"

    item = findItems
    logger.info(f"item: {item} \n")

    return True, item

def anp_get_ad_info(agentUrl):
    """
    Fetch the agent_card for the given agentUrl.

    """

    ad_info_url = agentUrl + "/.well-known/ad.json"
    logger.info(f"ad_info_url: {ad_info_url}")

    try:
        # 1. Send GET (10s timeout)
        response = requests.get(ad_info_url, timeout=20)

        # 2. Check response status code
        if not response.ok:
            logger.info(f"ERR: Get ad.json fail")
            return False, None

        # 3. Parse JSON response body
        ad_info = response.json()

        # 4. Log result
        logger.info("===== requests call result: =====")
        logger.info(f"Response status code: {response.status_code}")

    except requests.exceptions.HTTPError as e:
        logger.info(f"HTTP ERR: {e.response.status_code} - {e.response.text}")
        return False, None
    except requests.exceptions.ConnectionError:
        logger.info("ConnectionError: Please check if the server has been started or if the address/port is correct")
        return False, None
    except requests.exceptions.Timeout:
        logger.info("Request Timeout: Server response exceeds 20 seconds")
        return False, None
    except json.JSONDecodeError:
        logger.info("The response is not in a valid JSON format")
        return False, None
    except Exception as e:
        logger.info(f"Unknown error: {str(e)}")
        return False, None

    return True, ad_info

def anp_agent_register(json_str):
    with _REG_LOCK:
        """
        Register an ANP agent from jsonrpc_data.
        :return: extracted field values or defaults
        """

        json_data = json.loads(json_str)

        # Read JSON info
        logger.info(f"\n ## Get json info")
        agentName = json_data.get("agentName")
        agentUrl = json_data.get("agentUrl")
        logger.info(f"agentName: {agentName}")
        logger.info(f"agentUrl: {agentUrl}")

        if agentName and agentUrl:
            logger.info(f"params check pass")
        else:
            logger.info(f"ERR: Missing required fields")
            return False, "Missing required fields"

        instanceId = json_data.get("instanceId")
        logger.info(f"instanceId: {instanceId}")
        if not instanceId:
            logger.info(f"ERR: Missing instanceId")
            return False, "Missing instanceId"
        logger.info(f"anp_agent_register init_config.GW_DOMAIN:{init_config.GW_DOMAIN}")
        agentInstanceName = f"{init_config.GW_DOMAIN}.anp.{agentName}.instance-{instanceId}"
        logger.info(f"agentInstanceName: {agentInstanceName}")

        # 1. Check whether the agent is already registered
        findRet,findItem = anp_resource.find_anp_resource_item_by_url(agentUrl)
        if findRet:
            logger.info(f"ERR: The agent-Url has been registered!")
            return False, "The agent-Url has been registered!"

        findRet,findItem = anp_resource.find_anp_resource_item_by_name(agentInstanceName)
        if findRet:
            logger.info(f"ERR: The agent-Name has been registered!")
            return False, "The agent-Name has been registered!"

        # 2. Fetch ad.json
        findRet, adInfo = anp_get_ad_info(agentUrl)
        if not findRet:
            return False, "Get ad.json fail"
        adInterfaces = adInfo.get("interfaces", [])
        did = adInfo.get("did", "")
        if not adInterfaces:
            logger.info(f"ERR: interfaces is missing or empty")
            return False, "interfaces is missing or empty"
        if not did:
            logger.info(f"ERR: DID is missing or empty")
            return False, "DID is missing or empty"

        logger.info(f"adInfo: {adInfo}")
        logger.info(f"adInterfaces: {adInterfaces}")

        # 3. Allocate an AgentGateway port
        logger.info(f"\n ## Alloc AgentGateway listening port")
        agent_port = port_manager.allocate_port()
        logger.info(f"agent_port: {agent_port}")
        if not agent_port:
            logger.info(f"ERR: alloc port invalid")
            return False, None

        # 4. Request auth_key
        logger.info(f"\n ## Apply for auth_key")
        type = 0b11
        try:
            auth_key = auth_security.register_security_table(agentUrl, agentInstanceName, type)
            if not auth_key.get('result', False):
                logger.info(f"ERR: register_security_table fail")
                raise Exception("register_security_table fail")
            else:
                logger.info(f"register_security_table OK")
        except Exception as e:
            port_manager.release_port(agent_port)
            logger.info(f"ERR: register_security_table fail: {e}")
            return False, None

        apikey_token = auth_key.get('apikey_token', '')
        client_id = auth_key.get('client_id', '')
        client_secret = auth_key.get('client_secret', '')
        if not apikey_token:
            port_manager.release_port(agent_port)
            logger.info(f"apikey_token is empty")
            return False, None
        resp = {'apikey_token':apikey_token, 'client_id':client_id, 'client_secret':client_secret}

        # 5. Insert into anp_resource
        logger.info(f"\n ## Write anp_resource table")
        resource_item = (['url', agentUrl],
                         ['name', agentInstanceName],
                         ['auth_type', type],
                         ['apikey_token', apikey_token],
                         ['client_id', client_id],
                         ['client_secret', client_secret],
                         ['port', agent_port],
                         ['did',did],
                         ['instance_id',instanceId],
                        )
        try:
            insertRet = anp_resource.insert_anp_resource_item(resource_item)
            if not insertRet:
                raise Exception("anp_resource.insert_anp_resource_item returned False")
        except Exception as e:
            auth_security.unregister_security_table(resp)
            port_manager.release_port(agent_port)
            logger.info(f"ERR: anp_resource.insert_anp_resource_item fail: {e}")
            return False,None

        # 7. Update config.yaml
        logger.info(f"\n ## Update config.yaml")
        try:
            host = agentUrl.split("://")[1].split("/")[0]
        except (IndexError, AttributeError):
            logger.info(f"ERR: Invalid agentUrl format: {agentUrl}")
            anp_resource.delete_anp_resource_item(agentUrl)
            auth_security.unregister_security_table(resp)
            port_manager.release_port(agent_port)
            return False, None

        yaml_item = {
            "name": agentInstanceName,
            "port": str(agent_port),
            "host": host,
            "did": did,
        }

        try:
            insertRet = config_yaml.insert_anp_item(yaml_item)
            logger.info(f"config_yaml insert_anp_item ret: {insertRet}")
            if not insertRet:
                raise Exception("config_yaml.insert_anp_item returned False")
        except Exception as e:
            anp_resource.delete_anp_resource_item(agentUrl)
            auth_security.unregister_security_table(resp)
            port_manager.release_port(agent_port)
            logger.info(f"ERR: config_yaml.insert_anp_item fail: {e}")
            return False, None

        # 8. Update config_info
        # Store adJson in config_info
        logger.info(f"\n ## Add new adJson to config_info table")
        adJsonStr = json.dumps(adInfo, ensure_ascii=False)

        findRet,findItem = config_info.find_config_info_item(agentInstanceName)
        if findRet:
            logger.info(f"ERR: Find old agent card")
            return False, None

        try:
            insertRet = config_info.insert_config_info_item(agentInstanceName, adJsonStr)
            if not insertRet:
                raise Exception("config_info.insert_config_info_item returned False")
        except Exception as e:
            config_yaml.delete_anp_item(agent_port, did)
            anp_resource.delete_anp_resource_item(agentUrl)
            auth_security.unregister_security_table(resp)
            port_manager.release_port(agent_port)
            logger.info(f"ERR: config_info.insert_config_info_item fail: {e}")
            return False, None

        return True, resp

def anp_agent_unregister(json_str, auth_header):
    with _REG_LOCK:
        """
        Unregister an ANP agent from jsonrpc_data.
        Use agentResourceName directly (e.g. guangzhou-dc1.anp.agentname.instance-1);
        no need to reassemble agentName + agentUrl + instanceId externally.
        :return: extracted field values or defaults
        """

        json_data = json.loads(json_str)

        # Read JSON info
        logger.info(f"\n ## Get json info")
        agentInstanceName = json_data.get("agentResourceName")
        if not agentInstanceName:
            logger.info(f"ERR: Missing agentResourceName")
            return False, "Missing agentResourceName"
        logger.info(f"{file_name} agentInstanceName: {agentInstanceName}")


        # 1. Look up apikey_token, port, and did for AgentGateway
        logger.info(f"\n ## Find AgentGateway item in anp_resource table")
        findRet, findItem = anp_resource.find_anp_resource_item_by_name(agentInstanceName)
        if not findRet:
            logger.info(f"ERR: agentInstanceName:{agentInstanceName} doesn't find in anp_resource table")
            return False, "Can't find the agent"

        findItem_dict = dict(findItem)
        agentUrl = findItem_dict.get('url')
        agentPort = findItem_dict.get('port')
        apikey_token = findItem_dict.get('apikey_token', '')
        client_id = findItem_dict.get('client_id', '')
        client_secret = findItem_dict.get('client_secret', '')
        did = findItem_dict.get('did', '')

        if not agentPort or not apikey_token or not did:
            logger.info(f"ERR: Missing required fields in anp_resource")
            return False, "Missing required fields in anp_resource"

        logger.info(f"agentUrl: {agentUrl}")
        logger.info(f"agentPort: {agentPort}")
        logger.info(f"apikey_token: {mask_secret(apikey_token)}")
        logger.info(f"did: {did}")
        logger.info(f"\n ## Check apikey")
        logger.info(f"auth_header: {mask_secret(auth_header)}")
        if auth_header != apikey_token:
            logger.info(f"ERR: auth_header check failed")
            return False, "auth_header check failed"

        # 2. Delete the agent from config_info
        logger.info(f"\n ## Delete agent from config_info table")
        deleteRet = config_info.delete_config_info_item(agentInstanceName)

        # 3. Update config.yaml
        logger.info(f"\n ## Update config.yaml")
        deleteRet = config_yaml.delete_anp_item(int(agentPort), did)
        logger.info(f"deleteRet: {deleteRet}")

        # 4. Revoke auth_key
        logger.info(f"\n ## Delete auth_key")
        type = 0b11
        auth_key = {'apikey_token':apikey_token, 'client_id':client_id, 'client_secret':client_secret}
        authRet = auth_security.unregister_security_table(auth_key)
        logger.info(f"authRet: {authRet}")

        # 6. Delete the agent_resource row
        logger.info(f"\n ## Delete agent_resource item")
        deleteRet = anp_resource.delete_anp_resource_item(agentUrl)

        # 7. Release the port in port_manager
        logger.info(f"\n ## Release port_manager listening port")
        releaseRet = port_manager.release_port(int(agentPort))

        return True, None


def anp_get_all():
    """
    :return: extracted field values or defaults
    """
    # Look up the agent
    logger.info("\n ## Look up agent")
    findRet, findItems = anp_resource.find_all_anp_resource_item()
    logger.info(f"findRet: {findRet} \n")
    logger.info(f"findItem: {findItems} \n")

    if not findRet:
        logger.info(f"ERR: Find error!")
        return False, "Can't find the anp"

    item = findItems
    logger.info(f"item: {item} \n")

    return True, item


# -------------------------- MCP Tool registration business logic --------------------------
# MCP Tool has no multiple instances: each toolName has exactly one instance, instanceId is always 1
MCP_TOOL_INSTANCE_ID = 1


def _build_mcp_tool_resource_name(tool_name):
    """Build the stored resource name for an MCP Tool, matching the mcp_resource format:

        {GW_DOMAIN}.mcp.{mcpName}.instance-{instanceId}

    mcp_resource uses type segment mcp / a2a / anp; here it is fixed to mcp-tool:

        {GW_DOMAIN}.mcp-tool.{toolName}.instance-{instanceId}

    MCP Tool does not support multiple instances; instanceId is fixed to 1 and does not use instance_id_manager.
    Returns None when input is empty.
    """
    if not tool_name:
        return None

    resource_name = f"{init_config.GW_DOMAIN}.mcp-tool.{tool_name}.instance-{MCP_TOOL_INSTANCE_ID}"
    logger.info(f"mcp_tool_resource_name: {resource_name}")
    return resource_name


def register_mcp_tool_resource(payload):
    """Register an MCP Tool resource (business layer).

    Same as mcp_agent_register_split_mode: name is the unique key; reject if a row with the name exists.
    Flow: dedup -> build resource name -> fetch tool list -> write DB -> update config.yaml (rollback DB on failure).

    Stored name follows the mcp_resource pattern with type segment mcp-tool,
    instance number fixed to 1 (no multi-instance):
        {GW_DOMAIN}.mcp-tool.{toolName}.instance-1

    Args:
            payload (dict): validated registration params with toolName / endpoint / authKey

    Returns:
        tuple: (ret: bool, tool_list: str|None, message: str)
                ret=False: message is the error reason; API returns 4xx;
                ret=True: tool_list is a comma-separated tool string ("" when none).
    """
    with _REG_LOCK:
        # Read payload
        logger.info(f"\n ## Get payload info")
        name = payload["toolName"]
        endpoint = payload["endpoint"]

        # authKey is optional; gwToken / gwClientId / gwClientSecret may all be omitted
        auth_key = payload.get("authKey") or {}
        gw_token = auth_key.get("gwToken") or ""

        logger.info(f"mcp_tool_name: {name}")
        logger.info(f"mcp_tool_endpoint: {endpoint}")
        logger.info(f"gw_token: {'***' if gw_token else ''}")

        # 1. Build the stored resource name (mcp_resource format; type mcp-tool; instance fixed to 1)
        logger.info(f"\n ## Build mcp_tool_resource name")
        resource_name = _build_mcp_tool_resource_name(name)
        if not resource_name:
            return False, None, "Invalid tool name"

        # 2. Check whether the MCP tool already exists (dedup by stored resource name; name is unique)
        logger.info(f"\n ## Check mcp_tool_resource table by name")
        find_ret, find_item = mcp_tool_resource.find_by_name(resource_name)
        if find_ret:
            logger.info(f"ERR: The mcp-tool name has been registered!")
            return False, None, "The mcp-tool name has been registered!"

        # 3. Check whether the MCP tool endpoint is already taken (url is unique)
        logger.info(f"\n ## Check mcp_tool_resource table by endpoint")
        find_ret, find_item = mcp_tool_resource.find_by_endpoint(endpoint)
        if find_ret:
            existing_name = find_item.get("name") if isinstance(find_item, dict) else ""
            logger.info(f"ERR: The mcp-tool endpoint has been registered by {existing_name}!")
            return False, None, "The mcp-tool endpoint has been registered!"

        # 4. Fetch tool list; failure does not block registration, mark unhealthy for the probe loop to fix
        logger.info(f"\n ## Fetch mcp tool list")
        final_tool_list = None
        health_status = 1
        fetched, tool_list = probe_mcp_tool.fetch_tools(name, endpoint, gw_token)
        if fetched:
            final_tool_list = tool_list
            logger.info(f"tool_list: {final_tool_list}, len: {len(final_tool_list)}")
        else:
            health_status = 0
            logger.info(f"Warning: fetch tools failed, mark health_status=0")

        # 5. Insert into mcp_tool_resource
        logger.info(f"\n ## Write mcp_tool_resource table")
        try:
            insert_ret = mcp_tool_resource.insert_mcp_tool_resource_item(
                resource_name, endpoint,
                health_status=health_status,
                probe_latency_seconds=None,
                tool_list=final_tool_list,
                gw_apikey_token=gw_token,
            )
            if not insert_ret:
                raise Exception("insert_mcp_tool_resource_item returned False")
        except Exception as e:
            logger.info(f"ERR: insert_mcp_tool_resource_item fail: {e}")
            return False, None, "Insert mcp tool resource failed"

        # 6. Update config.yaml (top-level mcp.targets; creates the mcp section on first use)
        logger.info(f"\n ## Update config.yaml")
        yaml_item = {
            "name": resource_name,
            "host": endpoint,
            "apikey": gw_token,
        }
        try:
            yaml_ret = config_yaml.upsert_mcp_tool_target(yaml_item)
            if not yaml_ret:
                raise Exception("upsert_mcp_tool_target returned False")
        except Exception as e:
            mcp_tool_resource.delete_mcp_tool_resource_item(resource_name, endpoint)
            logger.info(f"ERR: config_yaml.upsert_mcp_tool_target fail: {e}")
            return False, None, "Update config.yaml failed"

        if health_status == 0:
            logger.info(f"{file_name}: {resource_name} registered but fetch tools failed, marked unhealthy")
            return True, None, "Registered but failed to fetch tools (marked unhealthy)"

        logger.info(f"{file_name}: register mcp tool {resource_name} success")
        return True, final_tool_list or "", "ok"


def delete_mcp_tool_resource(payload):
    """Unregister an MCP Tool resource (business layer).

    Same as mcp_agent_unregister_split_mode; order:
        1. Query the DB by toolName; return error when missing (name is unique)
        2. Update config.yaml, removing the matching target from top-level mcp.targets
        3. Delete the DB row

    Input toolName is the full stored resource name (returned by the query API and passed back as-is);
    the business layer does not reassemble it, consistent with mcpResourceName in mcp_resource.

    Returns:
        tuple: (ret: bool, message: str)
                ret=False: message is the error reason; API returns 4xx;
                ret=True: message is "Unregister success!".
    """
    with _REG_LOCK:
        # Read payload
        logger.info(f"\n ## Get payload info")
        resource_name = payload["toolName"]
        endpoint = payload["endpoint"]

        logger.info(f"mcp_tool_resource_name: {resource_name}")
        logger.info(f"mcp_tool_endpoint: {endpoint}")

        # 1. Query by name; raise error when missing (name is unique)
        logger.info(f"\n ## Find mcp_tool_resource item")
        find_ret, find_item = mcp_tool_resource.find_by_name(resource_name)
        if not find_ret:
            logger.info(f"ERR: mcp_tool_name:{resource_name} doesn't find in mcp_tool_resource table")
            return False, "The mcp-tool name does not exist!"

        # 2. Update config.yaml, removing the target from mcp.targets
        logger.info(f"\n ## Update config.yaml")
        try:
            yaml_ret = config_yaml.delete_mcp_tool_target(resource_name)
            if not yaml_ret:
                raise Exception("delete_mcp_tool_target returned False")
        except Exception as e:
            logger.info(f"ERR: config_yaml.delete_mcp_tool_target fail: {e}")
            return False, "Update config.yaml failed"

        # 3. Delete the mcp_tool_resource row using the stored values so mismatched input still works
        logger.info(f"\n ## Delete mcp_tool_resource item")
        db_endpoint = find_item.get("endpoint", endpoint) if isinstance(find_item, dict) else endpoint

        delete_ret = mcp_tool_resource.delete_mcp_tool_resource_item(resource_name, db_endpoint)
        logger.info(f"mcp_tool_resource deleteRet: {delete_ret}")
        if delete_ret != "deleted":
            logger.info(f"ERR: delete mcp tool {resource_name} failed, status={delete_ret}")
            return False, "Failed to delete mcp tool resource"

        logger.info(f"{file_name}: delete mcp tool {resource_name} success")
        return True, "Unregister success!"


def list_mcp_tool_resources():
    """List MCP Tool resources with display fields.

    Display rules per row (matching /firstpage/data MCP Server entries):
        - status: health_status==1 -> "online", otherwise "offline"
        - probeLatencyMs: when healthy and latency exists, probe_latency_seconds * 1000 with 2 decimals;
            unhealthy or not measured (NULL / invalid) -> "-" (latency meaningless)

    Returns:
        list[dict]: id / name / endpoint / gwApikeyToken / tool_list / status / probeLatencyMs
    """
    items = mcp_tool_resource.find_mcp_tool_items()

    result = []
    for item in items:
        healthy = (item.get("health_status") or 0) == 1

        latency = item.get("probe_latency_seconds")
        probe_latency_ms = "-"
        if healthy and latency is not None:
            try:
                probe_latency_ms = round(float(latency) * 1000, 2)
            except (TypeError, ValueError):
                probe_latency_ms = "-"

        result.append({
            "id": item.get("id"),
            "name": item.get("name"),
            "endpoint": item.get("endpoint"),
            "gwApikeyToken": item.get("gw_apikey_token"),
            "tool_list": item.get("tool_list"),
            "status": "online" if healthy else "offline",
            "probeLatencyMs": probe_latency_ms,
        })
    return result
