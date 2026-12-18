import logging
import shutil
import os
from datetime import datetime

from pathlib import Path
import zipfile
import tarfile

from ruamel.yaml import YAML
from ruamel.yaml.comments import CommentedMap, CommentedSeq
from ruamel.yaml.representer import Representer
import yaml as pyyaml  # PyYAML for faster batch load/dump; dump uses _NoAliasDumper for gateway compatibility
from init.agw_init_config_log import mask_secret

logger = logging.getLogger(__name__)

# PyYAML safe_load() always uses the pure-Python SafeLoader, even with libyaml installed
# (measured on 4K config.yaml: ruamel 27.6s, pyyaml.safe_load 24.3s - both pure Python).
# CSafeLoader must be requested explicitly; fall back to pure Python if libyaml is absent.
try:
    _CSafeLoader = pyyaml.CSafeLoader
    _LOADER_NAME = "CSafeLoader(C)"
except AttributeError:  # libyaml extension not compiled in
    _CSafeLoader = pyyaml.SafeLoader
    _LOADER_NAME = "SafeLoader(pure-python, no libyaml)"


# Default ANP client DID used by the gateway's outbound ANP client.
# Must match DEFAULT_ANP_DID in src/protocol_converter/a2a_to_anp.rs.
DEFAULT_ANP_DID = "did:wba:did-multi-2.pages.dev:agentgateway"


def gateway_anp_did():
    """Return the gateway's own ANP client DID (env ANP_DID or default)."""
    did = os.environ.get("ANP_DID", DEFAULT_ANP_DID).strip()
    return did if did else DEFAULT_ANP_DID


class _NoAliasDumper(pyyaml.CDumper):
    """Disable PyYAML anchors/aliases so identical dicts are not emitted as &id001 / *id001 (same as agw_grd_endpoint_process.py);
    inherits CDumper (C implementation) for fast serialization"""
    def ignore_aliases(self, data):
        return True


def _load_yaml(path):
    with open(path, "rb") as f:
        return pyyaml.load(f, Loader=_CSafeLoader) or {}


def _save_yaml(data, path):
    """
    Defense: force _to_plain before dump. If ruamel CommentedMap/CommentedSeq objects are passed,
    PyYAML would serialize internal attributes (state/_ok/_ref/dictitems/listitems/_yaml_comment)
    into the file, so convert to plain dict/list before dumping.
    """
    plain = _to_plain(data)
    with open(path, "w", encoding="utf-8") as f:
        pyyaml.dump(plain, f, default_flow_style=False, allow_unicode=True,
                    sort_keys=False, Dumper=_NoAliasDumper)
        f.flush()
        os.fsync(f.fileno())


def _to_plain(obj):
    """Recursively convert ruamel CommentedMap/CommentedSeq to plain dict/list for PyYAML."""
    if isinstance(obj, dict):
        return {k: _to_plain(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_to_plain(v) for v in obj]
    return obj
from init.agw_init_config import MCP_AGENT_PORT,AGENTGATEWAY_HOST

# Initialize the YAML object (preserves formatting/comments)
yaml = YAML()
yaml.preserve_quotes = False
yaml.indent(mapping=2, sequence=2, offset=0)




# ====================== Register custom representer to force explicit null ======================
def represent_null(self, data):
    # style='' ensures no quotes: emits explicit "null" instead of empty
    return self.represent_scalar('tag:yaml.org,2002:null', 'null', style='')

# Register custom representer for None (overrides default)
yaml.representer.add_representer(type(None), represent_null)


current_dir = Path(__file__).resolve().parent
yaml_file_path = str(current_dir) + "/../../lib/agentgateway"
yaml_file = yaml_file_path + "/config.yaml"
yaml_file_bak = yaml_file_path + "/backups"


parent_key = "binds"
port_key = "port"
mcp_port = MCP_AGENT_PORT


def file_backup(source_file, backup_dir=yaml_file_bak):
    """
    Simple file backup
    """
    # Ensure backup directory exists
    os.makedirs(backup_dir, exist_ok=True)

    # Build backup filename (with timestamp)
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S_%f")
    file_name = os.path.basename(source_file)
    backup_name = f"{file_name}.{timestamp}.bak"
    backup_path = os.path.join(backup_dir, backup_name)

    # Copy the file
    shutil.copy2(source_file, backup_path)  # copy2 preserves metadata

    return backup_path

def zip_backup(source_file, backup_dir=yaml_file_bak):
    """
    Create a ZIP archive backup
    """
    Path(backup_dir).mkdir(exist_ok=True)

    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S_%f")
    file_name = Path(source_file).stem
    zip_name = f"{file_name}.yaml_{timestamp}.zip"
    zip_path = Path(backup_dir) / zip_name

    with zipfile.ZipFile(zip_path, 'w', zipfile.ZIP_DEFLATED) as zipf:
        zipf.write(source_file, Path(source_file).name)

    return zip_path

def tar_backup(source_file, backup_dir=yaml_file_bak, compression="gz"):
    """
    Create a TAR archive backup (supports gz, bz2, xz)
    """
    Path(backup_dir).mkdir(exist_ok=True)

    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S_%f")
    file_name = Path(source_file).stem
    ext = f".tar.{compression}" if compression else ".tar"
    tar_name = f"{file_name}.yaml_{timestamp}{ext}"
    tar_path = Path(backup_dir) / tar_name

    # Determine compression mode
    mode = f"w:{compression}" if compression else "w"
    
    with tarfile.open(tar_path, mode) as tar:
        tar.add(source_file, arcname=Path(source_file).name)

    return tar_path

def build_cors_policy():
    """Build the CORS policy (shared helper)"""
    cors = CommentedMap()
    cors["allowCredentials"] = False
    cors["allowHeaders"] = CommentedSeq("*")
    cors["allowMethods"] = []
    # Wildcard CORS is a browser cross-origin convenience only, not an access control boundary (see SECURITY.md).
    cors["allowOrigins"] = CommentedSeq("*")
    cors["exposeHeaders"] = []
    cors["maxAge"] = None
    return cors

def a2a_gateway_name(port):
    """Key of the A2A gateway in the gateways map; port-based name guarantees uniqueness"""
    return f"port-{port}"


def a2a_gateway_listener_ref(port):
    """Reference of a route in the gateways field; always includes the listener name (port-{port}/listen_{port}),
    compatible with single/multiple listeners and avoids ambiguity."""
    return f"{a2a_gateway_name(port)}/listen_{port}"


def build_gateway_for_a2a(port):
    """Build the A2A gateway entry for a port in the gateways map (only port + listeners; routes live at top level)"""
    gw = CommentedMap()
    gw["port"] = int(port)

    gw["listeners"] = CommentedSeq()
    listeners = CommentedMap()
    listeners["protocol"] = "HTTP"
    listeners["name"] = f"listen_{port}"
    gw["listeners"].append(listeners)
    return gw


def build_route_for_a2a(port, host, agent_name, agent_apikey, apikey, is_from_mcp=False):
    """Build the routes attached to an A2A gateway (host appears only here).
    Two routes for non-mcp: /.well-known/ and /; only / for mcp.
    agent_apikey is the key the gateway uses to validate clients (system token); apikey is the key used to access the backend (frontend gwToken); write backendAuth when non-empty.
    """
    routes = CommentedSeq()
    gw_ref = CommentedSeq([a2a_gateway_listener_ref(port)])

    # First route: /.well-known/
    if is_from_mcp == False:
        r1 = CommentedMap()
        r1["hostnames"] = []
        r1["matches"] = CommentedSeq()
        m1 = CommentedMap()
        m1["path"] = CommentedMap()
        m1["path"]["pathPrefix"] = "/.well-known/"
        r1["matches"].append(m1)
        r1["backends"] = CommentedSeq()
        b1 = CommentedMap()
        b1["host"] = host
        r1["backends"].append(b1)
        r1["name"] = f"route_{port}_1"
        r1["policies"] = CommentedMap()
        r1["policies"]["a2a"] = {}
        r1["policies"]["cors"] = build_cors_policy()
        r1["gateways"] = gw_ref
        if apikey != None and apikey != "":
            r1["policies"]["backendAuth"] = CommentedMap()
            r1["policies"]["backendAuth"]["key"] = apikey
        routes.append(r1)

    # Second route: /, with an extra apiKey
    r2 = CommentedMap()
    r2["hostnames"] = []
    r2["matches"] = CommentedSeq()
    m2 = CommentedMap()
    m2["path"] = CommentedMap()
    m2["path"]["pathPrefix"] = "/"
    r2["matches"].append(m2)
    r2["backends"] = CommentedSeq()
    b2 = CommentedMap()
    b2["host"] = host
    r2["backends"].append(b2)
    r2["name"] = f"route_{port}_2"
    r2["policies"] = CommentedMap()
    r2["policies"]["a2a"] = {}
    r2["policies"]["cors"] = build_cors_policy()
    r2["policies"]["apiKey"] = CommentedMap()
    r2["policies"]["apiKey"]["mode"] = "strict"
    r2["policies"]["apiKey"]["keys"] = CommentedSeq()
    if agent_apikey != None and agent_apikey != "":
        key_item = CommentedMap()
        key_item["key"] = agent_apikey
        key_item["metadata"] = CommentedMap()
        key_item["metadata"]["agentName"] = agent_name
        r2["policies"]["apiKey"]["keys"].append(key_item)
    r2["gateways"] = gw_ref
    if apikey != None and apikey != "":
        r2["policies"]["backendAuth"] = CommentedMap()
        r2["policies"]["backendAuth"]["key"] = apikey
    routes.append(r2)

    return routes


# ====================== MCP helpers (split mode only; new gateways + routes format) ======================
def mcp_gateway_name(port):
    """Key of the MCP gateway in the gateways map; port-based name guarantees uniqueness"""
    return f"port-{port}"


def mcp_gateway_listener_ref(port):
    """Reference of a route in the gateways field; always includes the listener name (port-{port}/listen_{port}),
    compatible with single/multiple listeners, same as A2A/ANP."""
    return f"{mcp_gateway_name(port)}/listen_{port}"


def build_gateway_for_mcp(port):
    """Build the MCP gateway entry for a port in the gateways map (port + listeners only; routes live at top level)"""
    gw = CommentedMap()
    gw["port"] = int(port)

    gw["listeners"] = CommentedSeq()
    listeners = CommentedMap()
    listeners["protocol"] = "HTTP"
    listeners["name"] = f"listen_{port}"
    gw["listeners"].append(listeners)
    return gw


def build_cors_policy_for_mcp():
    """Build the MCP-specific CORS policy (allowOrigins *, three MCP-required headers, matching the old create_mcp_base)"""
    cors = CommentedMap()
    # Wildcard CORS: browser cross-origin convenience only, not an access control boundary (see SECURITY.md).
    cors["allowOrigins"] = CommentedSeq("*")
    cors["allowHeaders"] = CommentedSeq(["mcp-protocol-version", "content-type", "cache-control"])
    return cors


def _build_mcp_target(name, host, apikey):
    """Build an MCP target (name + mcp.host[/path/port] + optional backendAuth/backendTLS).
    No backendAuth when apikey is empty."""
    target = CommentedMap()
    target['name'] = name
    target['mcp'] = CommentedMap()
    if host.startswith('http://'):
        target['mcp']['host'] = host
    elif host.startswith('https://'):
        netloc, path_with_query = split_url(host)
        target['mcp']['host'] = netloc
        target['mcp']['path'] = path_with_query
        target['mcp']['port'] = 443

    if apikey is not None and apikey != "":
        target['policies'] = CommentedMap()
        target['policies']['backendAuth'] = CommentedMap()
        target['policies']['backendAuth']['key'] = apikey

    if host.startswith('https://'):
        if 'policies' not in target:
            target['policies'] = CommentedMap()
        target['policies']['backendTLS'] = {}

    return target


def build_route_for_mcp(port, name, host, apikey, apikey_for_agent=""):
    """Build an MCP route entry (in top-level routes, gateways references the gateway).
    Structure matches the legacy binds (empty hostnames / pathPrefix matches / backends.mcp.targets / policies.cors + optional apiKey).
    apiKey is created dynamically only when apikey_for_agent is non-empty (mode:optional + keys); the base shell is not pre-populated, matching legacy binds."""
    route = CommentedMap()
    route["hostnames"] = CommentedSeq()
    route["name"] = f"route_{port}"
    route["matches"] = CommentedSeq()
    m = CommentedMap()
    m["path"] = CommentedMap()
    m["path"]["pathPrefix"] = "/"
    route["matches"].append(m)

    route["backends"] = CommentedSeq()
    b = CommentedMap()
    b["mcp"] = CommentedMap()
    b["mcp"]["targets"] = CommentedSeq()
    target = _build_mcp_target(name, host, apikey)
    b["mcp"]["targets"].append(target)
    route["backends"].append(b)

    route["policies"] = CommentedMap()
    route["policies"]["cors"] = build_cors_policy_for_mcp()

    # Same as legacy binds: apiKey created only when an agent key is present; base shell not pre-populated
    if apikey_for_agent is not None and apikey_for_agent != "":
        route["policies"]["apiKey"] = CommentedMap()
        route["policies"]["apiKey"]["mode"] = "optional"
        route["policies"]["apiKey"]["keys"] = CommentedSeq()
        key_item = CommentedMap()
        key_item["key"] = apikey_for_agent
        key_item["metadata"] = CommentedMap()
        key_item["metadata"]["agentName"] = name
        route["policies"]["apiKey"]["keys"].append(key_item)

    route["gateways"] = CommentedSeq([mcp_gateway_listener_ref(port)])
    return route


def find_a2a_item(port):
    """
    Check whether the A2A port config exists in config.yaml (new gateways + routes format)
    Args: port - port to look up (int)
    Returns: True/False
    """

    try:
        with open(yaml_file, "r", encoding="utf-8") as f:
            data = yaml.load(f) or CommentedMap()
    except FileNotFoundError:
        logger.info(f"ERR: {yaml_file} doesn't exists")
        return False

    if 'gateways' not in data or not isinstance(data['gateways'], dict):
        logger.info(f"ERR: config.yaml gateways doesn't exists")
        return False

    gw_nm = a2a_gateway_name(port)
    if gw_nm in data['gateways'] and isinstance(data['gateways'][gw_nm], dict) \
            and data['gateways'][gw_nm].get('port') == int(port):
        logger.info(f" --- config.yaml port:{port} find OK --- \n")
        return True

    logger.info(f" --- config.yaml port:{port} not find --- \n")
    return False


def insert_a2a_item(item, is_from_mcp=False):
    """
    Insert new A2A config into config.yaml (new gateways + routes format)
    Args: item - entry to insert: port (required), host (required), name (required), apikey_token (required), apikey (optional)
    Returns: insertion success (bool)
    """

    name = port = host = apikey = ""
    dic = dict(item)

    if 'name' in dic.keys():
        name = dic['name']
    else:
        logger.info(f"ERR: Missing name")
        return False

    if 'port' in dic.keys():
        port = dic['port']
    else:
        logger.info(f"ERR: Missing port")
        return False

    if 'host' in dic.keys():
        host = dic['host']
    else:
        logger.info(f"ERR: Missing host")
        return False

    if 'apikey' in dic.keys():
        apikey = dic['apikey']

    if 'apikey_token' in dic.keys():
        apikey_token = dic['apikey_token']
    else:
        logger.info(f"ERR: Missing apikey_token")
        return False


    logger.info(f"name: {name}")
    logger.info(f"port: {port}")
    logger.info(f"host: {host}")
    logger.info(f"apikey: {mask_secret(apikey)}")
    logger.info(f"apikey_token: {mask_secret(apikey_token)}")


    # Read YAML: parse directly with CSafeLoader each time (replaces full ruamel parse)
    try:
        data = _load_yaml(yaml_file)
    except FileNotFoundError:
        logger.info(f"ERR: {yaml_file} doesn't exist")
        return False

    # Ensure top-level gateways / routes exist (new format)
    if 'gateways' not in data or not isinstance(data['gateways'], dict):
        data['gateways'] = {}
    if 'routes' not in data or not isinstance(data['routes'], list):
        data['routes'] = []

    # Dedup: check by port (gateway names use the port; an occupied port conflicts)
    gw_nm = a2a_gateway_name(port)
    for g_name, g in data['gateways'].items():
        if isinstance(g, dict) and g.get('port') == int(port):
            logger.info(f"ERR: config.yaml insert Fail! port:{port} already exists. \n")
            return False

    # Add gateway (if the name does not exist yet)
    if gw_nm not in data['gateways']:
        data['gateways'][gw_nm] = build_gateway_for_a2a(port)

    # Add routes (top-level list; reference the gateway via the gateways field)
    for r in build_route_for_a2a(port, host, name, apikey_token, apikey, is_from_mcp):
        data['routes'].append(r)

    # Write back YAML (_save_yaml: C-accelerated dump)
    zip_backup(yaml_file)
    _save_yaml(data, yaml_file)

    logger.info(f" --- config.yaml insert port:{port} OK --- \n")
    return True


def delete_a2a_item(port):
    """
    Delete the A2A port config from config.yaml (new gateways + routes format)
    Args: port - port to delete (int)
    Returns: deletion success (bool)
    """

    # Read YAML directly (CSafeLoader C acceleration, same as insert_a2a_item)
    try:
        data = _load_yaml(yaml_file)
    except FileNotFoundError:
        logger.info(f"ERR: {yaml_file} doesn't exists")
        return False

    if 'gateways' not in data or not isinstance(data['gateways'], dict):
        logger.info(f"ERR: config.yaml gateways doesn't exists")
        return False

    if 'routes' not in data or not isinstance(data['routes'], list):
        logger.info(f"ERR: config.yaml routes doesn't exists")
        return False

    gw_nm = a2a_gateway_name(port)
    gw_ref = a2a_gateway_listener_ref(port)

    # Remove all routes attached to this gateway (for the given listener)
    remaining_routes = []
    for r in data['routes']:
        if isinstance(r, dict) and gw_ref in (r.get('gateways') or []):
            continue  # Skip the route being deleted
        remaining_routes.append(r)
    data['routes'] = remaining_routes

    # If no route references the gateway anymore, delete the gateway too
    still_referenced = any(
        gw_ref in (r.get('gateways') or [])
        for r in data['routes'] if isinstance(r, dict)
    )
    if not still_referenced and gw_nm in data['gateways']:
        del data['gateways'][gw_nm]
        logger.info(f" --- Removed gateway '{gw_nm}' (no routes left) ---")

    # Write back YAML (_save_yaml: C-accelerated dump)
    zip_backup(yaml_file)
    _save_yaml(data, yaml_file)
    logger.info(f" --- config.yaml delete port:{port} OK --- \n")
    return True


def update_a2a_item(item):
    """
    Update A2A config in config.yaml (new gateways + routes format)
    Args: item - entry to update: port (required), host (required), apikey (optional)
    Returns: update success (bool)
    """

    port = host = apikey = ""
    dic = dict(item)

    if 'port' in dic.keys():
        port = dic['port']
    else:
        logger.info(f"ERR: Missing port")
        return False

    if 'host' in dic.keys():
        host = dic['host']
    else:
        logger.info(f"ERR: Missing host")
        return False

    if 'apikey' in dic.keys():
        apikey = dic['apikey']

    logger.info(f"port: {port}")
    logger.info(f"host: {host}")
    logger.info(f"apikey: {mask_secret(apikey)}")


    # Read YAML
    try:
        with open(yaml_file, "r", encoding="utf-8") as f:
            data = yaml.load(f) or CommentedMap()
    except FileNotFoundError:
        logger.info(f"ERR: {yaml_file} doesn't exist")
        return False

    if 'gateways' not in data or not isinstance(data['gateways'], dict):
        logger.info(f"ERR: config.yaml gateways doesn't exists")
        return False

    gw_nm = a2a_gateway_name(port)
    gw = data['gateways'].get(gw_nm)
    if not isinstance(gw, dict):
        logger.info(f" --- config.yaml update Fail. port:{port} not find --- \n")
        return False

    # Update routes attached to this gateway (listener) in top-level routes:
    # 1) backendAuth (add/remove by apikey) 2) backend host (by host)
    gw_ref = a2a_gateway_listener_ref(port)
    for r in data['routes']:
        if not isinstance(r, dict) or gw_ref not in (r.get('gateways') or []):
            continue
        policies = r.get('policies')
        if not isinstance(policies, dict):
            policies = CommentedMap()
            r['policies'] = policies
        # backendAuth only applies to the route with apiKey (route_{port}_2, pathPrefix: /);
        # the .well-known/ route (no apiKey policy) does not add or remove keys
        has_apikey_policy = isinstance(policies.get('apiKey'), dict)
        if has_apikey_policy:
            if apikey != "" and apikey is not None:
                if 'backendAuth' not in policies:
                    policies['backendAuth'] = CommentedMap()
                policies['backendAuth']['key'] = apikey
                logger.info(f"Updated key value for port {port}")
            else:
                if 'backendAuth' in policies and 'key' in policies['backendAuth']:
                    del policies['backendAuth']['key']
                    del policies['backendAuth']
                    logger.info(f"Removed key value for port {port}")

        if host != "" and host is not None:
            if 'backends' in r and len(r['backends']) > 0:
                r['backends'][0]['host'] = host

    # Write back YAML (C-accelerated dump; _to_plain converts ruamel containers to dict/list)
    zip_backup(yaml_file)
    _save_yaml(data, yaml_file)

    logger.info(f" --- config.yaml update port:{port} OK --- \n")
    return True

from urllib.parse import urlparse, urlunparse
def split_url(url):
    """
    Split a URL into domain+port and path+query parts.

    Args:
            url: full URL string

    Returns:
        tuple: (netloc, path_with_query)
    """
    parsed = urlparse(url)

    # Combine the network location (domain and port)
    if parsed.port:
        netloc = f"{parsed.hostname}:{parsed.port}"
    else:
        netloc = parsed.hostname

    # Combine path and query
    path_with_query = parsed.path
    if parsed.query:
        path_with_query += f"?{parsed.query}"

    logger.info(f"https split_url:{netloc}, {path_with_query}")
    return netloc, path_with_query

def find_mcp_base():
    """
    Check whether the MCP port config exists in config.yaml
    Returns: True/False
    """

    # Read YAML
    try:
        with open(yaml_file, "r", encoding="utf-8") as f:
            data = yaml.load(f) or CommentedMap()
    except FileNotFoundError:
        logger.info(f"ERR: {yaml_file} doesn't exists")
        return False

    if parent_key not in data or not isinstance(data[parent_key], list):
        logger.info(f"ERR: config.yaml {parent_key} doesn't exists")
        return False

    # Iterate dict items in the list and check for a match
    for item in data[parent_key]:
        logger.info(f"port: {item.get(port_key)}")
        if isinstance(item, dict) and item.get(port_key) == int(mcp_port):
            logger.info(f" --- config.yaml port:{mcp_port} find OK --- \n")
            return True

    logger.info(f" --- config.yaml port:{mcp_port} not find --- \n")
    return False



def create_mcp_base():
    """
    Create the MCP port config in config.yaml
    Returns: True/False
    """
    # Read YAML
    try:
        with open(yaml_file, "r", encoding="utf-8") as f:
            data = yaml.load(f) or CommentedMap()
    except FileNotFoundError:
        logger.info(f"ERR: {yaml_file} doesn't exist")
        return False

    if parent_key not in data or not isinstance(data[parent_key], list):
        logger.info(f"ERR: config.yaml {parent_key} doesn't exist or doesn't a list. \n")
        return False


    # Add the MCP port config
    new_port = CommentedMap()
    new_port["port"] = int(mcp_port)

    new_port["listeners"] = CommentedSeq()
    listeners = CommentedMap()
    listeners["protocol"] = "HTTP"
    listeners["name"] = f"listen_{mcp_port}"
    listeners["routes"] = CommentedSeq()
    routes = CommentedMap()

    routes["backends"] = CommentedSeq()
    backends = CommentedMap()

    backends["mcp"] = CommentedMap()
    backends["mcp"]["targets"] = CommentedSeq()
    routes["backends"].append(backends)

    routes["policies"] = CommentedMap()
    routes["policies"]["cors"] = CommentedMap()
    # Wildcard CORS: see build_cors_policy() / SECURITY.md.
    routes["policies"]["cors"]["allowOrigins"] = CommentedSeq("*")
    routes["policies"]["cors"]["allowHeaders"] = CommentedSeq("*")

    listeners["routes"].append(routes)
    new_port["listeners"].append(listeners)
    data[parent_key].append(new_port)



    # Write back YAML
    zip_backup(yaml_file)
    _save_yaml(data, yaml_file)

    logger.info(f" --- config.yaml insert port:{mcp_port} OK --- \n")

    return

def insert_mcp_split_item(item):
    """
    Insert new MCP split config into config.yaml (one port per target)
    Args: item - entry: name (required), host (required), port (required), apikey (optional), gwToken (optional), apikey_for_agent (key assigned to the agent)
    Returns: insertion success (bool)
    """
    name = port = host = apikey = gwToken = apikey_for_agent = ""
    dic = dict(item)

    if 'name' in dic.keys():
        name = dic['name']
    else:
        logger.info(f"ERR: Missing name")
        return False

    if 'port' in dic.keys():
        port = dic['port']
    else:
        logger.info(f"ERR: Missing port")
        return False

    if 'host' in dic.keys():
        host = dic['host']
    else:
        logger.info(f"ERR: Missing host")
        return False

    if 'apikey' in dic.keys():
        apikey = dic['apikey']

    if 'apikey_for_agent' in dic.keys():
        apikey_for_agent = dic['apikey_for_agent']

    logger.info(f"name: {name}")
    logger.info(f"port: {port}")
    logger.info(f"host: {host}")
    logger.info(f"apikey: {mask_secret(apikey)}")
    logger.info(f"gwToken: {mask_secret(gwToken)}")
    logger.info(f"apikey_for_agent: {mask_secret(apikey_for_agent)}")

    # Read YAML
    try:
        with open(yaml_file, "r", encoding="utf-8") as f:
            data = yaml.load(f) or CommentedMap()
    except FileNotFoundError:
        logger.info(f"ERR: {yaml_file} doesn't exist")
        return False

    # Check whether the port exists (dedup by port in the gateways map)
    if 'gateways' in data and isinstance(data['gateways'], dict):
        gw_nm = mcp_gateway_name(port)
        if gw_nm in data['gateways'] and isinstance(data['gateways'][gw_nm], dict) \
                and data['gateways'][gw_nm].get('port') == int(port):
            logger.info(f"ERR: port:{port} already exists. \n")
            return False

    # Ensure top-level gateways / routes exist (new format)
    if 'gateways' not in data or not isinstance(data['gateways'], dict):
        data['gateways'] = CommentedMap()
    if 'routes' not in data or not isinstance(data['routes'], list):
        data['routes'] = CommentedSeq()

    # Add gateway (port + listeners only)
    gw_nm = mcp_gateway_name(port)
    if gw_nm not in data['gateways']:
        data['gateways'][gw_nm] = build_gateway_for_mcp(port)

    # Add route and reference the gateway via the gateways field
    route = build_route_for_mcp(port, name, host, apikey, apikey_for_agent)
    data['routes'].append(route)

    # Write back YAML
    zip_backup(yaml_file)
    _save_yaml(data, yaml_file)

    logger.info(f" --- config.yaml insert mcp split port:{port} name:{name} OK --- \n")
    return True


def delete_mcp_split_item(port):
    """
    Delete the MCP split config for the given port in config.yaml (new gateways + routes format, same as A2A/ANP)
    Args: port - port to delete (int)
    Returns: deletion success (bool)
    """

    # Read YAML
    try:
        with open(yaml_file, "r", encoding="utf-8") as f:
            data = yaml.load(f) or CommentedMap()
    except FileNotFoundError:
        logger.info(f"ERR: {yaml_file} doesn't exists")
        return False

    if 'gateways' not in data or not isinstance(data['gateways'], dict):
        logger.info(f"ERR: config.yaml gateways doesn't exists")
        return False

    if 'routes' not in data or not isinstance(data['routes'], list):
        logger.info(f"ERR: config.yaml routes doesn't exists")
        return False

    gw_nm = mcp_gateway_name(port)
    gw_ref = mcp_gateway_listener_ref(port)

    # Remove all routes attached to this gateway (for the given listener)
    remaining_routes = CommentedSeq()
    for r in data['routes']:
        if isinstance(r, dict) and gw_ref in (r.get('gateways') or []):
            continue  # Skip the route being deleted
        remaining_routes.append(r)
    data['routes'] = remaining_routes

    # If no route references the gateway anymore, delete the gateway too
    still_referenced = any(
        gw_ref in (r.get('gateways') or [])
        for r in data['routes'] if isinstance(r, dict)
    )
    if not still_referenced and gw_nm in data['gateways']:
        del data['gateways'][gw_nm]
        logger.info(f" --- Removed gateway '{gw_nm}' (no routes left) ---")

    # Write back YAML
    zip_backup(yaml_file)
    _save_yaml(data, yaml_file)
    logger.info(f" --- config.yaml delete mcp split port:{port} OK --- \n")
    return True

def insert_mcp_item(item):
    """
    Insert new MCP config into config.yaml
    Args: item - entry: name (required), host (required), apikey (optional), gwToken (optional), apikey_for_agent (key assigned to the agent)
    Returns: insertion success (bool)
    """
    logger.info(f"yaml_file:{yaml_file}, mcp_port:{mcp_port}, AGENTGATEWAY_HOST:{AGENTGATEWAY_HOST}");

    # Read input
    name = host = apikey = gwToken=apikey_for_agent= ""
    dic = dict(item)

    if 'name' in dic.keys():
        name = dic['name']
    else:
        logger.info(f"ERR: Missing name")
        return False

    if 'host' in dic.keys():
        host = dic['host']
    else:
        logger.info(f"ERR: Missing host")
        return False

    if 'apikey' in dic.keys():
        apikey = dic['apikey']

    if 'apikey_for_agent' in dic.keys():
        apikey_for_agent = dic['apikey_for_agent']

    logger.info(f"name: {name}")
    logger.info(f"host: {host}")
    logger.info(f"apikey: {mask_secret(apikey)}")
    logger.info(f"gwToken: {mask_secret(gwToken)}")
    logger.info(f"apikey_for_agent: {mask_secret(apikey_for_agent)}")

    # Validate basic MCP config
    if not find_mcp_base():
        create_mcp_base()


    # Read YAML
    try:
        with open(yaml_file, "r", encoding="utf-8") as f:
            data = yaml.load(f) or CommentedMap()
    except FileNotFoundError:
        logger.info(f"ERR: {yaml_file} doesn't exist")
        return False

    if parent_key not in data or not isinstance(data[parent_key], list):
        logger.info(f"ERR: config.yaml {parent_key} doesn't exist or doesn't a list. \n")
        return False

  # Iterate ports in the YAML file and check whether the config exists
    for bind in data['binds']:
        if bind['port'] == int(mcp_port):
            # Walk nested structure to update keys: bind -> listeners[0] -> routes[0] -> backends[0] -> mcp[0] -> targets
            if 'listeners' in bind and len(bind['listeners']) > 0:
                listener = bind['listeners'][0]
                if 'routes' in listener and len(listener['routes']) > 0:
                    route = listener['routes'][0]
                    if 'backends' in route and len(route['backends']) > 0:
                        backend = route['backends'][0]
                        if 'mcp' in backend and len(backend['mcp']) > 0:
                            mcp = backend['mcp']
                            if 'targets' in mcp :
                                targets = mcp['targets']
                                logger.info(f"targets: {targets}, type: {isinstance(targets, list)}, len: {len(targets)}")
                                if len(targets) > 0:
                                    if any(target['name'] == name for target in targets):
                                        logger.info(f"'{name}' already exists")
                                        matched_target = next((t for t in targets if t['name'] == name), None)
                                        if matched_target:
                                            logger.info(f"'{name}'.host: {matched_target['mcp']['host']}")
                                    else:
                                        logger.info(f"'{name}' doesn't exist")
                                        target = CommentedMap()
                                        target['name'] = name
                                        target['mcp'] = CommentedMap()
                                        if host.startswith('http://'):
                                            target['mcp']['host'] = host
                                        elif host.startswith('https://'):
                                            netloc, path_with_query = split_url(host) 
                                            target['mcp']['host'] = netloc
                                            target['mcp']['path'] = path_with_query
                                            target['mcp']['port'] = 443
                                        # Add MCP apikey
                                        if apikey!=None and apikey != "":
                                            target['policies'] = CommentedMap()
                                            target['policies']['backendAuth'] = CommentedMap()
                                            target['policies']['backendAuth']['key'] = apikey

                                        if host.startswith('https://'):
                                            target['policies'] = CommentedMap()
                                            target['policies']['backendTLS'] = {}

                                        targets.append(target)
                                else:
                                    target = CommentedMap()
                                    target['name'] = name
                                    target['mcp'] = CommentedMap()
                                    if host.startswith('http://'):
                                        target['mcp']['host'] = host
                                    elif host.startswith('https://'):
                                        netloc, path_with_query = split_url(host) 
                                        target['mcp']['host'] = netloc
                                        target['mcp']['path'] = path_with_query
                                        target['mcp']['port'] = 443   
                                    # Add MCP apikey
                                    if apikey!=None and apikey != "":
                                        target['policies'] = CommentedMap()
                                        target['policies']['backendAuth'] = CommentedMap()
                                        target['policies']['backendAuth']['key'] = apikey
                                    if host.startswith('https://'):
                                        target['policies'] = CommentedMap()
                                        target['policies']['backendTLS'] = {}    
                                    targets.append(target)
                    #bind -> listeners[0] -> routes[0] -> policies[0] -> apiKey -> keys ->key:apikey 
                    #                                                                     metadata: 
                    #                                                                       agentName:agentName
                    if  apikey_for_agent!=None and apikey_for_agent != "":
                        if 'policies' in route and len(route['policies']) > 0:
                            logger.info(f"route.policies: {route['policies']}")

                            # Initialize policies variable
                            policy = None

                            # Check the policies data type first
                            if isinstance(route['policies'], list) and len(route['policies']) > 0:
                                # If list, use the original logic
                                policy = route['policies'][0]
                            elif isinstance(route['policies'], dict):
                                # If dict, use directly
                                policy = route['policies']

                            if policy:
                                # Ensure apiKey config exists
                                if 'apiKey' not in policy:
                                    policy['apiKey'] = CommentedMap()
                                    policy['apiKey']['mode'] = 'optional'
                                    policy['apiKey']['keys'] = []
                                
                                if 'keys' in policy['apiKey']:
                                    keys = policy['apiKey']['keys']

                                    # Check whether the API key already exists
                                    key_exists = False
                                    for key_item in keys:
                                        if key_item.get('key') == apikey_for_agent:
                                            logger.info(f"API Key '{mask_secret(apikey_for_agent)}' already exists")
                                            key_exists = True
                                            # Update existing metadata
                                            if 'metadata' not in key_item:
                                                key_item['metadata'] = CommentedMap()
                                            key_item['metadata']['agentName'] = name
                                            break

                                    # Otherwise create a new API key entry
                                    if not key_exists:
                                        key = CommentedMap()
                                        key['key'] = apikey_for_agent
                                        key['metadata'] = CommentedMap()
                                        key['metadata']['agentName'] = name
                                        keys.append(key)
                                        logger.info(f"Added new API Key: {mask_secret(apikey_for_agent)} for agent: {name}")
                                else:
                                    # If there is no keys list, create one
                                    policy['apiKey']['keys'] = []
                                    key = CommentedMap()
                                    key['key'] = apikey_for_agent
                                    key['metadata'] = CommentedMap()
                                    key['metadata']['agentName'] = name
                                    policy['apiKey']['keys'].append(key)
                                    logger.info(f"Created keys list and added API Key: {mask_secret(apikey_for_agent)} for agent: {name}")
                            else:
                                # Cannot get policy object: create a new policies structure
                                logger.info("Cannot get policy object, creating new policies structure")
                                route['policies'] = CommentedMap()
                                policy = route['policies']

                                # Create apiKey config
                                policy['apiKey'] = CommentedMap()
                                policy['apiKey']['mode'] = 'optional'
                                policy['apiKey']['keys'] = []

                                # Add the new API key
                                key = CommentedMap()
                                key['key'] = apikey_for_agent
                                key['metadata'] = CommentedMap()
                                key['metadata']['agentName'] = name
                                policy['apiKey']['keys'].append(key)
                                logger.info(f"Created new policies with API Key: {mask_secret(apikey_for_agent)} for agent: {name}")
                        else:
                            # If policies does not exist, create the full policies structure
                            logger.info("policies not found, creating new policies structure")
                            route['policies'] = CommentedMap()
                            policy = route['policies']

                            # Create apiKey config
                            policy['apiKey'] = CommentedMap()
                            policy['apiKey']['mode'] = 'optional'
                            policy['apiKey']['keys'] = []

                            # Add the new API key
                            key = CommentedMap()
                            key['key'] = apikey_for_agent
                            key['metadata'] = CommentedMap()
                            key['metadata']['agentName'] = name
                            policy['apiKey']['keys'].append(key)
                            logger.info(f"Created new policies with API Key: {mask_secret(apikey_for_agent)} for agent: {name}")




    # Write back YAML
    zip_backup(yaml_file)
    _save_yaml(data, yaml_file)

    logger.info(f" --- config.yaml insert mcp:{name} OK --- \n")
    return True


def upsert_mcp_tool_target(item):
    """Add or update an MCP Tool target under top-level mcp.targets in config.yaml (streamable HTTP only).

    Target format:
        mcp:
          port: 3000
          targets:
            - name: '555'
              mcp:
                host: http://<host>:<port>/mcp
              policies:
                backendAuth:
                  key: xxx

    Rules:
        - Create the mcp section (port + targets) on first call when absent
        - Replace the entry in place when name exists; do not append a duplicate
        - host is written as the full URL (e.g. http://<host>:<port>/mcp), not split
        - Write policies.backendAuth.key when apikey is non-empty

    Args: item with name (required), host (required), apikey (optional, maps to backendAuth.key)
    Returns: True/False
    """
    name = (item.get('name') or '').strip()
    apikey = item.get('apikey') or ''
    address = (item.get('host') or '').strip()

    if not name:
        logger.info("ERR: Missing name")
        return False
    if not address:
        logger.info("ERR: Missing host")
        return False

    logger.info(f"upsert mcp tool target: name={name}, host={address}, "
          f"apikey={'***' if apikey else ''}")

    # Read YAML
    try:
        with open(yaml_file, "r", encoding="utf-8") as f:
            data = yaml.load(f) or CommentedMap()
    except FileNotFoundError:
        logger.info(f"ERR: {yaml_file} doesn't exist")
        return False

    # 1. Create the mcp section on first use: port + empty targets
    if not isinstance(data.get('mcp'), dict):
        logger.info(f"mcp section not found, creating with port={mcp_port}")
        data['mcp'] = CommentedMap()
        data['mcp']['port'] = int(mcp_port)

    mcp = data['mcp']

    if mcp.get('port') is None:
        mcp['port'] = int(mcp_port)

    if not isinstance(mcp.get('targets'), list):
        mcp['targets'] = CommentedSeq()

    targets = mcp['targets']

    # 2. Build the target entry: name + mcp.host + optional policies
    target = CommentedMap()
    target['name'] = name
    target['mcp'] = CommentedMap()
    target['mcp']['host'] = address

    if apikey:
        target['policies'] = CommentedMap()
        target['policies']['backendAuth'] = CommentedMap()
        target['policies']['backendAuth']['key'] = apikey

    # 3. Idempotent by name: replace in place if present, otherwise append
    for idx, existing in enumerate(targets):
        if isinstance(existing, dict) and existing.get('name') == name:
            logger.info(f"'{name}' already exists, updating target")
            targets[idx] = target
            break
    else:
        logger.info(f"'{name}' doesn't exist, appending target")
        targets.append(target)

    # 4. Write back YAML
    try:
        zip_backup(yaml_file)
        _save_yaml(data, yaml_file)
    except Exception as e:
        logger.info(f"ERR: write {yaml_file} failed: {e}")
        return False

    logger.info(f" --- config.yaml upsert mcp target:{name} OK --- \n")
    return True


def delete_mcp_tool_target(name):
    """Delete the target with the given name from top-level mcp.targets in config.yaml (idempotent).

    Idempotent semantics: a missing target (no mcp section / empty targets / name not found)
    is treated as a successful delete and returns True, so unregistration never gets stuck.
    Only real failures such as writing the file return False.

    Args: name - target name
    Returns: True/False
    """
    if not name:
        logger.info("ERR: Missing name")
        return False

    try:
        with open(yaml_file, "r", encoding="utf-8") as f:
            data = yaml.load(f) or CommentedMap()
    except FileNotFoundError:
        logger.info(f"ERR: {yaml_file} doesn't exist")
        return False

    mcp = data.get('mcp')
    if not isinstance(mcp, dict):
        logger.info(f"config.yaml mcp section doesn't exist, nothing to delete")
        return True

    targets = mcp.get('targets')
    if not isinstance(targets, list) or not targets:
        logger.info(f"config.yaml mcp.targets doesn't exist or is empty, nothing to delete")
        return True

    for idx, existing in enumerate(targets):
        if isinstance(existing, dict) and existing.get('name') == name:
            del targets[idx]
            try:
                zip_backup(yaml_file)
                _save_yaml(data, yaml_file)
            except Exception as e:
                logger.info(f"ERR: write {yaml_file} failed: {e}")
                return False
            logger.info(f" --- config.yaml delete mcp target:{name} OK --- \n")
            return True

    logger.info(f"'{name}' not found in mcp.targets, treat as success (idempotent)")
    return True


def delete_mcp_item(name):
    """
    Delete the MCP config from config.yaml
    Args: name - MCP name to delete (string)
    Returns: deletion success (bool)
    """

    # Read YAML
    try:
        with open(yaml_file, "r", encoding="utf-8") as f:
            data = yaml.load(f) or CommentedMap()
    except FileNotFoundError:
        logger.info(f"ERR: {yaml_file} doesn't exists")
        return False

    if parent_key not in data or not isinstance(data[parent_key], list):
        logger.info(f"ERR: config.yaml {parent_key} doesn't exists")
        return False


    # Iterate to find the matching item
    target_item = None
    # Record API keys to delete
    deleted_api_keys = [] 

    for bind in data['binds']:
        if bind['port'] == int(mcp_port):
            # Walk nested structure to update keys: bind -> listeners[0] -> routes[0] -> backends[0] -> mcp[0] -> targets
            if 'listeners' in bind and len(bind['listeners']) > 0:
                listener = bind['listeners'][0]
                if 'routes' in listener and len(listener['routes']) > 0:
                    route = listener['routes'][0]
                    # 1. Delete the MCP target config
                    if 'backends' in route and len(route['backends']) > 0:
                        backend = route['backends'][0]
                        if 'mcp' in backend and len(backend['mcp']) > 0:
                            mcp = backend['mcp']
                            if 'targets' in mcp :
                                targets = mcp['targets']
                                logger.info(f"targets: {targets}, type: {isinstance(targets, list)}, len: {len(targets)}")
                                if len(targets) > 0:
                                    for item in targets:
                                        if isinstance(item, dict) and item.get('name') == name:
                                            logger.info(f"find item: {item}")
                                            target_item = item
                                            targets.remove(target_item)
                                            break;
                                else:
                                    logger.info(f"ERR: targets is Null")
                    # 2. Delete the corresponding API keys
                    if 'policies' in route and route['policies']:
                        policies = route['policies']

                        # Check the policies data type
                        if isinstance(policies, list) and len(policies) > 0:
                            policy = policies[0]
                        elif isinstance(policies, dict):
                            policy = policies
                        else:
                            policy = None

                        # Find and delete API keys
                        if policy and 'apiKey' in policy and 'keys' in policy['apiKey']:
                            api_keys = policy['apiKey']['keys']
                            if isinstance(api_keys, list) and len(api_keys) > 0:
                                # Record indices to delete
                                indices_to_delete = []

                                for i, key_item in enumerate(api_keys):
                                    if isinstance(key_item, dict):
                                        # Check whether metadata.agentName matches
                                        if 'metadata' in key_item and isinstance(key_item['metadata'], dict):
                                            if key_item['metadata'].get('agentName') == name:
                                                indices_to_delete.append(i)
                                                deleted_api_keys.append(key_item.get('key', 'unknown'))

                                # Delete from back to front to avoid index shifts
                                for i in sorted(indices_to_delete, reverse=True):
                                    deleted_key = api_keys.pop(i)
                                    logger.info(f"Deleted API key: {deleted_key.get('key', 'unknown')} for agent: {name}")

    # Write back YAML
    file_backup(yaml_file)
    zip_backup(yaml_file)
    tar_backup(yaml_file)
    _save_yaml(data, yaml_file)

    if target_item is None:
        logger.info(f" --- config.yaml delete Fail. mcp:'{name}' not find --- \n")
        return False
    else:
        logger.info(f" --- config.yaml delete mcp:'{name}' OK --- \n")
        return True



def update_mcp_item(item):
    """
    Update MCP config in config.yaml
    Args: item - entry to update: port (required), host (required), apikey (optional)
    Returns: update success (bool)
    """

    name = host = apikey = ""
    dic = dict(item)

    if 'name' in dic.keys():
        name = dic['name']
    else:
        logger.info(f"ERR: Missing name")
        return False

    if 'host' in dic.keys():
        host = dic['host']
    else:
        logger.info(f"ERR: Missing host")
        return False

    if 'apikey' in dic.keys():
        apikey = dic['apikey']
        
    logger.info(f"name: {name}")
    logger.info(f"host: {host}")
    logger.info(f"apikey: {mask_secret(apikey)}")


    # Read YAML
    try:
        with open(yaml_file, "r", encoding="utf-8") as f:
            data = yaml.load(f) or CommentedMap()
    except FileNotFoundError:
        logger.info(f"ERR: {yaml_file} doesn't exist")
        return False

    if parent_key not in data or not isinstance(data[parent_key], list):
        logger.info(f"ERR: config.yaml {parent_key} doesn't exist or doesn't a list. \n")
        return False


    # Iterate to find the matching item
    target_item = None
    for bind in data['binds']:
        if bind['port'] == int(mcp_port):
            # Walk nested structure to update keys: bind -> listeners[0] -> routes[0] -> backends[0] -> mcp[0] -> targets
            if 'listeners' in bind and len(bind['listeners']) > 0:
                listener = bind['listeners'][0]
                if 'routes' in listener and len(listener['routes']) > 0:
                    route = listener['routes'][0]
                    if 'backends' in route and len(route['backends']) > 0:
                        backend = route['backends'][0]
                        if 'mcp' in backend and len(backend['mcp']) > 0:
                            mcp = backend['mcp']
                            if 'targets' in mcp :
                                targets = mcp['targets']
                                logger.info(f"targets: {targets}, type: {isinstance(targets, list)}, len: {len(targets)}")
                                if len(targets) > 0:
                                    for item in targets:
                                        if isinstance(item, dict) and item.get('name') == name:
                                            logger.info(f"find item: {item}")
                                            target_item = item
                                            item['mcp']['host'] = host
                                            break;
                                else:
                                    logger.info(f"ERR: targets is Null")

    # Write back YAML
    zip_backup(yaml_file)
    _save_yaml(data, yaml_file)


    if target_item is None:
        logger.info(f" --- config.yaml update Fail. mcp:'{name}' not find --- \n")
        return False
    else:
        logger.info(f" --- config.yaml update mcp:'{name}' OK --- \n")
        return True

def anp_gateway_name(port):
    """Key of the ANP gateway in the gateways map; port-based name guarantees uniqueness"""
    return f"port-{port}"


def anp_gateway_listener_ref(port):
    """Reference of a route in the gateways field; always includes the listener name (port-{port}/listen_{port}),
    compatible with single/multiple listeners and avoids ambiguity."""
    return f"{anp_gateway_name(port)}/listen_{port}"


def build_gateway_for_anp(port):
    """Build the gateway entry for a port in the gateways map (port + listeners only, no routes)"""
    gw = CommentedMap()
    gw["port"] = int(port)
    gw["listeners"] = CommentedSeq()
    listeners = CommentedMap()
    listeners["name"] = f"listen_{port}"
    listeners["protocol"] = "HTTP"
    gw["listeners"].append(listeners)
    return gw


def build_route_for_anp(port, host):
    """Build an ANP route in routes, referencing the gateway via the gateways field"""
    route = CommentedMap()
    route["hostnames"] = []
    route["matches"] = CommentedSeq()
    matches = CommentedMap()
    matches["path"] = CommentedMap()
    matches["path"]["pathPrefix"] = "/"
    route["matches"].append(matches)
    route["backends"] = CommentedSeq()
    backends = CommentedMap()
    backends["host"] = host
    route["backends"].append(backends)
    route["name"] = f"route_{port}"
    route["policies"] = CommentedMap()
    route["policies"]["anp"] = {}
    route["policies"]["cors"] = build_cors_policy()
    # Write the gateway's own ANP client DID into route-level trustedDids so the ANP backend trusts this gateway
    trusted_entry = CommentedMap()
    trusted_entry["did"] = gateway_anp_did()
    trusted_dids = CommentedSeq()
    trusted_dids.append(trusted_entry)
    route["policies"]["trustedDids"] = CommentedMap()
    route["policies"]["trustedDids"]["dids"] = trusted_dids
    # gateways references the gateway (format port-{port}/listen_{port}) and is placed at the end of the route;
    # confirmed with the Rust side: field order of gateways inside a route does not affect parsing (serde flatten buffers the map)
    route["gateways"] = CommentedSeq([anp_gateway_listener_ref(port)])
    return route

def insert_anp_item(item):
    """
    Insert new ANP config into config.yaml
    Args: item - entry: port (required), host (required), did (required)
    Returns: insertion success (bool)
    """

    name = port = host = did = ""
    dic = dict(item)

    if 'name' in dic.keys():
        name = dic['name']
    else:
        logger.info(f"ERR: Missing name")
        return False

    if 'port' in dic.keys():
        port = dic['port']
    else:
        logger.info(f"ERR: Missing port")
        return False

    if 'host' in dic.keys():
        host = dic['host']
    else:
        logger.info(f"ERR: Missing host")
        return False

    if 'did' in dic.keys():
        did = dic['did']
    else:
        logger.info(f"ERR: Missing did")
        return False

    logger.info(f"name: {name}")
    logger.info(f"port: {port}")
    logger.info(f"host: {host}")
    logger.info(f"did: {did}")

    # Read YAML
    try:
        with open(yaml_file, "r", encoding="utf-8") as f:
            data = yaml.load(f) or CommentedMap()
    except FileNotFoundError:
        logger.info(f"ERR: {yaml_file} doesn't exist")
        return False

    # Ensure top-level gateways / routes exist (new format)
    if 'gateways' not in data or not isinstance(data['gateways'], dict):
        data['gateways'] = CommentedMap()
    if 'routes' not in data or not isinstance(data['routes'], list):
        data['routes'] = CommentedSeq()

    # Dedup: check by port (gateway names use the port; an occupied port conflicts)
    gw_nm = anp_gateway_name(port)
    for g_name, g in data['gateways'].items():
        if isinstance(g, dict) and g.get('port') == int(port):
            logger.info(f"ERR: config.yaml insert Fail! port:{port} already exists. \n")
            return False

    # Add gateway (if the name does not exist yet)
    if gw_nm not in data['gateways']:
        data['gateways'][gw_nm] = build_gateway_for_anp(port)

    # Add route and reference the gateway via the gateways field
    data['routes'].append(build_route_for_anp(port, host))

    # Write to global trustedDids
    if 'config' not in data:
        data['config'] = CommentedMap()

    if 'trustedDids' not in data['config']:
        data['config']['trustedDids'] = CommentedSeq()

    # Check whether the DID already exists
    trusted_dids = data['config']['trustedDids']
    if did not in trusted_dids:
        trusted_dids.append(did)
        logger.info(f" --- Added DID '{did}' to global trustedDids ---")
    else:
        logger.info(f" --- DID '{did}' already exists in trustedDids, skipping ---")

    # Write back YAML
    zip_backup(yaml_file)
    _save_yaml(data, yaml_file)

    logger.info(f" --- config.yaml insert port:{port} OK --- \n")
    return True

def delete_anp_item(port, did):
    """
    Delete the ANP port config from config.yaml
    Args: port - port to delete (int)
    Returns: deletion success (bool)
    """

    # Read YAML
    try:
        with open(yaml_file, "r", encoding="utf-8") as f:
            data = yaml.load(f) or CommentedMap()
    except FileNotFoundError:
        logger.info(f"ERR: {yaml_file} doesn't exists")
        return False

    if 'gateways' not in data or not isinstance(data['gateways'], dict):
        logger.info(f"ERR: config.yaml gateways doesn't exists")
        return False

    if 'routes' not in data or not isinstance(data['routes'], list):
        logger.info(f"ERR: config.yaml routes doesn't exists")
        return False

    gw_nm = anp_gateway_name(port)
    gw_ref = anp_gateway_listener_ref(port)

    # Remove all routes attached to this gateway (for the given listener)
    remaining_routes = CommentedSeq()
    for r in data['routes']:
        if isinstance(r, dict) and gw_ref in (r.get('gateways') or []):
            continue  # Skip the route being deleted
        remaining_routes.append(r)
    data['routes'] = remaining_routes

    # If no route references the gateway anymore, delete the gateway too
    still_referenced = any(
        gw_ref in (r.get('gateways') or [])
        for r in data['routes'] if isinstance(r, dict)
    )
    if not still_referenced and gw_nm in data['gateways']:
        del data['gateways'][gw_nm]
        logger.info(f" --- Removed gateway '{gw_nm}' (no routes left) ---")

    # Remove the DID from global trustedDids (logic unchanged)
    if 'config' in data and 'trustedDids' in data['config']:
        trusted_dids = data['config']['trustedDids']
        if did in trusted_dids:
            trusted_dids.remove(did)
            logger.info(f" --- Removed DID '{did}' from global trustedDids ---")
        else:
            logger.info(f" --- DID '{did}' not found in trustedDids, skipping ---")
    else:
        logger.info(f" --- config.trustedDids not found, skipping DID removal ---")

    # Write back YAML
    zip_backup(yaml_file)
    _save_yaml(data, yaml_file)
    logger.info(f" --- config.yaml delete port:{port} OK --- \n")
    return True


