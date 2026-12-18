#!/usr/bin/env python3
# -*- coding: utf-8 -*-

import json
import yaml
import queue
import pymysql
import requests
import subprocess
import os
import re
import time
import logging
from concurrent.futures import ThreadPoolExecutor

# Prefer the libyaml C extension (about 10x faster); fall back to pure Python if unavailable.
try:
    _YamlLoader = yaml.CSafeLoader
    _YamlDumper = yaml.CSafeDumper
except AttributeError:
    _YamlLoader = yaml.SafeLoader
    _YamlDumper = yaml.SafeDumper
from pymysql import MySQLError
from flask import Blueprint, request, jsonify, Response
from init.agw_init_env import env_value
from typing import Dict, Any, Tuple, List, Optional
from urllib.parse import urlparse

logger = logging.getLogger(__name__)

# ====================== Cross-platform file lock ======================
try:
    import fcntl
    HAS_FCNTL = True
except ImportError:
    HAS_FCNTL = False
    try:
        import portalocker
        HAS_PORTALOCKER = True
    except ImportError:
        HAS_PORTALOCKER = False
        logger.warning("No file locking available (fcntl/portalocker), concurrency may cause issues")

def acquire_lock(lock_file, timeout=None):
    if timeout is None:
        timeout = CONFIG_LOCK_TIMEOUT
    end_time = time.time() + timeout
    while time.time() < end_time:
        try:
            fd = open(lock_file, 'w')
            if HAS_FCNTL:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                return fd
            elif HAS_PORTALOCKER:
                portalocker.lock(fd, portalocker.LOCK_EX)
                return fd
            else:
                return None
        except (IOError, OSError):
            time.sleep(0.1)
    return None

def release_lock(lock_fd):
    if lock_fd:
        if HAS_FCNTL:
            fcntl.flock(lock_fd, fcntl.LOCK_UN)
        elif HAS_PORTALOCKER:
            portalocker.unlock(lock_fd)
        lock_fd.close()

# ====================== Configuration ======================
from init.agw_init_db import db_config

DB_CONFIG = db_config()

# ====================== MySQL connection pool ======================
# With thousands of agents, opening a new connection per operation (TCP + auth handshake 5-50ms each) is a main bottleneck:
# page N+1 queries create thousands of connections and can exhaust MySQL max_connections.
# Lightweight in-process pool: reuse connections; close() returns to the pool instead of closing;
# ping on checkout reconnects dead connections; excess connections are closed when the pool is full.
_DB_POOL_IDLE_MAX = int(os.environ.get("DB_POOL_IDLE_MAX", "16"))
_db_pool = queue.LifoQueue(maxsize=_DB_POOL_IDLE_MAX)

class _PooledConnection:
    """Connection wrapper: close() returns to the pool, or closes when full. Other attrs delegate to the underlying connection."""
    __slots__ = ("_raw", "_pool", "_returned")

    def __init__(self, raw_conn, pool):
        self._raw = raw_conn
        self._pool = pool
        self._returned = False

    def __getattr__(self, name):
        return getattr(self._raw, name)

    def close(self):
        if self._returned:
            return
        self._returned = True
        try:
            self._pool.put_nowait(self._raw)
        except queue.Full:
            try:
                self._raw.close()
            except Exception:
                pass

def _get_conn() -> _PooledConnection:
    """Get a connection from the pool, or create one if idle pool is empty. Call close() when done."""
    try:
        raw = _db_pool.get_nowait()
    except queue.Empty:
        return _PooledConnection(pymysql.connect(**DB_CONFIG), _db_pool)
    try:
        raw.ping(reconnect=True)
        return _PooledConnection(raw, _db_pool)
    except Exception:
        try:
            raw.close()
        except Exception:
            pass
        return _PooledConnection(pymysql.connect(**DB_CONFIG), _db_pool)

CONFIG_YAML_PATH = os.environ.get("CONFIG_YAML_PATH", "/app/lib/agentgateway/config.yaml")
LOCK_FILE_PATH = CONFIG_YAML_PATH + ".lock"
# config file lock wait timeout (seconds). Authorize DELETE and POST each need a full "lock -> load ->
# clean -> dump" cycle; seconds per round with thousands of agents; too short a timeout returns 503.
CONFIG_LOCK_TIMEOUT = float(os.environ.get("CONFIG_LOCK_TIMEOUT", "30"))

def get_allowed_mcp_ports():
    ports_str = env_value("MCP_AGENT_PORT")
    if not ports_str:
        return None
    ports = []
    for part in ports_str.split(','):
        part = part.strip()
        if part.isdigit():
            ports.append(int(part))
    return ports if ports else None

# ====================== Locked config read/write ======================
def load_config_with_lock():
    lock_fd = acquire_lock(LOCK_FILE_PATH)
    try:
        with open(CONFIG_YAML_PATH, 'r', encoding='utf-8') as f:
            config = yaml.load(f, Loader=_YamlLoader)
            return config if isinstance(config, dict) else {}
    except (FileNotFoundError, yaml.YAMLError, IOError) as e:
        logger.warning(f"Failed to load config from {CONFIG_YAML_PATH}: {e}")
        return {}
    finally:
        if lock_fd:
            release_lock(lock_fd)

def _invalidate_mcp_tools_cache():
    """Invalidate the tool cache after config.yaml is written (defined later, resolved at runtime)."""
    try:
        _MCP_TOOLS_CACHE["data"] = None
        _MCP_TOOLS_CACHE["ts"] = 0
    except NameError:
        pass

def _dump_config_to_file(config):
    """Serialize config and persist: write a temp file in the same directory then atomically replace,
    avoiding a half-written config.yaml if the process crashes or the disk fills up."""
    t0 = time.perf_counter()
    content = yaml.dump(config, Dumper=_YamlDumper, allow_unicode=True, sort_keys=False)
    tmp_path = CONFIG_YAML_PATH + ".tmp"
    with open(tmp_path, 'w', encoding='utf-8') as f:
        f.write(content)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp_path, CONFIG_YAML_PATH)
    logger.info(f"[TIMING] config dump+atomic replace: {(time.perf_counter()-t0)*1000:.2f} ms")

def save_config_with_lock(config):
    if not isinstance(config, dict):
        logger.error("save_config_with_lock called with non-dict config, ignoring")
        return
    lock_fd = acquire_lock(LOCK_FILE_PATH)
    try:
        _dump_config_to_file(config)
        logger.info(f"Config saved to {CONFIG_YAML_PATH}")
        _invalidate_mcp_tools_cache()
    except IOError as e:
        logger.error(f"Error saving config: {e}")
    finally:
        if lock_fd:
            release_lock(lock_fd)

def load_config():
    return load_config_with_lock()

def save_config(config):
    save_config_with_lock(config)

def atomic_config_read():
    """Atomic read: acquire lock, read config, and keep the lock. Returns (config, lock_fd).
    Caller must call atomic_config_write() or release_lock() after modifying."""
    t0 = time.perf_counter()
    lock_fd = acquire_lock(LOCK_FILE_PATH)
    t_lock = time.perf_counter() - t0
    if lock_fd is None:
        raise RuntimeError("Could not acquire config lock for atomic read")
    logger.info(f"[TIMING] atomic_config_read lock acquire: {t_lock*1000:.2f} ms")
    try:
        t0 = time.perf_counter()
        with open(CONFIG_YAML_PATH, 'r', encoding='utf-8') as f:
            config = yaml.load(f, Loader=_YamlLoader)
        logger.info(f"[TIMING] atomic_config_read yaml load: {(time.perf_counter()-t0)*1000:.2f} ms")
        return (config if isinstance(config, dict) else {}), lock_fd
    except Exception:
        release_lock(lock_fd)
        raise

def atomic_config_write(config, lock_fd):
    """Atomic write: write config and release the lock."""
    try:
        if isinstance(config, dict):
            _dump_config_to_file(config)
            logger.info(f"Config saved to {CONFIG_YAML_PATH}")
            _invalidate_mcp_tools_cache()
    finally:
        if lock_fd:
            release_lock(lock_fd)

# ====================== New schema constants and helpers ======================
APIKEY_DEFAULT_LOCATION = {
    "header": {"name": "authorization", "prefix": "Bearer "}
}

def _resolve_file_or_inline(value):
    """In the new schema, backendAuth.key etc. are FileOrInline: either a string or {file: path}."""
    if value is None:
        return None
    if isinstance(value, str):
        return value
    if isinstance(value, dict):
        file_path = value.get('file')
        if file_path and os.path.isfile(file_path):
            try:
                with open(file_path, 'r', encoding='utf-8') as f:
                    return f.read().strip()
            except IOError as e:
                logger.warning(f"Failed to read secret file {file_path}: {e}")
                return None
    return None

def _strip_backticks(value):
    """Strip stray backticks from YAML/config values, e.g. `http://...` -> http://..."""
    if value and isinstance(value, str) and value.startswith('`') and value.endswith('`'):
        return value[1:-1]
    return value

def _get_port_for_route(config, route):
    """Resolve the actual listening port from the gateway route references."""
    gateways = route.get('gateways', [])
    if not gateways:
        return None
    gw_ref = gateways[0]
    if isinstance(gw_ref, str) and '/' in gw_ref:
        gw_name, _ = gw_ref.split('/', 1)
    else:
        gw_name = gw_ref
    gw = config.get('gateways', {}).get(gw_name)
    return gw.get('port') if gw else None

def _iter_routes(config):
    """Iterate the top-level routes list of the new schema."""
    return config.get('routes', [])

def _is_a2a_route(route):
    return bool(route.get('policies', {}).get('a2a'))

def _is_anp_route(route):
    return bool(route.get('policies', {}).get('anp'))

def _is_mcp_route(route):
    for backend in route.get('backends', []):
        if 'mcp' in backend:
            return True
    return False

def _get_route_backend_host(route):
    """Get the host of a route's host-type backend (backticks stripped)."""
    for backend in route.get('backends', []):
        host = backend.get('host')
        if host:
            return _strip_backticks(host)
    return None

def _iter_mcp_targets_in_route(route):
    """Yield all target dicts under mcp backends in routes."""
    for backend in route.get('backends', []):
        mcp_backend = backend.get('mcp')
        if not mcp_backend:
            continue
        for target in mcp_backend.get('targets', []):
            yield target

def _ensure_policies(container):
    """Ensure a container (route or mcp section) has a policies field."""
    if 'policies' not in container or container['policies'] is None:
        container['policies'] = {}
    return container['policies']

class RouteIndex:
    """Build an index over config routes/mcp section once for O(1) lookup during batch authorization.
    Replaces repeated full scans of routes at large scale (10k+ agents)."""
    def __init__(self, config):
        self.routes_by_host = {}       # backend_host -> [route, ...] (preserves order)
        self.route_by_port = {}        # port -> route (first wins, same semantics as get_route_by_port)
        self.container_by_target = {}  # target_name -> (container, port), top-level mcp takes precedence
        self.mcp_by_name = {}          # target_name -> [entry, ...]
        self.mcp_by_hostport = {}      # (hostname, port) -> [entry, ...]
        mcp_section = config.get('mcp')
        if mcp_section:
            mcp_port = mcp_section.get('port')
            for t in mcp_section.get('targets', []):
                name = t.get('name')
                if name and name not in self.container_by_target:
                    self.container_by_target[name] = (mcp_section, mcp_port)
        for route in _iter_routes(config):
            host = _get_route_backend_host(route)
            if host:
                self.routes_by_host.setdefault(host, []).append(route)
            route_port = _get_port_for_route(config, route)
            if route_port is not None and route_port not in self.route_by_port:
                self.route_by_port[route_port] = route
            if not _is_mcp_route(route):
                continue
            for t in _iter_mcp_targets_in_route(route):
                name = t.get('name')
                if name and name not in self.container_by_target:
                    self.container_by_target[name] = (route, route_port)
                hostname = None
                host_port = None
                netloc = None
                mcp_obj = t.get('mcp', {})
                if mcp_obj and mcp_obj.get('host'):
                    parsed = urlparse(_strip_backticks(mcp_obj['host']))
                    netloc = parsed.netloc or None
                    hostname = parsed.hostname
                    # Keep the original port (no default), matching find_mcp_target_by_host exact match
                    host_port = parsed.port
                entry = {"name": name, "route_port": route_port, "netloc": netloc,
                         "hostname": hostname, "host_port": host_port}
                if name:
                    self.mcp_by_name.setdefault(name, []).append(entry)
                if hostname:
                    self.mcp_by_hostport.setdefault((hostname, host_port), []).append(entry)

def _find_mcp_policy_container(config, target_name, idx=None):
    """Find the policy container for target_name. Returns (container_dict, port).
    The container may be the top-level mcp section or a route."""
    if idx is not None:
        return idx.container_by_target.get(target_name, (None, None))
    mcp_section = config.get('mcp')
    if mcp_section:
        for t in mcp_section.get('targets', []):
            if t.get('name') == target_name:
                return mcp_section, mcp_section.get('port')
    for route in _iter_routes(config):
        if not _is_mcp_route(route):
            continue
        for t in _iter_mcp_targets_in_route(route):
            if t.get('name') == target_name:
                return route, _get_port_for_route(config, route)
    return None, None

def _add_apikey_to_mcp_container(container, apikey, client_name):
    """Add a key to policies.apiKey of the top-level mcp section or a route."""
    policies = _ensure_policies(container)
    existing = policies.get('apiKey')
    new_entry = {"key": apikey, "metadata": {"agentName": client_name}}
    if existing is None:
        policies['apiKey'] = {"mode": "strict", "location": APIKEY_DEFAULT_LOCATION, "keys": [new_entry]}
    elif 'keys' in existing:
        if not any(k.get('metadata', {}).get('agentName') == client_name for k in existing['keys']):
            existing['keys'].append(new_entry)
    elif 'key' in existing:
        if existing['key'] != apikey:
            policies['apiKey'] = {"mode": "strict", "location": APIKEY_DEFAULT_LOCATION, "keys": [{"key": existing['key']}, new_entry]}
    else:
        return False
    return True

def _add_did_to_mcp_container(container, did, client_name):
    """Add a did to policies.trustedDids of the top-level mcp section or a route."""
    policies = _ensure_policies(container)
    trusted = policies.get('trustedDids')
    if trusted is None:
        trusted = {"dids": []}
        policies['trustedDids'] = trusted
    dids = trusted.get('dids', [])
    for existing in dids:
        if existing.get('did') == did:
            return True
    dids.append({"did": did, "metadata": {"agentName": client_name}})
    trusted['dids'] = dids
    return True

def find_mcp_target_by_name(config, target_name, idx=None):
    """Find a target by name in routes' mcp backends. Returns (port, target_name)."""
    logger.info(f"Finding MCP target by name: {target_name}")
    if idx is not None:
        entries = idx.mcp_by_name.get(target_name, [])
        if entries:
            e = entries[0]
            logger.info(f"Matched MCP target {target_name} on port {e['route_port']}")
            return e["route_port"], target_name
        logger.warning(f"No MCP target matched name {target_name}")
        return None, None
    for route in _iter_routes(config):
        if not _is_mcp_route(route):
            continue
        route_port = _get_port_for_route(config, route)
        for t in _iter_mcp_targets_in_route(route):
            logger.debug(f"Check route port={route_port}, target name={t.get('name')}")
            if t.get('name') == target_name:
                logger.info(f"Matched MCP target {target_name} on port {route_port}")
                return route_port, target_name
    logger.warning(f"No MCP target matched name {target_name}")
    return None, None

def parse_mcp_skill_name(instance_name):
    """Extract the skill name from a remote MCP instance name: dc2.mcp.report.instance-1 -> report."""
    marker = ".mcp."
    if not instance_name or marker not in instance_name:
        return None
    name_part = instance_name.split(marker, 1)[1]
    idx = name_part.rfind(".instance-")
    return name_part[:idx] if idx > 0 else None

# ====================== Database table initialization ======================
def ensure_auth_table():
    try:
        conn = _get_conn()
        cursor = conn.cursor()
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS agent_authorizations (
                id INT AUTO_INCREMENT PRIMARY KEY,
                client_name VARCHAR(255) NOT NULL,
                backend_type VARCHAR(50) NOT NULL,
                backend_name VARCHAR(255) NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_client (client_name),
                INDEX idx_client_type (client_name, backend_type)
            )
        """)
        conn.commit()
    except MySQLError as e:
        logger.warning(f"Could not create agent_authorizations table: {e}")
    finally:
        if 'cursor' in locals() and cursor:
            cursor.close()
        if 'conn' in locals() and conn:
            conn.close()

ensure_auth_table()

# ====================== Database operations ======================
def save_authorization(client_name: str, backend_type: str, backend_name: str):
    try:
        conn = _get_conn()
        cursor = conn.cursor()
        cursor.execute(
            "INSERT INTO agent_authorizations (client_name, backend_type, backend_name) VALUES (%s, %s, %s)",
            (client_name, backend_type, backend_name)
        )
        conn.commit()
    except MySQLError as e:
        logger.error(f"Failed to save authorization: {e}")
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()

def batch_save_authorizations(records: List[Tuple[str, str, str]]):
    """Bulk insert authorization records for large grant batches."""
    if not records:
        return
    try:
        conn = _get_conn()
        cursor = conn.cursor()
        cursor.executemany(
            "INSERT INTO agent_authorizations (client_name, backend_type, backend_name) VALUES (%s, %s, %s)",
            records
        )
        conn.commit()
        logger.info(f"Batch saved {len(records)} authorization records")
    except MySQLError as e:
        logger.error(f"Failed to batch save authorizations: {e}")
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()

def delete_authorizations_by_type(client_name: str, backend_type: str = None):
    conn = None
    cursor = None
    try:
        conn = _get_conn()
        cursor = conn.cursor()
        if backend_type:
            cursor.execute("DELETE FROM agent_authorizations WHERE client_name = %s AND backend_type = %s",
                           (client_name, backend_type))
        else:
            cursor.execute("DELETE FROM agent_authorizations WHERE client_name = %s", (client_name,))
        conn.commit()
        logger.info(f"[auth-clean] delete_authorizations_by_type client_name '{client_name}' matched {cursor.rowcount} rows")
    except MySQLError as e:
        logger.error(f"Failed to delete authorizations for {client_name}: {e}")
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()

def batch_delete_authorizations_by_type(records: List[Tuple[str, Optional[str]]]):
    """Bulk delete authorization records in one transaction. records: [(client_name, backend_type or None), ...],
    backend_type None means delete all types for that client."""
    if not records:
        return
    names_all = [r[0] for r in records if r[1] is None]
    typed = [(r[0], r[1]) for r in records if r[1] is not None]
    conn = None
    cursor = None
    try:
        conn = _get_conn()
        cursor = conn.cursor()
        if names_all:
            cursor.executemany(
                "DELETE FROM agent_authorizations WHERE client_name = %s",
                [(n,) for n in names_all])
        if typed:
            cursor.executemany(
                "DELETE FROM agent_authorizations WHERE client_name = %s AND backend_type = %s",
                typed)
        conn.commit()
        logger.info(f"Batch deleted authorizations for {len(records)} client/type records")
    except MySQLError as e:
        logger.error(f"Failed to batch delete authorizations: {e}")
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()

def get_authorizations(client_name: str, backend_type: str = None) -> List[Dict]:
    result = []
    try:
        conn = _get_conn()
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)
        if backend_type:
            cursor.execute("""
                SELECT backend_type, backend_name, MAX(created_at) as created_at
                FROM agent_authorizations
                WHERE client_name = %s AND backend_type = %s
                GROUP BY backend_type, backend_name
                ORDER BY created_at DESC
            """, (client_name, backend_type))
        else:
            cursor.execute("""
                SELECT backend_type, backend_name, MAX(created_at) as created_at
                FROM agent_authorizations
                WHERE client_name = %s
                GROUP BY backend_type, backend_name
                ORDER BY created_at DESC
            """, (client_name,))
        result = cursor.fetchall()
    except MySQLError as e:
        logger.error(f"Failed to get authorizations: {e}")
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()
    return result

def get_agent_counts() -> Dict[str, int]:
    counts = {"a2a_count": 0, "mcp_count": 0, "anp_count": 0, "remote_mcp_count": 0}
    conn = None
    cursor = None
    try:
        conn = _get_conn()
        cursor = conn.cursor()
        cursor.execute("SELECT COUNT(*) FROM agent_resource")
        counts["a2a_count"] = cursor.fetchone()[0]
        cursor.execute("SELECT COUNT(*) FROM mcp_resource")
        counts["mcp_count"] = cursor.fetchone()[0]
        try:
            cursor.execute("SELECT COUNT(*) FROM anp_resource")
            counts["anp_count"] = cursor.fetchone()[0]
        except MySQLError:
            counts["anp_count"] = 0
    except MySQLError as e:
        logger.error(f"Count error: {e}")
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()
    return counts

# ====================== Agent queries (database only) ======================
# Short-TTL cache for the agents list: the same list is fetched dozens/hundreds of times while a page is open
# (/agents, /backends/*, /agents/<id>/authorizations all call get_all_agents);
# at thousands of agents each full table scan is costly. Reuse the cache within TTL;
# invalidate proactively after /register/* succeed in agw_reg_endpoint.
_AGENTS_CACHE = {"ts": 0.0, "data": None}
_AGENTS_CACHE_TTL = float(os.environ.get("AGENTS_CACHE_TTL", "5"))

def _invalidate_agents_cache():
    """Invalidate the agents list cache (call after register/unregister/update)."""
    _AGENTS_CACHE["data"] = None
    _AGENTS_CACHE["ts"] = 0.0

def get_all_agents():
    now = time.time()
    cached = _AGENTS_CACHE["data"]
    if cached is not None and now - _AGENTS_CACHE["ts"] < _AGENTS_CACHE_TTL:
        return list(cached)

    result = []
    conn = None
    cursor = None
    db_ok = False
    try:
        conn = _get_conn()
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)
        cursor.execute("SELECT name, url, apikey_token FROM agent_resource")
        for row in cursor.fetchall():
            result.append({
                "type": "a2a_agent",
                "name": row['name'].strip(),
                "url": row['url'],
                "credential": row['apikey_token']
            })
        cursor.execute("SELECT name, url, apikey_token FROM mcp_resource")
        for row in cursor.fetchall():
            result.append({
                "type": "mcp_agent",
                "name": row['name'].strip(),
                "url": row['url'],
                "credential": row['apikey_token']
            })
        try:
            cursor.execute("SELECT name, url, did FROM anp_resource")
            for row in cursor.fetchall():
                result.append({
                    "type": "anp_agent",
                    "name": row['name'].strip(),
                    "url": row['url'],
                    "credential": row['did']
                })
        except MySQLError as e:
            if "doesn't exist" in str(e).lower():
                logger.warning("anp_resource table not found, ANP agents ignored")
            else:
                logger.error(f"Error querying anp_resource: {e}")
        db_ok = True
    except MySQLError as e:
        logger.error(f"Database error: {e}")
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()

    seen = set()
    unique = []
    for agent in result:
        key = (agent['type'], agent['name'])
        if key not in seen:
            seen.add(key)
            unique.append(agent)
    # Only cache when the DB query succeeded, to avoid caching an error state (empty list)
    if db_ok:
        _AGENTS_CACHE["data"] = list(unique)
        _AGENTS_CACHE["ts"] = time.time()
    return unique

def build_agent_lookup(agents: List[Dict]) -> Dict[str, Dict]:
    """Build an index name/url -> agent for O(1) lookups in batch paths.
    Can be passed as the agents arg to get_agent_by_client_id/get_self_route_identifier etc."""
    lookup = {}
    for agent in agents:
        lookup.setdefault(agent['name'], agent)
        url = agent.get('url')
        if url:
            lookup.setdefault(url, agent)
    return lookup

def get_agent_by_client_id(client_id: str, agents=None):
    if agents is None:
        agents = get_all_agents()
    if isinstance(agents, dict):
        agent = agents.get(client_id.strip()) or agents.get(client_id)
        if agent:
            return agent['name'], agent['credential'], agent['type'], agent['url']
        return None, None, None, None
    for agent in agents:
        if agent['name'] == client_id.strip() or agent['url'] == client_id:
            return agent['name'], agent['credential'], agent['type'], agent['url']
    return None, None, None, None

# ====================== Client self backend identifier ======================
def get_self_route_identifier(client_name: str, agents: List[Dict] = None, config: Dict = None, idx: 'RouteIndex' = None) -> Optional[str]:
    """Return the unique identifier of the client's own backend route: host:port or bound port."""
    if agents is None:
        agents = get_all_agents()
    _, _, client_type, client_url = get_agent_by_client_id(client_name, agents=agents)
    if not client_url:
        return None

    if client_type in ("a2a_agent", "anp_agent"):
        parsed = urlparse(client_url)
        return parsed.netloc

    elif client_type == "mcp_agent":
        if client_url.startswith("http://") or client_url.startswith("https://"):
            parsed = urlparse(client_url)
            return parsed.netloc
        elif client_url.startswith("mcp://"):
            parts = client_url.split("/")
            if len(parts) >= 3:
                port = parts[2]
                target_name = parts[3] if len(parts) > 3 else None
                if target_name:
                    if idx is not None:
                        for e in idx.mcp_by_name.get(target_name, []):
                            if str(e["route_port"]) == port and e.get("netloc"):
                                return e["netloc"]
                        return None
                    if config is None:
                        config = load_config()
                    for route in _iter_routes(config):
                        if not _is_mcp_route(route):
                            continue
                        route_port = _get_port_for_route(config, route)
                        if str(route_port) == port:
                            for t in _iter_mcp_targets_in_route(route):
                                if t.get('name') == target_name:
                                    mcp_obj = t.get('mcp', {})
                                    if mcp_obj and mcp_obj.get('host'):
                                        parsed = urlparse(_strip_backticks(mcp_obj['host']))
                                        return parsed.netloc
    return None

def check_is_self_route(route, client_name: str, agents: List[Dict] = None, config: Dict = None) -> bool:
    """Check whether the current route is the client's own backend"""
    if agents is None:
        agents = get_all_agents()
    self_id = get_self_route_identifier(client_name, agents=agents, config=config)
    if not self_id:
        return False

    # 1. Plain HTTP/HTTPS backend (host field)
    backend_host = _get_route_backend_host(route)
    if backend_host and backend_host == self_id:
        return True

    # 2. MCP backend (mcp.targets[].mcp.host)
    for t in _iter_mcp_targets_in_route(route):
        mcp_obj = t.get('mcp', {})
        if mcp_obj and mcp_obj.get('host'):
            parsed = urlparse(_strip_backticks(mcp_obj['host']))
            if parsed.netloc == self_id:
                return True
    return False

# ====================== YAML route helpers (new schema) ======================
def get_route_by_backend_host(config, host):
    for route in _iter_routes(config):
        if _get_route_backend_host(route) == host:
            return route
    return None

def find_mcp_target_by_host(config, mcp_host, idx=None):
    allowed_ports = get_allowed_mcp_ports()
    mcp_host = _strip_backticks(mcp_host)
    logger.info(f"Finding MCP target by host: {mcp_host}, allowed_ports={allowed_ports}")
    if mcp_host.startswith("http://") or mcp_host.startswith("https://"):
        parsed = urlparse(mcp_host)
        host = parsed.hostname
        port = parsed.port
        if port is None:
            port = 443 if parsed.scheme == 'https' else 80
        logger.info(f"Parsed target host={host}, port={port}")
        if idx is not None:
            # Index uses the target's original port (no default); queried ports get a default,
            # preserving the exact comparison semantics of the old scan (parsed_mcp.port == port)
            for e in idx.mcp_by_hostport.get((host, port), []):
                if allowed_ports is not None and e["route_port"] not in allowed_ports:
                    continue
                logger.info(f"Matched MCP target {e['name']} on port {e['route_port']}")
                return e["route_port"], e["name"]
            logger.warning(f"No MCP target matched URL {mcp_host}")
            return None, None
        for route in _iter_routes(config):
            if not _is_mcp_route(route):
                continue
            route_port = _get_port_for_route(config, route)
            if allowed_ports is not None and route_port not in allowed_ports:
                continue
            for t in _iter_mcp_targets_in_route(route):
                mcp_obj = t.get('mcp', {})
                if mcp_obj and mcp_obj.get('host'):
                    mcp_host_url = _strip_backticks(mcp_obj['host'])
                    parsed_mcp = urlparse(mcp_host_url)
                    logger.debug(f"Check route port={route_port}, target={t.get('name')}, host={parsed_mcp.hostname}, port={parsed_mcp.port}")
                    if parsed_mcp.hostname == host and parsed_mcp.port == port:
                        logger.info(f"Matched MCP target {t['name']} on port {route_port}")
                        return route_port, t['name']
        logger.warning(f"No MCP target matched URL {mcp_host}")
        return None, None

    if mcp_host.startswith("mcp://"):
        parts = mcp_host.split("/")
        if len(parts) >= 3:
            try:
                port = int(parts[2])
                target_name = parts[3] if len(parts) > 3 else None
            except (ValueError, IndexError):
                port = None
                target_name = None
            if port and target_name:
                if idx is not None:
                    for e in idx.mcp_by_name.get(target_name, []):
                        if e["route_port"] != port:
                            continue
                        if allowed_ports is not None and e["route_port"] not in allowed_ports:
                            continue
                        logger.info(f"Matched MCP target {target_name} on port {port}")
                        return port, target_name
                else:
                    for route in _iter_routes(config):
                        if not _is_mcp_route(route):
                            continue
                        route_port = _get_port_for_route(config, route)
                        if allowed_ports is not None and route_port not in allowed_ports:
                            continue
                        if route_port == port:
                            for t in _iter_mcp_targets_in_route(route):
                                if t.get('name') == target_name:
                                    logger.info(f"Matched MCP target {target_name} on port {port}")
                                    return port, target_name
        logger.warning(f"No MCP target matched mcp:// URL {mcp_host}")
        return None, None
    logger.warning(f"Unsupported MCP host format: {mcp_host}")
    return None, None

def get_route_by_port(config, port, idx=None):
    if idx is not None:
        return idx.route_by_port.get(port)
    for route in _iter_routes(config):
        if _get_port_for_route(config, route) == port:
            return route
    return None

def get_routes_by_backend_host(config, host, idx=None):
    if idx is not None:
        return list(idx.routes_by_host.get(host, []))
    routes = []
    for route in _iter_routes(config):
        if _get_route_backend_host(route) == host:
            routes.append(route)
    return routes

# ====================== Tool name -> target mapping (new schema: top-level mcp) ======================
def get_target_by_tool_name(tool_name: str, config: Dict = None):
    if config is None:
        config = load_config()
    mcp_section = config.get('mcp', {})
    # First try tool_name as a target name match
    for t in mcp_section.get('targets', []):
        if t.get('name') == tool_name:
            logger.info(f"Tool '{tool_name}' matched target name directly")
            return tool_name, mcp_section.get('port')
    # Otherwise query the tool discovery API
    for tool in get_all_mcp_tools(config=config):
        if tool["tool_name"] == tool_name:
            return tool["target_name"], tool["port"]
    logger.warning(f"Tool '{tool_name}' not found in any MCP target")
    return None, None

# ====================== Fine-grained authorization ======================
def add_apikey_to_backend_route(config: Dict, host: str, apikey: str, client_name: str, idx=None, mode: str = "strict") -> bool:
    """Write the client API key into policies.apiKey.keys of the host backend route.

    mode:
        - "strict": every request must carry a valid API key (used by A2A backend routes).
        - "optional": only validate keys that are present; skip when missing (used by ANP backend routes)
            so native DIDWba ANP access on the same route is unaffected."""
    candidate_routes = get_routes_by_backend_host(config, host, idx=idx)
    if not candidate_routes:
        logger.error(f"No route for backend {host} found")
        return False

    selected_route = None
    for route in candidate_routes:
        is_wellknown = False
        for match in route.get('matches', []):
            path = match.get('path', {})
            if path.get('pathPrefix') == '/.well-known/':
                is_wellknown = True
                break
        if not is_wellknown:
            selected_route = route
            break
    if selected_route is None:
        selected_route = candidate_routes[0]

    policies = selected_route.get('policies')
    if policies is None:
        policies = {}
        selected_route['policies'] = policies
    existing = policies.get('apiKey')
    new_entry = {"key": apikey, "metadata": {"agentName": client_name.strip()}}
    if existing is None:
        policies['apiKey'] = {"mode": mode, "location": APIKEY_DEFAULT_LOCATION, "keys": [new_entry]}
    elif 'keys' in existing:
        if not any(k.get('metadata', {}).get('agentName') == client_name for k in existing['keys']):
            existing['keys'].append(new_entry)
    elif 'key' in existing:
        if existing['key'] != apikey:
            policies['apiKey'] = {"mode": mode, "location": APIKEY_DEFAULT_LOCATION, "keys": [{"key": existing['key']}, new_entry]}
    else:
        return False
    return True

def add_apikey_to_mcp_route(config: Dict, port: int, apikey: str, client_name: str, idx=None) -> bool:
    route = get_route_by_port(config, port, idx=idx)
    if route is None:
        logger.error(f"No route found for port {port}")
        return False
    return _add_apikey_to_mcp_container(route, apikey, client_name)

def add_did_to_backend_route(config: Dict, host: str, did: str, client_name: str, idx=None) -> bool:
    candidate_routes = get_routes_by_backend_host(config, host, idx=idx)
    if not candidate_routes:
        logger.error(f"No route for backend {host} found")
        return False

    selected_route = None
    for route in candidate_routes:
        is_wellknown = False
        for match in route.get('matches', []):
            if match.get('path', {}).get('pathPrefix') == '/.well-known/':
                is_wellknown = True
                break
        if not is_wellknown:
            selected_route = route
            break
    if selected_route is None:
        selected_route = candidate_routes[0]

    policies = selected_route.get('policies')
    if policies is None:
        policies = {}
        selected_route['policies'] = policies
    trusted = policies.get('trustedDids')
    if trusted is None:
        trusted = {"dids": []}
        policies['trustedDids'] = trusted
    dids = trusted.get('dids', [])
    for existing in dids:
        if existing.get('did') == did:
            return True
    dids.append({"did": did, "metadata": {"agentName": client_name.strip()}})
    trusted['dids'] = dids
    return True

def add_did_to_mcp_route(config: Dict, port: int, did: str, client_name: str, idx=None) -> bool:
    route = get_route_by_port(config, port, idx=idx)
    if route is None:
        return False
    return _add_did_to_mcp_container(route, did, client_name)

def update_mcp_authorization_rule_for_agent(config: Dict, port: int, client_name: str, mcp_target_names: list, idx=None) -> bool:
    route = get_route_by_port(config, port, idx=idx)
    if route is None:
        return False
    policies = route.get('policies')
    if policies is None:
        policies = {}
        route['policies'] = policies
    mcp_auth = policies.get('mcpAuthorization')
    if mcp_auth is None:
        mcp_auth = {}
        policies['mcpAuthorization'] = mcp_auth
    rules = mcp_auth.get('rules', [])
    if not isinstance(rules, list):
        rules = []
    targets_str = "', '".join(mcp_target_names)
    new_rule = f"apiKey.agentName == '{client_name}' && mcp.tool.target in ['{targets_str}']"
    updated = False
    for i, rule in enumerate(rules):
        if rule.startswith(f"apiKey.agentName == '{client_name}'") and "mcp.tool.target" in rule:
            match = re.search(r"in \[(.*?)\]", rule)
            if match:
                existing_targets = [t.strip().strip("'") for t in match.group(1).split(',')]
                merged = list(set(existing_targets + mcp_target_names))
                merged_str = "', '".join(merged)
                rules[i] = f"apiKey.agentName == '{client_name}' && mcp.tool.target in ['{merged_str}']"
                updated = True
            break
    if not updated:
        rules.append(new_rule)
    mcp_auth['rules'] = rules
    return True

def update_mcp_authorization_rule_for_mcp_tool_apikey(config: Dict, target_name: str, client_name: str, apikey: str, tool_names: list, exclude_ports: list = None, idx=None) -> bool:
    if exclude_ports is None:
        exclude_ports = []
    container, port = _find_mcp_policy_container(config, target_name, idx=idx)
    if container is None:
        logger.error(f"MCP target {target_name} not found in config.yaml")
        return False
    logger.info(f"Found target {target_name} on port {port}")

    if container is config.get('mcp'):
        if not _add_apikey_to_mcp_container(container, apikey, client_name):
            logger.error(f"Failed to add apiKey to top-level MCP section")
            return False
    else:
        if not add_apikey_to_mcp_route(config, port, apikey, client_name, idx=idx):
            logger.error(f"Failed to add apiKey to MCP route on port {port}")
            return False

    policies = _ensure_policies(container)
    mcp_auth = policies.get('mcpAuthorization')
    if mcp_auth is None:
        mcp_auth = {}
        policies['mcpAuthorization'] = mcp_auth
    rules = mcp_auth.get('rules', [])
    if not isinstance(rules, list):
        rules = []
    tools_str = "', '".join(tool_names)
    new_rule = f"apiKey.agentName == '{client_name}' && mcp.tool.name in ['{tools_str}']"
    updated = False
    for i, rule in enumerate(rules):
        if rule.startswith(f"apiKey.agentName == '{client_name}'") and "mcp.tool.name" in rule:
            match = re.search(r"in \[(.*?)\]", rule)
            if match:
                existing_tools = [t.strip().strip("'") for t in match.group(1).split(',')]
                merged = list(set(existing_tools + tool_names))
                merged_str = "', '".join(merged)
                rules[i] = f"apiKey.agentName == '{client_name}' && mcp.tool.name in ['{merged_str}']"
                updated = True
                logger.info(f"Updated existing rule for {client_name}: {rules[i]}")
            break
    if not updated:
        rules.append(new_rule)
        logger.info(f"Added new rule for {client_name}: {new_rule}")
    mcp_auth['rules'] = rules
    return True

def update_mcp_authorization_rule_for_mcp_tool_did(config: Dict, target_name: str, did: str, client_name: str, tool_names: list, exclude_ports: list = None, idx=None) -> bool:
    if exclude_ports is None:
        exclude_ports = []
    container, port = _find_mcp_policy_container(config, target_name, idx=idx)
    if container is None:
        logger.error(f"MCP target {target_name} not found in non-excluded ports")
        return False

    if container is config.get('mcp'):
        if not _add_did_to_mcp_container(container, did, client_name):
            return False
    else:
        if not add_did_to_mcp_route(config, port, did, client_name, idx=idx):
            return False

    policies = _ensure_policies(container)
    mcp_auth = policies.get('mcpAuthorization')
    if mcp_auth is None:
        mcp_auth = {}
        policies['mcpAuthorization'] = mcp_auth
    rules = mcp_auth.get('rules', [])
    if not isinstance(rules, list):
        rules = []
    tools_str = "', '".join(tool_names)
    new_rule = f"trustedDids.did == '{did}' && mcp.tool.name in ['{tools_str}']"
    updated = False
    for i, rule in enumerate(rules):
        if rule.startswith(f"trustedDids.did == '{did}'") and "mcp.tool.name" in rule:
            match = re.search(r"in \[(.*?)\]", rule)
            if match:
                existing_tools = [t.strip().strip("'") for t in match.group(1).split(',')]
                merged = list(set(existing_tools + tool_names))
                merged_str = "', '".join(merged)
                rules[i] = f"trustedDids.did == '{did}' && mcp.tool.name in ['{merged_str}']"
                updated = True
            break
    if not updated:
        rules.append(new_rule)
    mcp_auth['rules'] = rules
    return True

# ====================== Unified cleanup: remove outbound grants, keep own default credentials ======================
def _clean_policies_for_client(policies: Dict, client_name: str, is_self: bool, route_host: Optional[str],
                               self_credential: Optional[str], backend_type: Optional[str] = None) -> bool:
    """Remove authorization entries belonging to a client from one policies dict. Returns whether modified.
    backend_type: 'agent' only cleans agent rules (mcp.tool.target); 'tool' only tool rules (mcp.tool.name);
                                None cleans all."""
    modified = False

    # Mark for top-level mcp section (tool grants clean only top-level mcp apiKey)
    is_top_level_mcp = isinstance(route_host, str) and route_host.startswith("mcp:")

    def _should_clean_apikey():
        if backend_type is None:
            return True
        if backend_type == "agent":
            # Agent grants clean only apiKey in non-top-level mcp containers (a2a/mcp agent backends)
            return not is_top_level_mcp
        if backend_type == "tool":
            # Tool grants clean only apiKey in the top-level mcp section
            return is_top_level_mcp
        return True

    def _should_clean_rule(rule: str) -> bool:
        if backend_type is None:
            return True
        if backend_type == "agent":
            # Agent grant rules use mcp.tool.target
            return "mcp.tool.target" in rule
        if backend_type == "tool":
            # Tool grant rules use mcp.tool.name
            return "mcp.tool.name" in rule
        return True

    # apiKey entries
    if _should_clean_apikey():
        api_key_cfg = policies.get('apiKey')
        if api_key_cfg and 'keys' in api_key_cfg:
            original_len = len(api_key_cfg['keys'])
            new_keys = []
            for k in api_key_cfg['keys']:
                if k.get('metadata', {}).get('agentName') == client_name:
                    if is_self:
                        new_keys.append(k)
                        logger.info(f"Preserved self apiKey for {client_name} in own route (host: {route_host})")
                    else:
                        modified = True
                        logger.info(f"Removed apiKey entry for {client_name} from route host {route_host}")
                else:
                    new_keys.append(k)
            api_key_cfg['keys'] = new_keys
            if len(new_keys) < original_len:
                modified = True

    # trustedDids entries (only agent type uses trustedDids)
    if backend_type is None or backend_type == "agent":
        trusted_cfg = policies.get('trustedDids')
        if trusted_cfg and 'dids' in trusted_cfg:
            original_len = len(trusted_cfg['dids'])
            new_dids = []
            for d in trusted_cfg['dids']:
                if d.get('metadata', {}).get('agentName') == client_name:
                    if is_self:
                        new_dids.append(d)
                        logger.info(f"Preserved self trustedDids for {client_name} in own route (host: {route_host})")
                    else:
                        modified = True
                        logger.info(f"Removed trustedDids entry for {client_name} from route host {route_host}")
                else:
                    new_dids.append(d)
            trusted_cfg['dids'] = new_dids
            if len(new_dids) < original_len:
                modified = True

    # mcpAuthorization rules
    mcp_auth = policies.get('mcpAuthorization')
    if mcp_auth and 'rules' in mcp_auth:
        rules = mcp_auth['rules']
        new_rules = []
        for rule in rules:
            if rule.startswith(f"apiKey.agentName == '{client_name}'"):
                if is_self:
                    new_rules.append(rule)
                    logger.info(f"Preserved self apiKey rule for {client_name} in own route")
                elif _should_clean_rule(rule):
                    modified = True
                    logger.info(f"Removed mcpAuthorization rule for {client_name} from route {route_host}: {rule}")
                else:
                    new_rules.append(rule)
            elif self_credential and rule.startswith(f"trustedDids.did == '{self_credential}'"):
                if is_self:
                    new_rules.append(rule)
                    logger.info(f"Preserved self trustedDids rule for {client_name} in own route")
                else:
                    modified = True
                    logger.info(f"Removed mcpAuthorization rule for {client_name} (did) from route {route_host}: {rule}")
            else:
                new_rules.append(rule)
        mcp_auth['rules'] = new_rules
        if len(new_rules) < len(rules):
            modified = True

    return modified

def clean_client_authorizations(config: Dict, client_name: str, self_credential: str = None,
                                agents: List[Dict] = None, backend_type: Optional[str] = None):
    """
    Clean authorization config for the given client (for replace-style grants or revoke):
    - Remove apiKey entries granted by this client to other backends (metadata.agentName == client_name and not its own backend)
    - Remove mcpAuthorization rules granted by this client (apiKey.agentName == client_name and not its own backend)
    - Remove trustedDids entries granted by this client (metadata.agentName == client_name and not its own backend)
    - Remove trustedDids.did based mcpAuthorization rules (when self_credential is provided)
    - Keep all the above entries on the client's own backend (default credentials)
    backend_type: 'agent' cleans agent grants only, 'tool' tool grants only, None cleans all.
    """
    # Delegate to batch implementation: query DB once, compute self identifier once, scan routes once
    return clean_clients_authorizations(config, [(client_name, self_credential)],
                                        agents=agents, backend_type=backend_type)


# ====================== Batch cleanup: multiple clients in one pass ======================
_RULE_AGENT_RE = re.compile(r"^apiKey\.agentName == '([^']+)'")
_RULE_DID_RE = re.compile(r"^trustedDids\.did == '([^']+)'")

def _route_host_set(route) -> set:
    """Return all host identifiers associated with a route (backend host + netloc of each mcp target)."""
    hosts = set()
    backend_host = _get_route_backend_host(route)
    if backend_host:
        hosts.add(backend_host)
    for t in _iter_mcp_targets_in_route(route):
        mcp_obj = t.get('mcp', {})
        if mcp_obj and mcp_obj.get('host'):
            hosts.add(urlparse(_strip_backticks(mcp_obj['host'])).netloc)
    return hosts

def _clean_policies_for_clients(policies: Dict, info_map: Dict, cred_to_name: Dict,
                                route_hosts: set, route_host: Optional[str],
                                backend_type: Optional[str] = None) -> bool:
    """Clean grants for multiple clients in one policies pass.
    info_map: {client_name: {"self_id": ..., "self_credential": ...}}
    cred_to_name: {self_credential: client_name}, used to reverse-lookup trustedDids.did rules.
    is_self test: the client's self_id is in the current route's route_hosts."""
    modified = False
    is_top_level_mcp = isinstance(route_host, str) and route_host.startswith("mcp:")

    def _is_self(name):
        self_id = info_map[name].get("self_id")
        return bool(self_id) and self_id in route_hosts

    def _should_clean_apikey():
        if backend_type is None:
            return True
        if backend_type == "agent":
            return not is_top_level_mcp
        if backend_type == "tool":
            return is_top_level_mcp
        return True

    def _should_clean_rule(rule: str) -> bool:
        if backend_type is None:
            return True
        if backend_type == "agent":
            return "mcp.tool.target" in rule
        if backend_type == "tool":
            return "mcp.tool.name" in rule
        return True

    # apiKey entries
    if _should_clean_apikey():
        api_key_cfg = policies.get('apiKey')
        if api_key_cfg and 'keys' in api_key_cfg:
            original_len = len(api_key_cfg['keys'])
            new_keys = []
            for k in api_key_cfg['keys']:
                name = k.get('metadata', {}).get('agentName')
                if name in info_map and not _is_self(name):
                    modified = True
                    logger.info(f"Removed apiKey entry for {name} from route host {route_host}")
                else:
                    new_keys.append(k)
            api_key_cfg['keys'] = new_keys
            if len(new_keys) < original_len:
                modified = True

    # trustedDids entries (only agent type uses trustedDids)
    if backend_type is None or backend_type == "agent":
        trusted_cfg = policies.get('trustedDids')
        if trusted_cfg and 'dids' in trusted_cfg:
            original_len = len(trusted_cfg['dids'])
            new_dids = []
            for d in trusted_cfg['dids']:
                name = d.get('metadata', {}).get('agentName')
                if name in info_map and not _is_self(name):
                    modified = True
                    logger.info(f"Removed trustedDids entry for {name} from route host {route_host}")
                else:
                    new_dids.append(d)
            trusted_cfg['dids'] = new_dids
            if len(new_dids) < original_len:
                modified = True

    # mcpAuthorization rules
    mcp_auth = policies.get('mcpAuthorization')
    if mcp_auth and 'rules' in mcp_auth:
        rules = mcp_auth['rules']
        new_rules = []
        for rule in rules:
            m_agent = _RULE_AGENT_RE.match(rule)
            m_did = _RULE_DID_RE.match(rule) if not m_agent else None
            if m_agent and m_agent.group(1) in info_map:
                name = m_agent.group(1)
                if _is_self(name) or not _should_clean_rule(rule):
                    new_rules.append(rule)
                else:
                    modified = True
                    logger.info(f"Removed mcpAuthorization rule for {name} from route {route_host}: {rule}")
            elif m_did and m_did.group(1) in cred_to_name:
                name = cred_to_name[m_did.group(1)]
                if _is_self(name):
                    new_rules.append(rule)
                else:
                    modified = True
                    logger.info(f"Removed mcpAuthorization rule for {name} (did) from route {route_host}: {rule}")
            else:
                new_rules.append(rule)
        mcp_auth['rules'] = new_rules
        if len(new_rules) < len(rules):
            modified = True

    return modified

def clean_clients_authorizations(config: Dict, client_infos: List[Tuple[str, Optional[str]]],
                                 agents=None, backend_type: Optional[str] = None,
                                 idx: 'RouteIndex' = None) -> bool:
    """Scan routes once and batch-clean outbound grants for multiple clients (keeping their own default credentials).
    client_infos: [(client_name, self_credential), ...].
    Same semantics as calling clean_client_authorizations per client, but self identifiers are computed once per client
    and routes are scanned once, avoiding O(clients x routes) and per-route DB queries."""
    names = [n for n, _ in client_infos]
    if not names:
        return False
    if agents is None:
        agents = get_all_agents()
    if not isinstance(agents, dict):
        agents = build_agent_lookup(agents)
    if idx is None:
        idx = RouteIndex(config)

    info_map = {}
    for name, cred in client_infos:
        info_map[name] = {
            "self_credential": cred,
            "self_id": get_self_route_identifier(name, agents=agents, config=config, idx=idx),
        }
    cred_to_name = {v["self_credential"]: k for k, v in info_map.items() if v["self_credential"]}

    modified = False

    # 1) Clean policies in routes
    for route in _iter_routes(config):
        policies = route.get('policies')
        if not policies:
            continue
        route_hosts = _route_host_set(route)
        route_host = _get_route_backend_host(route) or next(iter(route_hosts), None)
        if _clean_policies_for_clients(policies, info_map, cred_to_name, route_hosts, route_host, backend_type):
            modified = True

    # 2) Clean policies in the top-level mcp section (tool grants)
    mcp_section = config.get('mcp')
    if mcp_section:
        mcp_policies = mcp_section.get('policies')
        if mcp_policies:
            mcp_port = mcp_section.get('port')
            if _clean_policies_for_clients(mcp_policies, info_map, cred_to_name, set(), f"mcp:{mcp_port}", backend_type):
                modified = True

    return modified


# ====================== Backward-compatible exported functions ======================
def delete_all_authorizations(client_name: str):
    """Delete all DB authorization records for the given client (all types)"""
    delete_authorizations_by_type(client_name)

def delete_authorizations_by_backend_name(backend_name: str):
    """Delete all DB authorization records for the given backend (grantee).
    Called when an agent is unregistered/deleted to clean inbound grants (client_name=other agents, backend_name=this agent),
    so deleted agents do not remain in other clients' grant lists."""
    conn = None
    cursor = None
    try:
        conn = _get_conn()
        cursor = conn.cursor()
        cursor.execute("DELETE FROM agent_authorizations WHERE backend_name = %s", (backend_name,))
        conn.commit()
        logger.info(f"[auth-clean] delete_authorizations_by_backend_name '{backend_name}' matched {cursor.rowcount} rows")
    except MySQLError as e:
        logger.error(f"Failed to delete authorizations by backend_name {backend_name}: {e}")
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()

def delete_agent_authorizations(agent_name: str, agent_credential: str = None):
    """Delete all authorizations related to the given agent (DB both directions + config.yaml).
    Called on batch/single agent deletion to avoid leftover authorization config."""
    # 1. As grantor (client_name): outbound grants
    delete_all_authorizations(agent_name)
    # 2. As grantee (backend_name): inbound grants
    delete_authorizations_by_backend_name(agent_name)
    # 3. Authorizations related to this agent in config.yaml
    try:
        remove_all_authorizations_for_agent(agent_name, agent_credential)
    except Exception as e:
        logger.error(f"Failed to remove {agent_name} from config.yaml authorizations: {e}")


def remove_all_authorizations_for_agent(agent_name: str, agent_credential: str = None) -> bool:
    """Remove all authorizations related to the given agent from config.yaml (keep own default credentials)"""
    config, config_lock = atomic_config_read()
    try:
        modified = clean_client_authorizations(config, agent_name, self_credential=agent_credential)
        if modified:
            atomic_config_write(config, config_lock)
            config_lock = None
        return modified
    finally:
        if config_lock:
            release_lock(config_lock)

# ====================== MCP tool discovery (for UI display) ======================
def discover_all_mcp_targets(config: Dict = None):
    """Discover all MCP servers (tool backends).
    Per schema: only entries under top-level mcp.targets are MCP servers;
    mcp under routes/backends are MCP agents and must not be returned as tools here."""
    if config is None:
        config = load_config()

    seen = set()
    result = []

    def _build_mcp_url(host, path=None):
        host = _strip_backticks(host)
        if not host:
            return None
        if not host.startswith("http://") and not host.startswith("https://"):
            # Port 443 defaults to https, others to http
            scheme = "https" if host.endswith(":443") else "http"
            host = f"{scheme}://{host}"
        if path:
            path = path if path.startswith("/") else f"/{path}"
            # Avoid duplicate slashes between host and path
            host = host.rstrip("/") + path
        return host

    def _add_target(port, name, transport, host, path, auth_token):
        url = _build_mcp_url(host, path)
        if not url:
            return
        key = (transport, name, url)
        if key in seen:
            return
        seen.add(key)
        logger.info(f"[mcp-tools] Discovered MCP server: port={port}, name={name}, transport={transport}, url={url}")
        result.append((port, name, transport, url, auth_token))

    # Scan only top-level mcp.targets
    mcp_section = config.get('mcp', {})
    mcp_port = mcp_section.get('port')
    top_level_targets = mcp_section.get('targets', [])
    logger.info(f"[mcp-tools] Top-level mcp section present={bool(mcp_section)}, port={mcp_port}, target_count={len(top_level_targets)}")

    # Safety: registered MCP agent names are not returned as tools. Fetch all names once
    # to avoid calling find_mcp_resource_item_by_name per target (two DB connections each)
    registered_mcp_names = set()
    try:
        conn = _get_conn()
        try:
            with conn.cursor() as cursor:
                cursor.execute("SELECT name FROM mcp_resource")
                registered_mcp_names = {row[0].strip() for row in cursor.fetchall() if row[0]}
                try:
                    cursor.execute("SELECT agent_name FROM skill_resource")
                    registered_mcp_names.update(row[0].strip() for row in cursor.fetchall() if row[0])
                except MySQLError:
                    pass
        finally:
            conn.close()
    except MySQLError as e:
        logger.debug(f"[mcp-tools] mcp_resource table query failed: {e}")

    for t in top_level_targets:
        name = t.get('name')
        if not name:
            logger.debug("[mcp-tools] Skip top-level target without name")
            continue

        if name.strip() in registered_mcp_names:
            logger.info(f"[mcp-tools] Skip top-level target '{name}' because it is a registered MCP agent in mcp_resource")
            continue

        auth_token = _resolve_file_or_inline(t.get('policies', {}).get('backendAuth', {}).get('key'))
        mcp_obj = t.get('mcp', {})
        if mcp_obj and mcp_obj.get('host'):
            _add_target(mcp_port, name, 'http', mcp_obj['host'], mcp_obj.get('path'), auth_token)
        sse_obj = t.get('sse', {})
        if sse_obj and sse_obj.get('host'):
            _add_target(mcp_port, name, 'http', sse_obj['host'], sse_obj.get('path'), auth_token)

    logger.info(f"[mcp-tools] Total discovered MCP servers: {len(result)}")
    return result

def parse_sse_content(content_bytes: bytes, expected_id: int) -> Optional[Dict]:
    lines = content_bytes.split(b'\n')
    i = 0
    while i < len(lines):
        if lines[i].startswith(b'data:'):
            json_parts = []
            while i < len(lines) and lines[i].startswith(b'data:'):
                json_parts.append(lines[i][5:].strip())
                i += 1
            json_str = b''.join(json_parts).decode('utf-8')
            try:
                data = json.loads(json_str)
                if data.get('id') == expected_id:
                    return data
            except Exception:
                continue
        else:
            i += 1
    return None

def _parse_mcp_http_response(resp, expected_id: int, context: str) -> Optional[Dict]:
    """Parse an MCP HTTP response, supporting both SSE and plain JSON."""
    try:
        data = parse_sse_content(resp.content, expected_id)
        if data:
            logger.info(f"[mcp-tools] Parsed SSE response for {context}")
            return data
    except Exception as e:
        logger.debug(f"[mcp-tools] SSE parse failed for {context}: {e}")
    try:
        data = resp.json()
        if isinstance(data, dict) and data.get('id') == expected_id:
            logger.info(f"[mcp-tools] Parsed JSON response for {context}")
            return data
    except Exception as e:
        logger.debug(f"[mcp-tools] JSON parse failed for {context}: {e}")
    logger.warning(f"[mcp-tools] Could not parse {context} response, body preview: {resp.text[:200]}")
    return None

def _mcp_initialize_with_fallback(host: str, init_req: Dict, headers: Dict, timeout: int):
    """Try initializing with host; if the root path returns 404, retry with /mcp appended.
    Returns (effective_host, response, data); raises on failure."""
    candidates = [host]
    parsed = urlparse(host)
    # If host is a full URL with empty or root path, add the /mcp candidate
    has_root_path = parsed.path in ('', '/')
    if parsed.scheme and parsed.netloc and has_root_path and not host.rstrip('/').endswith('/mcp'):
        candidates.append(host.rstrip('/') + '/mcp')

    last_error = None
    for url in candidates:
        try:
            logger.info(f"[mcp-tools] HTTP initialize to {url}")
            resp = requests.post(url, json=init_req, headers=headers, timeout=timeout)
            if resp.status_code == 404 and url == host and len(candidates) > 1:
                logger.info(f"[mcp-tools] Root path 404, will retry with /mcp")
                last_error = resp
                continue
            resp.raise_for_status()
            data = _parse_mcp_http_response(resp, 1, f"initialize@{url}")
            if not data:
                continue
            if 'error' in data:
                logger.warning(f"[mcp-tools] Initialize returned error for {url}: {data['error']}")
                continue
            return url, resp, data
        except requests.exceptions.HTTPError as e:
            if e.response.status_code == 404 and url == host and len(candidates) > 1:
                logger.info(f"[mcp-tools] Root path 404, will retry with /mcp")
                last_error = e
                continue
            raise
    if last_error:
        raise last_error
    raise requests.exceptions.RequestException(f"All initialize candidates failed for {host}")

def get_http_mcp_tools(host: str, auth_token: Optional[str] = None, timeout: int = 30) -> List[Dict]:
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream"
    }
    if auth_token:
        headers["Authorization"] = f"Bearer {auth_token}"
    init_req = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2024-11-05",
            "capabilities": {},
            "clientInfo": {"name": "auth-service", "version": "1.0"}
        }
    }
    try:
        effective_host, resp, data = _mcp_initialize_with_fallback(host, init_req, headers, timeout)
        session_id = resp.headers.get('mcp-session-id') or resp.headers.get('Mcp-Session-Id')
        if not session_id:
            session_id = data.get('result', {}).get('sessionId')
        if not session_id:
            logger.warning(f"[mcp-tools] No mcp-session-id from {effective_host}")
            return []
        logger.info(f"[mcp-tools] Got session_id={session_id} from {effective_host}")
        notif_headers = headers.copy()
        notif_headers['mcp-session-id'] = session_id
        notif = {"jsonrpc": "2.0", "method": "initialized"}
        requests.post(effective_host, json=notif, headers=notif_headers, timeout=timeout)
        tools_req = {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}}
        tools_headers = headers.copy()
        tools_headers['mcp-session-id'] = session_id
        resp2 = requests.post(effective_host, json=tools_req, headers=tools_headers, timeout=timeout)
        resp2.raise_for_status()
        data2 = _parse_mcp_http_response(resp2, 2, f"tools/list@{effective_host}")
        if not data2:
            return []
        if 'error' in data2:
            logger.error(f"HTTP MCP {effective_host} tools/list error: {data2['error']}")
            return []
        tools = data2.get('result', {}).get('tools', [])
        return [{"name": t.get("name"), "description": t.get("description", "")} for t in tools]
    except Exception as e:
        logger.error(f"HTTP MCP {host} error: {e}")
        return []

def get_stdio_mcp_tools(cmd: str, args: List[str], env: Dict[str, str], timeout: int = 30) -> List[Dict]:
    try:
        process = subprocess.Popen([cmd] + args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env={**os.environ, **env}, text=True, bufsize=1)
    except Exception as e:
        logger.error(f"Start stdio failed: {cmd} {args}: {e}")
        return []
    def send(msg):
        process.stdin.write(json.dumps(msg) + "\n")
        process.stdin.flush()
    def recv():
        line = process.stdout.readline()
        return json.loads(line) if line else None
    try:
        send({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-11-25", "capabilities": {}, "clientInfo": {"name": "auth-service", "version": "1.0"}}})
        init_resp = recv()
        if not init_resp or "error" in init_resp:
            raise Exception("Initialize failed")
        send({"jsonrpc": "2.0", "method": "initialized"})
        send({"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}})
        tools_resp = recv()
        if not tools_resp or "error" in tools_resp:
            raise Exception("tools/list failed")
        tools = tools_resp.get("result", {}).get("tools", [])
        return [{"name": t.get("name"), "description": t.get("description", "")} for t in tools]
    except Exception as e:
        logger.error(f"stdio MCP error: {e}")
        return []
    finally:
        try:
            process.terminate()
            process.wait(timeout=5)
        except Exception:
            process.kill()

# ====================== MCP tool list cache (invalidated on config.yaml write) ======================
_MCP_TOOLS_CACHE = {"ts": 0, "data": None}
_MCP_TOOLS_TTL_SECONDS = int(os.environ.get("MCP_TOOLS_CACHE_TTL", "60"))
_MCP_TOOLS_FETCH_TIMEOUT = int(os.environ.get("MCP_TOOLS_FETCH_TIMEOUT", "10"))
_MCP_TOOLS_MAX_WORKERS = int(os.environ.get("MCP_TOOLS_MAX_WORKERS", "16"))

def get_all_mcp_tools(config: Dict = None, use_cache: bool = True):
    if config is None:
        config = load_config()
    now = time.time()
    if use_cache and _MCP_TOOLS_CACHE["data"] is not None and now - _MCP_TOOLS_CACHE["ts"] < _MCP_TOOLS_TTL_SECONDS:
        logger.info(f"[mcp-tools] Cache hit, {len(_MCP_TOOLS_CACHE['data'])} tools, age={now - _MCP_TOOLS_CACHE['ts']:.1f}s")
        return list(_MCP_TOOLS_CACHE["data"])

    targets = discover_all_mcp_targets(config=config)
    result = []

    def _fetch(target):
        port, name, typ, conn_info, auth_token = target
        try:
            if typ == 'http':
                tools = get_http_mcp_tools(conn_info, auth_token=auth_token, timeout=_MCP_TOOLS_FETCH_TIMEOUT)
            elif typ == 'stdio':
                tools = get_stdio_mcp_tools(conn_info['cmd'], conn_info['args'], conn_info['env'], timeout=_MCP_TOOLS_FETCH_TIMEOUT)
            else:
                logger.warning(f"[mcp-tools] Unknown transport type {typ} for target {name}")
                return []
            logger.info(f"[mcp-tools] Target {name} returned {len(tools)} tools")
            return [{
                "tool_name": tool["name"],
                "tool_description": tool["description"],
                "target_name": name,
                "port": port,
                "type": typ
            } for tool in tools]
        except Exception as e:
            logger.error(f"[mcp-tools] Fetch tools failed for target {name}: {e}")
            return []

    # Fetch concurrently; avoids serial HTTP timeouts adding up across many targets
    with ThreadPoolExecutor(max_workers=_MCP_TOOLS_MAX_WORKERS) as executor:
        for tools in executor.map(_fetch, targets):
            result.extend(tools)

    _MCP_TOOLS_CACHE["ts"] = time.time()
    _MCP_TOOLS_CACHE["data"] = list(result)
    logger.info(f"[mcp-tools] Total tools collected: {len(result)}")
    return result

# ====================== Main authorization logic ======================
def authorize_agents(config: Dict, agents, client_name: str, client_credential: str, client_type: str, targets: List[str], idx=None) -> Tuple[List[Dict], List[Dict], List[Tuple[str, str, str]]]:
    # A2A/MCP clients hold an API key and may also be granted access to ANP backends
    # (A2A->ANP protocol conversion: the client API key is written to the ANP route apiKey policy;
    # the gateway checks client authorization with it before converting/forwarding).
    allowed_backends = {
        "a2a_agent": ["a2a_agent", "mcp_agent", "anp_agent"],
        "mcp_agent": ["a2a_agent", "mcp_agent", "anp_agent"],
        "anp_agent": ["anp_agent"],
    }
    success = []
    failed = []
    records_to_save = []

    for target_name in targets:
        # Skip granting to oneself
        if target_name == client_name:
            logger.info(f"Skipping self-authorization for {client_name}")
            continue

        t_name, t_cred, t_type, t_url = get_agent_by_client_id(target_name, agents=agents)
        if not t_type:
            failed.append({"target": target_name, "reason": f"Agent not found: {target_name}"})
            continue

        if t_type not in allowed_backends.get(client_type, []):
            failed.append({"target": target_name, "reason": f"Client type {client_type} cannot authorize {t_type}"})
            continue

        if t_type == "a2a_agent":
            backend_host = t_url.replace("http://", "").replace("https://", "").split("/")[0]
            if not backend_host:
                failed.append({"target": target_name, "reason": "Invalid URL format"})
                continue
            if add_apikey_to_backend_route(config, backend_host, client_credential, client_name, idx=idx):
                success.append({"target": target_name, "type": t_type})
                records_to_save.append((client_name, "a2a_agent", target_name))
            else:
                failed.append({"target": target_name, "reason": "Failed to add apiKey to backend route"})

        elif t_type == "mcp_agent":
            matched_target_name = None
            port, mcp_target_name = find_mcp_target_by_host(config, t_url, idx=idx)
            if port is None:
                # If URL match fails, match by target name (DB URL may differ from config or have backticks)
                port, mcp_target_name = find_mcp_target_by_name(config, t_name or target_name, idx=idx)
            else:
                matched_target_name = t_name or target_name
            if port is None:
                # Fall back to matching by skill name (config may register only skill-level routes)
                skill_name = parse_mcp_skill_name(t_name or target_name)
                if skill_name:
                    port, mcp_target_name = find_mcp_target_by_name(config, skill_name, idx=idx)
                    if port is not None:
                        # mcp.tool.target in the rule must be the granted remote instance name, not the skill name
                        matched_target_name = t_name or target_name
            if port is None:
                failed.append({"target": target_name, "reason": f"MCP target not found for URL {t_url} and name {t_name or target_name}"})
                continue
            if not add_apikey_to_mcp_route(config, port, client_credential, client_name, idx=idx):
                failed.append({"target": target_name, "reason": "Failed to add apiKey to MCP route"})
            elif not update_mcp_authorization_rule_for_agent(config, port, client_name, [matched_target_name or mcp_target_name], idx=idx):
                failed.append({"target": target_name, "reason": "Failed to update mcpAuthorization rule"})
            else:
                success.append({"target": target_name, "type": t_type})
                records_to_save.append((client_name, "mcp_agent", target_name))

        elif t_type == "anp_agent":
            backend_host = t_url.replace("http://", "").replace("https://", "").split("/")[0]
            if not backend_host:
                failed.append({"target": target_name, "reason": "Invalid URL format"})
                continue
            if client_type == "anp_agent":
                # ANP client holding a DID: add to the ANP route trustedDids whitelist
                if add_did_to_backend_route(config, backend_host, client_credential, client_name, idx=idx):
                    success.append({"target": target_name, "type": t_type})
                    records_to_save.append((client_name, "anp_agent", target_name))
                else:
                    failed.append({"target": target_name, "reason": "Failed to add did to backend route"})
            else:
                # A2A/MCP client holding an API key: write the key into the ANP route apiKey policy.
                # Use optional mode (skip when key missing) so native DIDWba ANP access on the same route
                # is unaffected; when a key is present it must match a granted key, and
                # the gateway validates client authorization before A2A->ANP conversion/forwarding.
                if add_apikey_to_backend_route(config, backend_host, client_credential, client_name, idx=idx, mode="optional"):
                    success.append({"target": target_name, "type": t_type})
                    records_to_save.append((client_name, "anp_agent", target_name))
                else:
                    failed.append({"target": target_name, "reason": "Failed to add apiKey to ANP backend route"})

        else:
            failed.append({"target": target_name, "reason": f"Unknown agent type {t_type}"})

    return success, failed, records_to_save

def authorize_tools(config: Dict, client_name: str, client_credential: str, client_type: str, targets: List[str], idx=None) -> Tuple[List[Dict], List[Dict], List[Tuple[str, str, str]]]:
    tool_to_target = {}
    failed_tools = []

    if idx is None:
        idx = RouteIndex(config)
    mcp_section = config.get('mcp', {})
    top_level_names = {t.get('name') for t in mcp_section.get('targets', []) if t.get('name')}

    # Pass 1: pure in-memory match (top-level target names), no HTTP discovery
    unresolved = []
    for tool_name in targets:
        if tool_name in top_level_names:
            tool_to_target.setdefault(tool_name, []).append(tool_name)
        else:
            unresolved.append(tool_name)

    # Pass 2: only if some items are unmatched, do tool discovery once (HTTP fan-out at most once)
    if unresolved:
        tool_map = {}
        for tool in get_all_mcp_tools(config=config):
            tool_map.setdefault(tool["tool_name"], (tool["target_name"], tool["port"]))
        still_unresolved = []
        for tool_name in unresolved:
            hit = tool_map.get(tool_name)
            if hit:
                tool_to_target.setdefault(hit[0], []).append(tool_name)
            else:
                still_unresolved.append(tool_name)
        # Pass 3: match directly by target name (top-level mcp.targets / routes mcp backend)
        for tool_name in still_unresolved:
            if tool_name in top_level_names:
                tool_to_target.setdefault(tool_name, []).append(tool_name)
            elif tool_name in idx.mcp_by_name:
                tool_to_target.setdefault(tool_name, []).append(tool_name)
            else:
                failed_tools.append({"target": tool_name, "reason": f"Tool '{tool_name}' not found in any MCP target"})

    if failed_tools:
        return [], failed_tools, []

    success = []
    failed = []
    records_to_save = []
    exclude_ports = get_allowed_mcp_ports()
    if exclude_ports is None:
        exclude_ports = []

    if client_type in ("a2a_agent", "mcp_agent"):
        for target_name, tool_list in tool_to_target.items():
            if update_mcp_authorization_rule_for_mcp_tool_apikey(config, target_name, client_name, client_credential, tool_list, exclude_ports, idx=idx):
                success.append({"target": target_name, "tools": tool_list, "success": True})
                for tool in tool_list:
                    records_to_save.append((client_name, "mcp_tool", tool))
            else:
                failed.append({"target": target_name, "tools": tool_list, "error": "Failed to update authorization"})
    elif client_type == "anp_agent":
        for target_name, tool_list in tool_to_target.items():
            if update_mcp_authorization_rule_for_mcp_tool_did(config, target_name, client_credential, client_name, tool_list, exclude_ports, idx=idx):
                success.append({"target": target_name, "tools": tool_list, "success": True})
                for tool in tool_list:
                    records_to_save.append((client_name, "mcp_tool", tool))
            else:
                failed.append({"target": target_name, "tools": tool_list, "error": "Failed to update authorization"})
    else:
        return [], [{"target": str(targets), "reason": f"Unsupported client type for tool: {client_type}"}], []

    return success, failed, records_to_save

# ====================== Blueprint ======================
auth_bp = Blueprint('auth', __name__, url_prefix='/auth')

# ====================== HTTP endpoints ======================
@auth_bp.route("/agents", methods=["GET"])
def list_agents():
    agents = get_all_agents()
    agent_type = request.args.get("type")
    if agent_type:
        agents = [a for a in agents if a["type"] == agent_type]
    return jsonify({"code": 0, "data": agents}), 200

@auth_bp.route("/mcp-tools", methods=["GET"])
def list_mcp_tools():
    config = load_config()
    data = get_all_mcp_tools(config=config)
    keyword = request.args.get("keyword", "").strip().lower()
    if keyword:
        data = [t for t in data if keyword in t["tool_name"].lower()]
    response_data = {"code": 0, "data": data}
    return Response(
        json.dumps(response_data, ensure_ascii=False, indent=2),
        mimetype='application/json; charset=utf-8'
    )

@auth_bp.route("/agents/available-by-type", methods=["GET"])
def get_available_backends_by_type():
    client_type = request.args.get("client_type")
    if not client_type:
        return jsonify({"code": -32602, "message": "Missing client_type"}), 400

    # A2A/MCP clients hold an API key and may also be authorized for ANP backends
    # (A2A->ANP protocol conversion).
    allowed_backend_types = {
        "a2a_agent": ["a2a_agent", "mcp_agent", "anp_agent"],
        "mcp_agent": ["a2a_agent", "mcp_agent", "anp_agent"],
        "anp_agent": ["anp_agent"],
    }.get(client_type)

    if allowed_backend_types is None:
        return jsonify({"code": -32602, "message": f"Invalid client_type: {client_type}"}), 400

    all_agents = get_all_agents()
    available_agents = [agent for agent in all_agents if agent["type"] in allowed_backend_types]

    return jsonify({
        "code": 0,
        "data": {
            "client_type": client_type,
            "allowed_backend_types": allowed_backend_types,
            "agents": available_agents
        }
    }), 200

@auth_bp.route("/agents/search", methods=["GET"])
def search_agents():
    keyword = request.args.get("keyword", "").strip().lower()
    client_type = request.args.get("client_type")
    if not client_type or client_type not in ("a2a_agent", "mcp_agent", "anp_agent"):
        return jsonify({"code": -32602, "message": "Missing or invalid client_type"}), 400

    allowed_backends = {
        "a2a_agent": ["a2a_agent", "mcp_agent", "anp_agent"],
        "mcp_agent": ["a2a_agent", "mcp_agent", "anp_agent"],
        "anp_agent": ["anp_agent"],
    }
    target_types = allowed_backends.get(client_type, [])

    all_agents = get_all_agents()
    candidates = [a for a in all_agents if a["type"] in target_types]
    if keyword:
        candidates = [a for a in candidates if keyword in a["name"].lower()]

    return jsonify({"code": 0, "data": candidates}), 200

@auth_bp.route("/authorize", methods=["POST"])
def authorize():
    t_total = time.perf_counter()
    req = request.get_json(silent=True)
    if not isinstance(req, dict):
        return jsonify({"code": -32700, "message": "Invalid JSON"}), 400
    logger.info("Authorize request received (fields=%s)", list(req.keys()))

    client_id_input = req.get("client_id")
    client_type = req.get("client_type")
    backend_type = req.get("backend_type")
    # targets must be explicit: [] + replace:true means "clear all grants for this backend_type"
    targets = req.get("targets")
    replace = req.get("replace", True)

    if not client_id_input or not backend_type or targets is None:
        return jsonify({"code": -32602, "message": "Missing client_id, backend_type or targets"}), 400
    if not isinstance(targets, list):
        return jsonify({"code": -32602, "message": "targets must be a list"}), 400
    if not targets and not replace:
        return jsonify({"code": -32602, "message": "Empty targets is only allowed with replace=true (clear)"}), 400

    if isinstance(client_id_input, str):
        client_ids = [client_id_input]
    elif isinstance(client_id_input, list):
        client_ids = client_id_input
    else:
        return jsonify({"code": -32602, "message": "client_id must be a string or list of strings"}), 400

    old_to_new = {
        "a2a_agent": "agent",
        "mcp_agent": "agent",
        "anp_agent": "agent",
        "mcp_tool": "tool"
    }
    if backend_type in old_to_new:
        backend_type = old_to_new[backend_type]

    if backend_type not in ("agent", "tool"):
        return jsonify({"code": -32602, "message": "backend_type must be 'agent' or 'tool'"}), 400

    # Query DB and resolve clients outside the lock to shorten the critical section
    t_prepare = time.perf_counter()
    agents = get_all_agents()
    lookup = build_agent_lookup(agents)

    all_success = []
    all_failed = []
    all_records_to_save = []
    resolved_clients = []
    db_delete_records = []
    for client_id in client_ids:
        client_name, client_credential, actual_type, client_url = get_agent_by_client_id(client_id, agents=lookup)
        if not client_name:
            all_failed.append({"client_id": client_id, "reason": f"Client not found: {client_id}"})
            continue
        if client_type and actual_type != client_type:
            all_failed.append({
                "client_id": client_id,
                "reason": f"Client type mismatch: expected {client_type}, actual {actual_type}"
            })
            continue
        if not client_credential:
            all_failed.append({
                "client_id": client_id,
                "reason": f"Agent has no credential, cannot be authorization client: {client_id}"
            })
            continue
        resolved_clients.append((client_id, client_name, client_credential, actual_type))
        if replace:
            if backend_type == "agent":
                for bt in ['a2a_agent', 'mcp_agent', 'anp_agent']:
                    db_delete_records.append((client_name, bt))
            else:
                db_delete_records.append((client_name, 'mcp_tool'))
    logger.info(f"[TIMING] authorize prepare (db+resolve): {(time.perf_counter()-t_prepare)*1000:.2f} ms")

    if not resolved_clients:
        return jsonify({
            "code": 1 if all_failed else 0,
            "message": "Authorization completed",
            "data": {"success": all_success, "failed": all_failed, "replace_mode": replace}
        }), 200

    # Atomic read-modify-write config
    try:
        config, config_lock = atomic_config_read()
    except RuntimeError as e:
        logger.error(f"Failed to acquire config lock: {e}")
        return jsonify({"code": -32004, "message": "Config is locked by another operation, please retry"}), 503

    try:
        t_idx = time.perf_counter()
        idx = RouteIndex(config)
        logger.info(f"[TIMING] authorize build RouteIndex: {(time.perf_counter()-t_idx)*1000:.2f} ms")

        if replace:
            # Clean outbound grants in config.yaml (keep own default credentials)
            clean_clients_authorizations(
                config,
                [(name, cred) for _, name, cred, _ in resolved_clients],
                agents=lookup, backend_type=backend_type, idx=idx)

        t_auth = time.perf_counter()
        for client_id, client_name, client_credential, actual_type in resolved_clients:
            if backend_type == "agent":
                success, failed, records = authorize_agents(config, lookup, client_name, client_credential, actual_type, targets, idx=idx)
            else:
                success, failed, records = authorize_tools(config, client_name, client_credential, actual_type, targets, idx=idx)

            for item in success:
                item["client_id"] = client_id
            for item in failed:
                item["client_id"] = client_id
            all_success.extend(success)
            all_failed.extend(failed)
            all_records_to_save.extend(records)
        logger.info(f"[TIMING] authorize apply policies: {(time.perf_counter()-t_auth)*1000:.2f} ms")

        # Atomic write: persist config and release the lock
        atomic_config_write(config, config_lock)
        config_lock = None
    finally:
        if config_lock:
            release_lock(config_lock)

    # Run DB operations in bulk after releasing the lock to shorten the critical section
    t_db = time.perf_counter()
    batch_delete_authorizations_by_type(db_delete_records)
    batch_save_authorizations(all_records_to_save)
    logger.info(f"[TIMING] authorize db ops: {(time.perf_counter()-t_db)*1000:.2f} ms")

    logger.info(f"[TIMING] authorize TOTAL: {(time.perf_counter()-t_total)*1000:.2f} ms")
    return jsonify({
        "code": 0 if not all_failed else 1,
        "message": "Authorization completed",
        "data": {
            "success": all_success,
            "failed": all_failed,
            "replace_mode": replace
        }
    }), 200

@auth_bp.route("/backends/a2a", methods=["GET"])
def get_a2a_backends():
    config = load_config()
    agents = get_all_agents()
    tools = get_all_mcp_tools(config=config)
    return jsonify({
        "code": 0,
        "data": {
            "a2a_agents": [a for a in agents if a["type"] == "a2a_agent"],
            "mcp_agents": [a for a in agents if a["type"] == "mcp_agent"],
            "mcp_tools": tools
        }
    }), 200

@auth_bp.route("/backends/mcp", methods=["GET"])
def get_mcp_backends():
    config = load_config()
    agents = get_all_agents()
    tools = get_all_mcp_tools(config=config)
    return jsonify({
        "code": 0,
        "data": {
            "a2a_agents": [a for a in agents if a["type"] == "a2a_agent"],
            "mcp_agents": [a for a in agents if a["type"] == "mcp_agent"],
            "mcp_tools": tools
        }
    }), 200

@auth_bp.route("/backends/anp", methods=["GET"])
def get_anp_backends():
    config = load_config()
    agents = get_all_agents()
    tools = get_all_mcp_tools(config=config)
    return jsonify({
        "code": 0,
        "data": {
            "anp_agents": [a for a in agents if a["type"] == "anp_agent"],
            "mcp_tools": tools
        }
    }), 200

@auth_bp.route("/stats/agents", methods=["GET"])
def stats_agents():
    counts = get_agent_counts()
    return jsonify({"code": 0, "data": counts}), 200

@auth_bp.route("/agents/<client_id>/authorizations", methods=["GET"])
def get_client_authorizations(client_id):
    agents = get_all_agents()
    name, _, _, _ = get_agent_by_client_id(client_id, agents=agents)
    if not name:
        return jsonify({"code": -32602, "message": f"Client not found: {client_id}"}), 404
    auth_type = request.args.get("type")
    if auth_type == 'agent':
        bt_list = ['a2a_agent', 'mcp_agent', 'anp_agent']
        auths = []
        for bt in bt_list:
            auths.extend(get_authorizations(name, bt))
    elif auth_type == 'tool':
        auths = get_authorizations(name, 'mcp_tool')
    else:
        auths = get_authorizations(name)
    return jsonify({"code": 0, "data": auths}), 200

@auth_bp.route("/authorizations/map", methods=["GET"])
def get_authorizations_map():
    """Batch query of all client authorization maps: {client_name: [{backend_type, backend_name, created_at}, ...]}.
    Replaces N+1 calls to /agents/<client_id>/authorizations at thousands of agents:
    one request returns the full map; the frontend indexes locally by client_name."""
    result = {}
    conn = None
    cursor = None
    try:
        conn = _get_conn()
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)
        cursor.execute("""
            SELECT client_name, backend_type, backend_name, MAX(created_at) as created_at
            FROM agent_authorizations
            GROUP BY client_name, backend_type, backend_name
        """)
        for row in cursor.fetchall():
            result.setdefault(row["client_name"], []).append({
                "backend_type": row["backend_type"],
                "backend_name": row["backend_name"],
                "created_at": row["created_at"]
            })
    except MySQLError as e:
        logger.error(f"Failed to get authorizations map: {e}")
        return jsonify({"code": -32603, "message": f"Database error: {e}"}), 500
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()
    return jsonify({"code": 0, "data": result}), 200

@auth_bp.route("/authorizations", methods=["DELETE"])
def revoke_authorizations():
    t_total = time.perf_counter()
    req = request.get_json(silent=True)
    if not isinstance(req, dict):
        return jsonify({"code": -32700, "message": "Invalid JSON"}), 400
    logger.info("Revoke request received (fields=%s)", list(req.keys()))

    client_ids_input = req.get("client_ids")
    backend_type = req.get("backend_type")
    targets = req.get("targets")

    if not client_ids_input:
        return jsonify({"code": -32602, "message": "Missing client_ids"}), 400

    if isinstance(client_ids_input, str):
        client_ids = [client_ids_input]
    elif isinstance(client_ids_input, list):
        client_ids = client_ids_input
    else:
        return jsonify({"code": -32602, "message": "client_ids must be a string or list of strings"}), 400

    if backend_type not in (None, "agent", "tool"):
        return jsonify({"code": -32602, "message": f"Invalid backend_type: {backend_type}"}), 400

    # Query DB, resolve clients, and build DB delete records outside the lock to shorten the critical section
    t_prepare = time.perf_counter()
    agents = get_all_agents()
    lookup = build_agent_lookup(agents)

    success = []
    failed = []
    resolved_clients = []
    for client_id in client_ids:
        client_name, client_credential, actual_type, _ = get_agent_by_client_id(client_id, agents=lookup)
        if not client_name:
            failed.append({"client_id": client_id, "reason": f"Client not found: {client_id}"})
            continue
        if not client_credential:
            failed.append({"client_id": client_id, "reason": f"Agent has no credential, cannot revoke authorizations: {client_id}"})
            continue
        resolved_clients.append((client_id, client_name, client_credential))
        success.append({"client_id": client_id, "status": "revoked"})

    if not resolved_clients:
        return jsonify({
            "code": 1 if failed else 0,
            "message": "Revocation completed",
            "data": {"success": success, "failed": failed}
        }), 200

    db_delete_records = []
    for _, client_name, _ in resolved_clients:
        if backend_type is None:
            db_delete_records.append((client_name, None))
        elif backend_type == "agent":
            for bt in ['a2a_agent', 'mcp_agent', 'anp_agent']:
                db_delete_records.append((client_name, bt))
        else:  # tool
            db_delete_records.append((client_name, 'mcp_tool'))
    logger.info(f"[TIMING] revoke prepare (db+resolve): {(time.perf_counter()-t_prepare)*1000:.2f} ms")

    # Atomic read-modify-write config; hold the lock only when modification is needed
    try:
        t_lock = time.perf_counter()
        config, config_lock = atomic_config_read()
        logger.info(f"[TIMING] revoke lock+acquire+load: {(time.perf_counter()-t_lock)*1000:.2f} ms")
    except RuntimeError as e:
        logger.error(f"Failed to acquire config lock: {e}")
        return jsonify({"code": -32004, "message": "Config is locked by another operation, please retry"}), 503

    try:
        t_idx = time.perf_counter()
        idx = RouteIndex(config)
        logger.info(f"[TIMING] revoke build RouteIndex: {(time.perf_counter()-t_idx)*1000:.2f} ms")

        # Clean outbound grants in config.yaml (delete apiKey and rules, keep own default credentials)
        # backend_type None cleans all, matching the DB delete scope
        # Clean all clients in one routes pass
        t_clean = time.perf_counter()
        modified = clean_clients_authorizations(
            config,
            [(name, cred) for _, name, cred in resolved_clients],
            agents=lookup, backend_type=backend_type, idx=idx)
        logger.info(f"[TIMING] revoke clean policies: {(time.perf_counter()-t_clean)*1000:.2f} ms, modified={modified}")

        # Only write config when something actually changed, avoiding dumping large files for nothing
        if modified:
            atomic_config_write(config, config_lock)
        else:
            release_lock(config_lock)
        config_lock = None
    finally:
        if config_lock:
            release_lock(config_lock)

    # Run bulk DB deletes after releasing the lock to shorten the critical section
    t_db = time.perf_counter()
    batch_delete_authorizations_by_type(db_delete_records)
    logger.info(f"[TIMING] revoke db ops: {(time.perf_counter()-t_db)*1000:.2f} ms")

    logger.info(f"[TIMING] revoke TOTAL: {(time.perf_counter()-t_total)*1000:.2f} ms")
    return jsonify({
        "code": 0 if not failed else 1,
        "message": "Revocation completed",
        "data": {
            "success": success,
            "failed": failed
        }
    }), 200