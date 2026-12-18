"""
MCP static tool resource table (mcp_tool_resource).

Fully independent from mcp_resource:
    - mcp_resource: health data for registered MCP (Python/Agent registration), synced to the vector store
    - mcp_tool_resource: MCP Tool resources registered/unregistered via /register/mcp-tool,
        storing health check results and tool list; no vector sync, no YAML writeback

Transport: streamable HTTP only; endpoint is the full URL (e.g. http://host:port/mcp).
Unique key is name + endpoint; delete/probe writeback locate rows by name + endpoint.

This module only handles the data layer: table creation, CRUD, health status writeback.
Business logic (dedup, tool list fetching, display fields) lives in agw_reg_manager;
this module makes no network requests and does not depend on Flask.
"""

import logging
logger = logging.getLogger(__name__)

import pymysql
from pymysql import MySQLError
from pymysql.constants import CLIENT
from pathlib import Path

file_name = Path(__file__).resolve().stem


# -------------------------- Database configuration (same as mcp_resource) --------------------------
from init.agw_init_db import db_config

DB_CONFIG = db_config()


def create_mcp_tool_resource_table():
    """
    Create the mcp_tool_resource table (idempotent).
    Stores MCP Tool name, endpoint, health check result, and tool list; not for sync.
    """
    conn = None
    cursor = None
    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)
        sql = """
        CREATE TABLE IF NOT EXISTS mcp_tool_resource (
            id              INT AUTO_INCREMENT PRIMARY KEY,
            name            VARCHAR(200) NOT NULL COMMENT 'MCP Tool name (unique identifier)',
            endpoint        VARCHAR(200) NOT NULL COMMENT 'MCP Server endpoint (full URL, e.g. http://host:port/mcp)',
            gw_apikey_token VARCHAR(1000) DEFAULT NULL COMMENT 'Gateway credential for this MCP Server (apiKey token)',
            health_status          TINYINT      DEFAULT 0  COMMENT '0=unhealthy 1=healthy',
            probe_latency_seconds  DOUBLE       DEFAULT NULL COMMENT 'Last probe latency in seconds; NULL=not measured yet',
            tool_list              TEXT         DEFAULT NULL COMMENT 'MCP tool list (comma-separated), optional',
            update_time            TIMESTAMP    DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT 'Last update time',
            UNIQUE KEY uk_name (name),
            UNIQUE KEY uk_endpoint (endpoint)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
        """
        cursor.execute(sql)
        logger.info(f"{file_name}: mcp_tool_resource table create successful!")

    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()


def insert_mcp_tool_resource_item(name, endpoint, health_status, probe_latency_seconds,
                                  tool_list=None, gw_apikey_token=None):
    """
    Insert a tool row (INSERT only). Called by the registration API only when adding a new name.

    endpoint is required (MCP Server endpoint, full URL, e.g. http://host:port/mcp).
    tool_list is optional (tool list pushed by API, defaults to None).
    gw_apikey_token is optional (gateway credential for the upstream MCP Server, defaults to None).
    update_time is maintained by the database.
    """
    conn = None
    cursor = None
    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)
        sql = """
        INSERT INTO mcp_tool_resource
            (name, endpoint, gw_apikey_token, health_status, probe_latency_seconds, tool_list)
        VALUES (%s, %s, %s, %s, %s, %s)
        """
        cursor.execute(sql, (name, endpoint, gw_apikey_token or None,
                             health_status, probe_latency_seconds, tool_list))
        return True
    except MySQLError as e:
        logger.info(f"{file_name}: insert failed for {name}: {e}")
        return False
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()


def delete_mcp_tool_resource_item(name, endpoint):
    """Delete one MCP Tool row by name + endpoint (used by unregister API).

    Returns:
        - "deleted"   : deleted successfully (both matched)
        - "not_found" : no matching row (name or endpoint differs)
        - "error"     : database error, delete failed
    """
    conn = None
    cursor = None
    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)
        cursor.execute(
            "DELETE FROM mcp_tool_resource WHERE name=%s AND endpoint=%s",
            (name, endpoint)
        )
        return "deleted" if cursor.rowcount > 0 else "not_found"
    except MySQLError as e:
        logger.info(f"{file_name}: delete single mcp_tool_resource failed for {name}: {e}")
        return "error"
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()


def find_by_name(name):
    """Query one row by name (includes endpoint / tool_list / health_status etc.).

    Returns (found: bool, row: dict|None).
    """
    conn = None
    cursor = None
    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)
        cursor.execute(
            "SELECT name, endpoint, health_status, probe_latency_seconds, tool_list "
            "FROM mcp_tool_resource WHERE name=%s",
            (name,)
        )
        row = cursor.fetchone()
        return (True, row) if row else (False, None)
    except MySQLError as e:
        logger.info(f"{file_name}: find by name failed for {name}: {e}")
        return False, None
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()


def find_by_endpoint(endpoint):
    """Query one row by endpoint (check whether a URL is taken during registration).

    Returns (found: bool, row: dict|None).
    """
    conn = None
    cursor = None
    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)
        cursor.execute(
            "SELECT name, endpoint, health_status, probe_latency_seconds, tool_list "
            "FROM mcp_tool_resource WHERE endpoint=%s",
            (endpoint,)
        )
        row = cursor.fetchone()
        return (True, row) if row else (False, None)
    except MySQLError as e:
        logger.info(f"{file_name}: find by endpoint failed for {endpoint}: {e}")
        return False, None
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()


def find_mcp_tool_items():
    """Return all MCP Tool rows as list[dict]; empty list if none.

    Fields: id / name / endpoint / gw_apikey_token / health_status /
    probe_latency_seconds / tool_list. The query API returns these fields directly;
    the probe loop uses only name / endpoint / gw_apikey_token (others are written by probing).
    """
    conn = None
    cursor = None
    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)
        cursor.execute(
            "SELECT id, name, endpoint, gw_apikey_token, health_status, "
            "probe_latency_seconds, tool_list "
            "FROM mcp_tool_resource ORDER BY id"
        )
        return cursor.fetchall() or []
    except MySQLError as e:
        logger.info(f"{file_name}: query mcp_tool_resource failed: {e}")
        return []
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()


def update_mcp_tool_resource_health(name, endpoint, health_status, probe_latency_seconds):
    """
    Probe writeback: update health status and latency of an existing tool row (UPDATE only, by name+endpoint).

    Matches mcp_resource.update_mcp_resource_health semantics: do not insert when the row is missing.
    Pure UPDATE, no INSERT branch: a missing row matches 0 rows and is silently skipped, so unregistered/re-addressed rows never resurrect.
    Matched by name+endpoint: if the endpoint changed or the row was deleted, do not update and never overwrite
    the correct value with the endpoint read from the probe side.
    update_time is explicitly set to NOW() so every probe round (success or failure) refreshes the timestamp,
    without relying on MySQL ON UPDATE (which fires only when a column value actually changes).

    Returns:
        - "updated"   : matched name+endpoint and wrote back
        - "not_found" : no match (row deleted or endpoint changed), silently skipped
        - "error"     : database error

    Note: the connection uses CLIENT.FOUND_ROWS so rowcount counts matched rows, not changed rows.
    Otherwise, when the written health/latency equals the old values, MySQL returns affected_rows=0
    and the write would be misclassified as not_found.
    """
    conn = None
    cursor = None
    try:
        conn = pymysql.connect(client_flag=CLIENT.FOUND_ROWS, **DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)
        sql = """
        UPDATE mcp_tool_resource
        SET health_status = %s,
            probe_latency_seconds = %s,
            update_time = NOW()
        WHERE name = %s AND endpoint = %s
        """
        cursor.execute(sql, (health_status, probe_latency_seconds, name, endpoint))
        return "updated" if cursor.rowcount > 0 else "not_found"
    except MySQLError as e:
        logger.info(f"{file_name}: update health failed for {name}: {e}")
        return "error"
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()
