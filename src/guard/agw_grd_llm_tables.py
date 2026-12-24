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


# ============================================================
#  guard_model table: model name + credentials
# ============================================================

def check_guard_model_exists():
    """
    Check whether the guard_model table exists.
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
        data = (DB_CONFIG['database'], 'guard_model')
        cursor.execute(sql, data)

    # -------------------------- Exception handling --------------------------
    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
        return False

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


def create_guard_model_table():
    """
    Create the guard_model table.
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
        CREATE TABLE IF NOT EXISTS guard_model (
            id INT AUTO_INCREMENT PRIMARY KEY,
            model VARCHAR(100) NOT NULL COMMENT 'model name',
            apiKey VARCHAR(200) DEFAULT '' COMMENT 'provider api key',
            baseurl VARCHAR(500) DEFAULT '' COMMENT 'provider base url',
            description VARCHAR(500) DEFAULT '' COMMENT 'model description',
            UNIQUE KEY uk_model (model)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
        """
        cursor.execute(sql)
        logger.info(f"{file_name}: Database guard_model table create successful!")

    # -------------------------- Exception handling --------------------------
    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")

    finally:
        # -------------------------- 3. Close connection (always) --------------------------
        if cursor:
            cursor.close()
        if conn:
            conn.close()


def find_guard_model_item_by_id(id):
    """
    Query one row from guard_model.
    Args: id - row id
    Returns: (ok, row dict)
    """

    # Check whether the table exists
    if not check_guard_model_exists():
        logger.info(f" --- Table guard_model doesn't exists --- ")
        return False, None

    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        # -------------------------- 2. Query the row (SELECT) --------------------------
        select_cond_sql = "SELECT * FROM guard_model WHERE id = %s"
        cursor.execute(select_cond_sql, (id,))

        cond_data = cursor.fetchall()
        count = len(cond_data)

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

    if count == 1:
        row = cond_data[0]
        logger.info(f" --- Database guard_model find OK --- ")
        return True, row
    else:
        logger.info(f" --- Database guard_model find None --- ")
        return False, None


def find_guard_model_item_by_model(model):
    """
    Query guard_model rows by model.
    Args: model - model name
    Returns: (ok, row dict)
    """

    # Check whether the table exists
    if not check_guard_model_exists():
        logger.info(f" --- Table guard_model doesn't exists --- ")
        return False, None

    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        # -------------------------- 2. Query the row (SELECT) --------------------------
        select_cond_sql = "SELECT * FROM guard_model WHERE model = %s"
        cursor.execute(select_cond_sql, (model,))

        cond_data = cursor.fetchall()
        count = len(cond_data)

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

    if count >= 1:
        logger.info(f" --- Database guard_model find {count} item(s) by model={model} --- ")
        if count == 1:
            return True, cond_data[0]
        return True, cond_data
    else:
        logger.info(f" --- Database guard_model find None --- ")
        return False, None


def find_all_guard_model_item():
    """
    Query all rows from guard_model.
    Returns: (ok, list of row dicts)
    """

    # Check whether the table exists
    if not check_guard_model_exists():
        logger.info(f" --- Table guard_model doesn't exists --- ")
        return False, None

    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        # -------------------------- 2. Query the rows (SELECT) --------------------------
        select_all_sql = "SELECT * FROM guard_model"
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
        logger.info(f" --- Database guard_model find {count} items --- ")
        return True, all_data
    else:
        logger.info(f" --- Database guard_model is empty --- ")
        return True, []


def insert_guard_model_item(item):
    """
    Insert one row into guard_model.
    Args: item - tuple or dict of row fields
    Returns: insertion success (bool)
    """

    dic = dict(item)

    # Check whether the table exists
    if not check_guard_model_exists():
        create_guard_model_table()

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
        insert_sql = f"INSERT INTO guard_model ({set_clause}) VALUES ({set_values})"
        insert_data = (params)

        cursor.execute(insert_sql, insert_data)

    # -------------------------- Exception handling --------------------------
    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
        return False
    finally:
        # -------------------------- 3. Close connection (always) --------------------------
        if cursor:
            cursor.close()
        if conn:
            conn.close()

    if cursor.rowcount:
        logger.info(f" --- Database guard_model insert OK --- ")
        return True
    else:
        logger.info(f" --- Database guard_model insert Fail --- ")
        return False


def delete_guard_model_item(id):
    """
    Delete one row from guard_model (by id).
    Args: id - row id
    Returns: deletion success (bool)
    """

    # Check whether the table exists
    if not check_guard_model_exists():
        logger.info(f" --- Table guard_model doesn't exists --- ")
        return False

    conn = None
    cursor = None

    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        delete_sql = "DELETE FROM guard_model WHERE id = %s"
        cursor.execute(delete_sql, (id,))

    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
        return False
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()

    if cursor.rowcount:
        logger.info(f" --- Database guard_model delete OK --- ")
        return True
    else:
        logger.info(f" --- Database guard_model delete Fail --- ")
        return False


def delete_guard_model_item_by_model(model):
    """
    Delete one row from guard_model (by model).
    Args: model - model name
    Returns: deletion success (bool)
    """

    # Check whether the table exists
    if not check_guard_model_exists():
        logger.info(f" --- Table guard_model doesn't exists --- ")
        return False

    conn = None
    cursor = None

    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        delete_sql = "DELETE FROM guard_model WHERE model = %s"
        cursor.execute(delete_sql, (model,))

    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
        return False
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()

    if cursor.rowcount:
        logger.info(f" --- Database guard_model delete OK (model={model}) --- ")
        return True
    else:
        logger.info(f" --- Database guard_model delete Fail --- ")
        return False


def update_guard_model_item(item):
    """
    Update one row in guard_model.
    Args: item - tuple or dict of fields to update (must contain id)
    Returns: update success (bool)
    """

    dic = dict(item)

    if 'id' not in dic.keys():
        logger.info(f"ERR: Missing id")
        return False
    id = dic['id']
    del dic['id']

    # Check whether the table exists
    if not check_guard_model_exists():
        create_guard_model_table()

    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        # -------------------------- 2. Update the row (UPDATE) --------------------------
        set_clause = ", ".join([f"{field} = %s" for field in dic.keys()])
        params = tuple(dic.values()) + (id,)

        update_sql = f"UPDATE guard_model SET {set_clause} WHERE id = %s"
        cursor.execute(update_sql, (params))

    # -------------------------- Exception handling --------------------------
    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
    finally:
        # -------------------------- 3. Close connection (always) --------------------------
        if cursor:
            cursor.close()
        if conn:
            conn.close()

    logger.info(f" --- Database guard_model update OK --- ")
    return True


def upsert_guard_model_item(item):
    """
    Idempotent write into guard_model: check by model,
    update apiKey/baseurl when present, otherwise insert a new row.

    Args: dict item; must contain model, may contain apiKey/baseurl
    Returns: (True, "insert"/"update") or (False, err_msg)
    """
    dic = dict(item)
    model_name = dic.get("model", "")
    if not model_name:
        msg = "upsert_guard_model_item: missing 'model' field"
        logger.info(f"ERR: {msg}")
        return False, msg

    ok, row = find_guard_model_item_by_model(model_name)
    if ok and row:
        # Existing -> update credential fields by id
        update_item = {"id": row["id"]}
        if "apiKey" in dic:
            update_item["apiKey"] = dic["apiKey"]
        if "baseurl" in dic:
            update_item["baseurl"] = dic["baseurl"]
        if update_guard_model_item(update_item):
            return True, "update"
        return False, f"update guard_model failed for model={model_name}"

    # Missing -> insert a new row
    if insert_guard_model_item(dic):
        return True, "insert"
    return False, f"insert guard_model failed for model={model_name}"



# ============================================================
#  guard_llm_config table: LLM Guard config (single row, id=1)
# ============================================================

def check_guard_llm_config_exists():
    """
    Check whether the guard_llm_config table exists.
    Args: none
    Returns: True/False
    """

    conn = None
    cursor = None

    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        sql = """
        SELECT COUNT(*) as count
        FROM information_schema.tables
        WHERE table_schema = %s
        AND table_name = %s
        """
        data = (DB_CONFIG['database'], 'guard_llm_config')
        cursor.execute(sql, data)

    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
        return False

    finally:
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


def create_guard_llm_config_table():
    """
    Create the guard_llm_config table.
    Args: none
    Returns: none
    """

    conn = None
    cursor = None

    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        sql = """
        CREATE TABLE IF NOT EXISTS guard_llm_config (
            id INT AUTO_INCREMENT PRIMARY KEY,
            enabled BOOLEAN NOT NULL DEFAULT FALSE COMMENT 'true/false',
            directions VARCHAR(100) DEFAULT '' COMMENT 'input,output comma separated',
            model_kind VARCHAR(20) NOT NULL DEFAULT 'general' COMMENT 'general',
            model_name VARCHAR(100) DEFAULT NULL COMMENT 'model name',
            mode VARCHAR(20) DEFAULT NULL COMMENT 'deprecated, reserved'
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
        """
        cursor.execute(sql)
        logger.info(f"{file_name}: Database guard_llm_config table create successful!")

    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")

    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()


def upsert_guard_llm_config(item):
    """
    Insert or update guard_llm_config (always one row, id=1).
    Args: item - tuple or dict of row fields
    Returns: True/False
    """

    dic = dict(item)

    if not check_guard_llm_config_exists():
        create_guard_llm_config_table()

    conn = None
    cursor = None

    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        # Check whether a row already exists
        cursor.execute("SELECT COUNT(*) as count FROM guard_llm_config")
        row = cursor.fetchone()
        count = row['count'] if isinstance(row, dict) else row[0]

        if count == 0:
            # Insert
            set_clause = ", ".join([f"{field}" for field in dic.keys()])
            set_values = ", ".join(["%s"] * len(dic))
            params = tuple(dic.values())
            cursor.execute('SET NAMES utf8mb4')
            insert_sql = f"INSERT INTO guard_llm_config ({set_clause}) VALUES ({set_values})"
            cursor.execute(insert_sql, params)
        else:
            # Update the first row
            set_clause = ", ".join([f"{field} = %s" for field in dic.keys()])
            params = tuple(dic.values())
            update_sql = f"UPDATE guard_llm_config SET {set_clause} LIMIT 1"
            cursor.execute(update_sql, params)

    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
        return False
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()

    if cursor.rowcount:
        logger.info(f" --- Database guard_llm_config upsert OK --- ")
        return True
    else:
        logger.info(f" --- Database guard_llm_config upsert Fail --- ")
        return False


def find_guard_llm_config():
    """
    Query guard_llm_config (single row).
    Returns: (True, dict) or (False, None)
    """

    if not check_guard_llm_config_exists():
        logger.info(f" --- Table guard_llm_config doesn't exists --- ")
        return False, None

    conn = None
    cursor = None

    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        cursor.execute("SELECT * FROM guard_llm_config LIMIT 1")
        cond_data = cursor.fetchall()

    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
        return False, None
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()

    if len(cond_data) == 1:
        row = cond_data[0]
        logger.info(f" --- Database guard_llm_config find OK --- ")
        return True, row
    else:
        logger.info(f" --- Database guard_llm_config is empty --- ")
        return False, None


def delete_guard_llm_config():
    """
    Clear the guard_llm_config table.
    Returns: True/False
    """

    if not check_guard_llm_config_exists():
        logger.info(f" --- Table guard_llm_config doesn't exists --- ")
        return False

    conn = None
    cursor = None

    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        cursor.execute("DELETE FROM guard_llm_config")

    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
        return False
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()

    logger.info(f" --- Database guard_llm_config delete OK --- ")
    return True


# -------------------------- Test examples --------------------------
if __name__ == "__main__":

    item1 = (['model', 'example-model'],
            ['apiKey', 'REPLACE_WITH_API_KEY'],
            ['baseurl', 'https://api.example.com/v1']
            )

    insertRet = insert_guard_model_item(item1)
    logger.info(f"insertRet: {insertRet}")

    findRet, row = find_guard_model_item_by_model('example-model')
    logger.info(f"findRet: {findRet}, row: {row}")

    # ---------- guard_llm_config ----------
    cfg = (['enabled', True],
           ['directions', 'input,output'],
           ['model_kind', 'general'],
           ['model_name', 'example-model'],
           ['mode', None]
           )
    upsertRet = upsert_guard_llm_config(cfg)
    logger.info(f"upsertRet: {upsertRet}")

    findRet, row = find_guard_llm_config()
    logger.info(f"findRet: {findRet}, row: {row}")
