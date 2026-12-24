import logging
import json
import pymysql
from pymysql import MySQLError

from pathlib import Path

logger = logging.getLogger(__name__)

file_name = Path(__file__).resolve().stem


# -------------------------- Database configuration --------------------------
from init.agw_init_db import db_config

DB_CONFIG = db_config()


def check_mcp_resource_exists():
    """
    Check whether the mcp_resource table exists.
    Args: none
    Returns: True/False
    """

    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        # -------------------------- 2. Check whether the table exists --------------------------
        sql = """
        SELECT COUNT(*) as count 
        FROM information_schema.tables 
        WHERE table_schema = %s 
        AND table_name = %s
        """
        data = (DB_CONFIG['database'], 'mcp_resource')
        cursor.execute(sql, data)

    # -------------------------- Exception handling --------------------------
    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")

    finally:
        # -------------------------- 3. Close connection (always) --------------------------
        if cursor:
            cursor.close()
        if conn:
            conn.close()

    result = cursor.fetchone()
    if isinstance(result, dict):
        count = result['count']
    else:
        count = result[0]

    return count > 0


def check_mcp_resource_item_exists(name):
    """Check whether a row with the given name exists in mcp_resource.

    Used as a recheck before probe writeback: the MCP may have been unregistered (hard deleted)
    during probing; in that case skip all writebacks so deleted MCPs
    are not written back to MySQL / the vector store.

    Args:
            name: MCP Server name (WHERE condition)
    Returns:
        True/False
    """
    conn = None
    cursor = None
    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)
        sql = "SELECT 1 FROM mcp_resource WHERE name = %s LIMIT 1"
        cursor.execute(sql, (name,))
        row = cursor.fetchone()
        return row is not None
    except MySQLError as e:
        logger.info(f"{file_name}: check_mcp_resource_item_exists failed for '{name}': {e}")
        return True  # Be conservative on query errors: do not block normal writeback
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()



def create_mcp_resource_table():
    """
    Create the mcp_resource table.
    Args: none
    Returns: none
    """

    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        # -------------------------- 2. Create the table --------------------------
        sql = """
        CREATE TABLE IF NOT EXISTS mcp_resource (
            id INT AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(200) NOT NULL,
            url VARCHAR(200) NOT NULL,
            apikey_token VARCHAR(200),
            gw_apikey_token VARCHAR(1000),
            instance_id VARCHAR(200),
            port INT NOT NULL,
            success_rate DOUBLE DEFAULT NULL,
            tokens INT DEFAULT NULL,
            update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            INDEX idx_name (name)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
        """
        cursor.execute(sql)
        logger.info(f"{file_name}: Database mcp_resource table create successful!")

    # -------------------------- Exception handling --------------------------
    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")

    finally:
        # -------------------------- 3. Close connection (always) --------------------------
        if cursor:
            cursor.close()
        if conn:
            conn.close()



def find_mcp_resource_item_by_name(name):
    """
    Query one row from mcp_resource.
    Args: name - the mcpName
    Returns: (ok, row dict)
    """

    # Check whether the table exists
    if not check_mcp_resource_exists():
        logger.info(f" --- Table mcp_resource doesn't exists --- ")
        return False, None

    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)


        # -------------------------- 2. Query the row (SELECT) --------------------------
        select_cond_sql = "SELECT * FROM mcp_resource WHERE name = %s"
        cursor.execute(select_cond_sql, (name,))  # Parameters must be a tuple; single param needs a comma

        cond_data = cursor.fetchall()
        count = len(cond_data)

    # -------------------------- Exception handling --------------------------
    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
    finally:
        # -------------------------- 3. Close connection (always) --------------------------
        if cursor:
            cursor.close()
        if conn:
            conn.close()

    if count == 1:
        row = cond_data[0]
        logger.info(f" --- Database mcp_resource find OK --- ")
        return True, row
    else:
        logger.info(f" --- Database mcp_resource find None --- ")
        return False, None

def find_mcp_resource_item_by_url(url):
    """
    Query one row from mcp_resource.
    Args: url - row url
    Returns: (ok, row dict)
    """

    # Check whether the table exists
    if not check_mcp_resource_exists():
        logger.info(f" --- Table mcp_resource doesn't exists --- ")
        return False, None

    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)


        # -------------------------- 2. Query the row (SELECT) --------------------------
        select_cond_sql = "SELECT * FROM mcp_resource WHERE url = %s"
        cursor.execute(select_cond_sql, (url,))  # Parameters must be a tuple; single param needs a comma

        cond_data = cursor.fetchall()
        count = len(cond_data)

    # -------------------------- Exception handling --------------------------
    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
    finally:
        # -------------------------- 3. Close connection (always) --------------------------
        if cursor:
            cursor.close()
        if conn:
            conn.close()

    if count == 1:
        row = cond_data[0]
        logger.info(f" --- Database mcp_resource find OK --- ")
        return True, row
    else:
        logger.info(f" --- Database mcp_resource find None --- ")
        return False, None

def find_all_mcp_resource_items():
    """
    Query all rows from mcp_resource.
    Returns: (ok, list of row dicts)
    """

    # Check whether the table exists
    if not check_mcp_resource_exists():
        logger.info(f" --- Table mcp_resource doesn't exists --- ")
        return False, None

    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        # -------------------------- 2. Query all rows (SELECT *) --------------------------
        select_all_sql = "SELECT * FROM mcp_resource"
        cursor.execute(select_all_sql)

        all_data = cursor.fetchall()
        count = len(all_data)

    # -------------------------- Exception handling --------------------------
    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
        return False, None
    finally:
        # -------------------------- 3. Close connection (always) --------------------------
        if cursor:
            cursor.close()
        if conn:
            conn.close()

    if count > 0:
        logger.info(f" --- Database mcp_resource find {count} items --- ")
        return True, all_data
    else:
        logger.info(f" --- Database mcp_resource is empty --- ")
        return True, []  # True with empty list means query succeeded but no data

def insert_mcp_resource_item(item):
    """
    Insert one row into mcp_resource.
    Args: item - tuple of row fields
    Returns: insertion success (bool)
    """


    dic = dict(item)
    # Registered means healthy: explicitly set health_status=1, matching vector store insert healthy=True
    dic.setdefault('health_status', 1)
    logger.info(f"name: {dic['name']}")


    # Check whether the table exists
    if not check_mcp_resource_exists():
        create_mcp_resource_table()
    # Ensure the health_status column exists (DDL lacks it; add it for legacy and new tables,
    # otherwise the INSERT below would fail with Unknown column)
    _ensure_mcp_health_columns()

    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        # -------------------------- 2. Insert the row (INSERT) --------------------------
        set_clause = ", ".join([f"{field}" for field in dic.keys()])
        set_values = ", ".join([f"%s" for field in dic.keys()])
        params = tuple(dic.values())

        cursor.execute('SET NAMES utf8mb4')
        insert_sql = f"INSERT INTO mcp_resource ({set_clause}) VALUES ({set_values})"
        insert_data = (params)

        cursor.execute(insert_sql, insert_data)


    # -------------------------- Exception handling --------------------------
    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
    finally:
        # -------------------------- 3. Close connection (always) --------------------------
        if cursor:
            cursor.close()
        if conn:
            conn.close()

    if cursor.rowcount:
        logger.info(f" --- Database mcp_resource insert OK --- ")
        return True
    else:
        logger.info(f" --- Database mcp_resource insert Fail --- ")
        return False



def delete_mcp_resource_item(name):
    """
    Delete one row from mcp_resource.
    Args: url - row url
    Returns: deletion success (bool)
    """

    # Check whether the table exists
    if not check_mcp_resource_exists():
        logger.info(f" --- Table mcp_resource doesn't exists --- ")
        return False


    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        # -------------------------- 2. Delete the row (DELETE) --------------------------
        delete_sql = "DELETE FROM mcp_resource WHERE name = %s"
        cursor.execute(delete_sql, name)


    # -------------------------- Exception handling --------------------------
    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
    finally:
        # -------------------------- 3. Close connection (always) --------------------------
        if cursor:
            cursor.close()
        if conn:
            conn.close()

def update_mcp_resource_item(item):
    """
    Update one row in mcp_resource.
    Args: item - tuple of fields to update
    Returns: update success (bool)
    """

    dic = dict(item)
    for k,v in dic.items():
        logger.info("key: %s value: %s", k, v)

    if 'name' not in dic.keys():
        logger.info(f"ERR: Missing name")
        return False
    name = dic['name']
    del dic['name']


    # Check whether the table exists
    if not check_mcp_resource_exists():
        create_mcp_resource_table()


    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        # -------------------------- 2. Update the row (UPDATE) --------------------------
        set_clause = ", ".join([f"{field} = %s" for field in dic.keys()])
        params = tuple(dic.values()) + (name,)

        update_sql = f"UPDATE mcp_resource SET {set_clause} WHERE name = %s"
        cursor.execute(update_sql, (params))  # Parameters must be a tuple; single param needs a comma

    # -------------------------- Exception handling --------------------------
    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
    finally:
        # -------------------------- 3. Close connection (always) --------------------------
        if cursor:
            cursor.close()
        if conn:
            conn.close()


    logger.info(f"cursor.rowcount: {cursor.rowcount}")
    logger.info(f" --- Database mcp_resource update OK --- ")
    return True


# ==================== health_status column migration and update helpers ====================
_mcp_health_columns_ensured = False


def _ensure_mcp_health_columns():
    """Add the health_status column to mcp_resource (compatible with existing tables).

    Runs SHOW COLUMNS + conditional ALTER TABLE once on first use per process;
    subsequent calls short-circuit via a module-level flag with zero overhead.
    """
    global _mcp_health_columns_ensured
    if _mcp_health_columns_ensured:
        return

    conn = None
    cursor = None
    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)
        cursor.execute("SHOW COLUMNS FROM mcp_resource")
        existing = {row["Field"] for row in cursor.fetchall()}

        if "health_status" not in existing:
            try:
                cursor.execute(
                    "ALTER TABLE mcp_resource ADD COLUMN health_status "
                    "TINYINT DEFAULT 0 COMMENT '0=unhealthy 1=healthy'"
                )
                logger.info(f"{file_name}: Added column health_status to mcp_resource")
            except MySQLError:
                pass  # Another thread already added it concurrently

        # Probe latency column: write latency together when health flips (or on first init).
        # NULL means "never measured", distinct from a measured 0s; absent from legacy DDL.
        if "probe_latency_seconds" not in existing:
            try:
                cursor.execute(
                    "ALTER TABLE mcp_resource ADD COLUMN probe_latency_seconds "
                    "DOUBLE DEFAULT NULL COMMENT 'Last probe latency in seconds; NULL=not measured yet'"
                )
                logger.info(f"{file_name}: Added column probe_latency_seconds to mcp_resource")
            except MySQLError:
                pass  # Another thread already added it concurrently

        _mcp_health_columns_ensured = True
        logger.info(f"{file_name}: mcp_resource health_status column ensured")
    except MySQLError as e:
        logger.info(f"{file_name}: mcp_resource health column migration failed: {e}")
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()


def update_mcp_resource_health(name, healthy, probe_latency_seconds=None):
    """Update health_status in mcp_resource by name (optionally writes probe latency).

    Args:
            name:    MCP Server name (WHERE condition)
            healthy: True/False -> writes health_status 1/0
            probe_latency_seconds: probe latency in seconds; None means do not update this column
    Returns:
        True/False
    """
    _ensure_mcp_health_columns()

    conn = None
    cursor = None
    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        # Latency and health are written in the same UPDATE (caller triggers on flip or first init)
        sql = "UPDATE mcp_resource SET health_status = %s"
        params: list = [1 if healthy else 0]
        if probe_latency_seconds is not None:
            sql += ", probe_latency_seconds = %s"
            params.append(float(probe_latency_seconds))
        sql += " WHERE name = %s"
        params.append(name)
        cursor.execute(sql, tuple(params))

        if cursor.rowcount:
            logger.info(f"{file_name}: mcp_resource health updated: {name} healthy={healthy}")
        else:
            logger.info(f"{file_name}: mcp_resource health update skipped (no row matched): {name}")

    except MySQLError as e:
        logger.info(f"{file_name}: update_mcp_resource_health failed for '{name}': {e}")
        return False
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()

    return True
	



