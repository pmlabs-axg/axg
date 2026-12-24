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


def check_agent_resource_exists():
    """
    Check whether the agent_resource table exists.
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
        data = (DB_CONFIG['database'], 'agent_resource')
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


def check_agent_resource_item_exists(url):
    """Check whether a row with the given url exists in agent_resource.

    Used as a recheck before probe writeback: the A2A agent may have been unregistered (hard deleted)
    during probing; in that case skip all writebacks so deleted agents are not resurrected.

    Args:
            url: Agent URL (WHERE condition)
    Returns:
        True/False
    """
    conn = None
    cursor = None
    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)
        sql = "SELECT 1 FROM agent_resource WHERE url = %s LIMIT 1"
        cursor.execute(sql, (url,))
        row = cursor.fetchone()
        return row is not None
    except MySQLError as e:
        logger.info(f"{file_name}: check_agent_resource_item_exists failed for '{url}': {e}")
        return True  # Be conservative on query errors: do not block normal writeback
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()



def create_agent_resource_table():
    """
    Create the agent_resource table.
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
        CREATE TABLE IF NOT EXISTS agent_resource (
            id INT AUTO_INCREMENT PRIMARY KEY,
            url VARCHAR(200) NOT NULL,
            name VARCHAR(200) NOT NULL,
            auth_type INT,
            apikey_token VARCHAR(200),
            client_id VARCHAR(200),
            client_secret VARCHAR(200),
            port INT NOT NULL,
            gw_apikey_token VARCHAR(1000),
            gw_client_id VARCHAR(200),
            gw_client_secret VARCHAR(200),
            instance_id VARCHAR(200),
            success_rate DOUBLE DEFAULT NULL,
            tokens INT DEFAULT NULL,
            update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            INDEX idx_name (name)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
        """
        cursor.execute(sql)
        logger.info(f"{file_name}: Database agent_resource table create successful!")

    # -------------------------- Exception handling --------------------------
    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")

    finally:
        # -------------------------- 3. Close connection (always) --------------------------
        if cursor:
            cursor.close()
        if conn:
            conn.close()



def find_agent_resource_item_by_url(url):
    """
    Query one row from agent_resource.
    Args: url - row url
    Returns: (ok, row dict)
    """

    # Check whether the table exists
    if not check_agent_resource_exists():
        logger.info(f" --- Table agent_resource doesn't exists --- ")
        return False, None

    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)


        # -------------------------- 2. Query the row (SELECT) --------------------------
        select_cond_sql = "SELECT * FROM agent_resource WHERE url = %s"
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
        logger.info(f" --- Database agent_resource find OK --- ")
        return True, row
    else:
        logger.info(f" --- Database agent_resource find None --- ")
        return False, None

def find_agent_resource_item_by_name(name):
    """
    Query one row from agent_resource.
    Args: name - the agentName
    Returns: (ok, row dict)
    """

    # Check whether the table exists
    if not check_agent_resource_exists():
        logger.info(f" --- Table agent_resource doesn't exists --- ")
        return False, None

    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)


        # -------------------------- 2. Query the row (SELECT) --------------------------
        select_cond_sql = "SELECT * FROM agent_resource WHERE name = %s"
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
        logger.info(f" --- Database agent_resource find OK --- ")
        return True, row
    else:
        logger.info(f" --- Database agent_resource find None --- ")
        return False, None

def find_all_agent_resource_item():
    """
    Query all rows from agent_resource.
    Returns: (ok, list of row dicts)
    """

    # Check whether the table exists
    if not check_agent_resource_exists():
        logger.info(f" --- Table agent_resource doesn't exists --- ")
        return False, None

    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)


        # -------------------------- 2. Query the rows (SELECT) --------------------------
        select_all_sql = "SELECT * FROM agent_resource"
        cursor.execute(select_all_sql)  # Parameters must be a tuple; single param needs a comma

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
        logger.info(f" --- Database agent_resource find {count} items --- ")
        return True, all_data
    else:
        logger.info(f" --- Database agent_resource is empty --- ")
        return True, []  # True with empty list means query succeeded but no data

def insert_agent_resource_item(item):
    """
    Insert one row into agent_resource.
    Args: item - tuple of row fields
    Returns: insertion success (bool)
    """


    dic = dict(item)
    # Registered means healthy: explicitly set health_status=1, matching vector store insert healthy=True
    dic.setdefault('health_status', 1)
    logger.info(f"url: {dic['url']}")
    logger.info(f"port: {dic['port']}")



    # Check whether the table exists
    if not check_agent_resource_exists():
        create_agent_resource_table()
    # Ensure the health_status column exists (DDL lacks it; add it for legacy and new tables,
    # otherwise the INSERT below would fail with Unknown column)
    _ensure_agent_health_columns()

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
        insert_sql = f"INSERT INTO agent_resource ({set_clause}) VALUES ({set_values})"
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
        logger.info(f" --- Database agent_resource insert OK --- ")
        return True
    else:
        logger.info(f" --- Database agent_resource insert Fail --- ")
        return False



def delete_agent_resource_item(url):
    """
    Delete one row from agent_resource.
    Args: url - row url
    Returns: deletion success (bool)
    """

    # Check whether the table exists
    if not check_agent_resource_exists():
        logger.info(f" --- Table agent_resource doesn't exists --- ")
        return False


    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        # -------------------------- 2. Delete the row (DELETE) --------------------------
        delete_sql = "DELETE FROM agent_resource WHERE url = %s"
        cursor.execute(delete_sql, url)


    # -------------------------- Exception handling --------------------------
    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
    finally:
        # -------------------------- 3. Close connection (always) --------------------------
        if cursor:
            cursor.close()
        if conn:
            conn.close()

def update_agent_resource_item(item):
    """
    Update one row in agent_resource.
    Args: item - tuple of fields to update
    Returns: update success (bool)
    """

    dic = dict(item)
    for k,v in dic.items():
        logger.info("key: %s value: %s", k, v)

    if 'url' not in dic.keys():
        logger.info(f"ERR: Missing url")
        return False
    url = dic['url']
    del dic['url']


    # Check whether the table exists
    if not check_agent_resource_exists():
        create_agent_resource_table()


    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        # -------------------------- 2. Update the row (UPDATE) --------------------------
        set_clause = ", ".join([f"{field} = %s" for field in dic.keys()])
        params = tuple(dic.values()) + (url,)

        update_sql = f"UPDATE agent_resource SET {set_clause} WHERE url = %s"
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


    logger.info(f" --- Database agent_resource update OK --- ")
    return True


# ==================== health_status column migration and update helpers ====================
_agent_health_columns_ensured = False


def _ensure_agent_health_columns():
    """Add the health_status column to agent_resource (compatible with existing tables).

    Runs SHOW COLUMNS + conditional ALTER TABLE once on first use per process;
    subsequent calls short-circuit via a module-level flag with zero overhead.
    """
    global _agent_health_columns_ensured
    if _agent_health_columns_ensured:
        return

    conn = None
    cursor = None
    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)
        cursor.execute("SHOW COLUMNS FROM agent_resource")
        existing = {row["Field"] for row in cursor.fetchall()}

        if "health_status" not in existing:
            try:
                cursor.execute(
                    "ALTER TABLE agent_resource ADD COLUMN health_status "
                    "TINYINT DEFAULT 0 COMMENT '0=unhealthy 1=healthy'"
                )
                logger.info(f"{file_name}: Added column health_status to agent_resource")
            except MySQLError:
                pass  # Another thread already added it concurrently

        # Probe latency column: write latency together when health flips (or on first init).
        # NULL means "never measured", distinct from a measured 0s; absent from legacy DDL.
        if "probe_latency_seconds" not in existing:
            try:
                cursor.execute(
                    "ALTER TABLE agent_resource ADD COLUMN probe_latency_seconds "
                    "DOUBLE DEFAULT NULL COMMENT 'Last probe latency in seconds; NULL=not measured yet'"
                )
                logger.info(f"{file_name}: Added column probe_latency_seconds to agent_resource")
            except MySQLError:
                pass  # Another thread already added it concurrently

        _agent_health_columns_ensured = True
        logger.info(f"{file_name}: agent_resource health_status column ensured")
    except MySQLError as e:
        logger.info(f"{file_name}: agent_resource health column migration failed: {e}")
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()


def update_agent_resource_health(url, healthy, probe_latency_seconds=None):
    """Update health_status in agent_resource by url (optionally writes probe latency).

    Args:
            url:     Agent URL (WHERE condition)
            healthy: True/False -> writes health_status 1/0
            probe_latency_seconds: probe latency in seconds; None means do not update this column
    Returns:
        True/False
    """
    _ensure_agent_health_columns()

    conn = None
    cursor = None
    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        # Latency and health are written in the same UPDATE (caller triggers on flip or first init)
        sql = "UPDATE agent_resource SET health_status = %s"
        params: list = [1 if healthy else 0]
        if probe_latency_seconds is not None:
            sql += ", probe_latency_seconds = %s"
            params.append(float(probe_latency_seconds))
        sql += " WHERE url = %s"
        params.append(url)
        cursor.execute(sql, tuple(params))

        if cursor.rowcount:
            logger.info(f"{file_name}: agent_resource health updated: {url} healthy={healthy}")
        else:
            logger.info(f"{file_name}: agent_resource health update skipped (no row matched): {url}")

    except MySQLError as e:
        logger.info(f"{file_name}: update_agent_resource_health failed for '{url}': {e}")
        return False
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()

    return True

