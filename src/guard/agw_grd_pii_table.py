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


def check_guard_pii_exists():
    """
    Check whether the guard_pii table exists.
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
        data = (DB_CONFIG['database'], 'guard_pii')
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



def create_guard_pii_table():
    """
    Create the guard_pii table.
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
        CREATE TABLE IF NOT EXISTS guard_pii (
            id INT AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(100) NOT NULL DEFAULT 'default' COMMENT 'LLM name',
            direction VARCHAR(20) NOT NULL COMMENT 'request, response',
            action VARCHAR(20) NOT NULL COMMENT 'reject, mask',
            isbuiltin BOOLEAN NOT NULL DEFAULT FALSE COMMENT 'true, false',
            keyword VARCHAR(1000) NOT NULL,
            mask VARCHAR(200) DEFAULT NULL,
            priority INT NOT NULL DEFAULT 0 COMMENT '1:reject, 2:mask_default, 3:mask_custom'
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
        """
        cursor.execute(sql)
        logger.info(f"{file_name}: Database guard_pii table create successful!")

    # -------------------------- Exception handling --------------------------
    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")

    finally:
        # -------------------------- 3. Close connection (always) --------------------------
        if cursor:
            cursor.close()
        if conn:
            conn.close()



def find_guard_pii_item_by_id(id):
    """
    Query one row from guard_pii.
    Args: id - row id
    Returns: (ok, row dict)
    """

    # Check whether the table exists
    if not check_guard_pii_exists():
        logger.info(f" --- Table guard_pii doesn't exists --- ")
        return False, None

    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        # -------------------------- 2. Query the row (SELECT) --------------------------
        select_cond_sql = "SELECT * FROM guard_pii WHERE id = %s"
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
        logger.info(f" --- Database guard_pii find OK --- ")
        return True, row
    else:
        logger.info(f" --- Database guard_pii find None --- ")
        return False, None


def find_guard_pii_items_by_direction(direction):
    """
    Query all rows in guard_pii by direction.
    Args: direction (request, response)
    Returns: (ok, list of row dicts)
    """

    # Check whether the table exists
    if not check_guard_pii_exists():
        logger.info(f" --- Table guard_pii doesn't exists --- ")
        return True, []

    conn = None
    cursor = None

    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        select_cond_sql = "SELECT * FROM guard_pii WHERE direction = %s"
        cursor.execute(select_cond_sql, (direction,))

        cond_data = cursor.fetchall()

    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
        return False, None
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()

    logger.info(f" --- Database guard_pii find {len(cond_data)} item(s) by direction={direction} --- ")
    return True, cond_data


def find_guard_pii_items(direction, keyword):
    """
    Query guard_pii rows by direction and keyword.
    Args: direction (request, response), keyword
    Returns: (ok, list of row dicts)
    """

    # Check whether the table exists
    if not check_guard_pii_exists():
        logger.info(f" --- Table guard_pii doesn't exists --- ")
        return False, None

    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        # -------------------------- 2. Query the row (SELECT) --------------------------
        select_cond_sql = "SELECT * FROM guard_pii WHERE direction = %s AND keyword = %s"
        cursor.execute(select_cond_sql, (direction, keyword))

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
        logger.info(f" --- Database guard_pii find {count} item(s) by direction={direction}, keyword={keyword} --- ")
        if count == 1:
            return True, cond_data[0]
        return True, cond_data
    else:
        logger.info(f" --- Database guard_pii find None --- ")
        return False, None


def find_all_guard_pii_item():
    """
    Query all rows in guard_pii.
    Returns: (ok, list of row dicts)
    """

    # Check whether the table exists
    if not check_guard_pii_exists():
        logger.info(f" --- Table guard_pii doesn't exists --- ")
        return False, None

    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        # -------------------------- 2. Query the row (SELECT) --------------------------
        select_all_sql = "SELECT * FROM guard_pii"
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
        logger.info(f" --- Database guard_pii find {count} items --- ")
        return True, all_data
    else:
        logger.info(f" --- Database guard_pii is empty --- ")
        return True, []


def insert_guard_pii_item(item):
    """
    Insert one row into guard_pii.
    Args: item - tuple or dict of row fields
    Returns: insertion success (bool)
    """

    dic = dict(item)

    # Check whether the table exists
    if not check_guard_pii_exists():
        create_guard_pii_table()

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
        insert_sql = f"INSERT INTO guard_pii ({set_clause}) VALUES ({set_values})"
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
        logger.info(f" --- Database guard_pii insert OK --- ")
        return True
    else:
        logger.info(f" --- Database guard_pii insert Fail --- ")
        return False



def delete_guard_pii_item(id):
    """
    Delete one row from guard_pii (by id).
    Args: id - row id
    Returns: deletion success (bool)
    """

    # Check whether the table exists
    if not check_guard_pii_exists():
        logger.info(f" --- Table guard_pii doesn't exists --- ")
        return False

    conn = None
    cursor = None

    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        delete_sql = "DELETE FROM guard_pii WHERE id = %s"
        cursor.execute(delete_sql, (id,))

    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()

    if cursor.rowcount:
        logger.info(f" --- Database guard_pii delete OK --- ")
        return True
    else:
        logger.info(f" --- Database guard_pii delete Fail --- ")
        return False


def delete_guard_pii_item_by_direction(direction):
    """
    Delete all rows in guard_pii for the given direction.
    Args: direction (request, response)
    Returns: deletion success (bool)
    """

    # Check whether the table exists
    if not check_guard_pii_exists():
        logger.info(f" --- Table guard_pii doesn't exists --- ")
        return False

    conn = None
    cursor = None

    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        delete_sql = "DELETE FROM guard_pii WHERE direction = %s"
        cursor.execute(delete_sql, (direction,))

    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()

    if cursor.rowcount:
        logger.info(f" --- Database guard_pii delete OK (direction={direction}, {cursor.rowcount} rows) --- ")
        return True
    else:
        logger.info(f" --- Database guard_pii no rows deleted (direction={direction}) --- ")
        return False


def delete_guard_pii_item_by_condition(direction, keyword):
    """
    Delete one row from guard_pii (by direction and keyword).
    Args: direction (request, response), keyword
    Returns: deletion success (bool)
    """

    # Check whether the table exists
    if not check_guard_pii_exists():
        logger.info(f" --- Table guard_pii doesn't exists --- ")
        return False

    conn = None
    cursor = None

    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        delete_sql = "DELETE FROM guard_pii WHERE direction = %s AND keyword = %s"
        cursor.execute(delete_sql, (direction, keyword))

    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()

    if cursor.rowcount:
        logger.info(f" --- Database guard_pii delete OK (direction={direction}, keyword={keyword}) --- ")
        return True
    else:
        logger.info(f" --- Database guard_pii delete Fail --- ")
        return False



def update_guard_pii_item(item):
    """
    Update one row in guard_pii.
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
    if not check_guard_pii_exists():
        create_guard_pii_table()

    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        # -------------------------- 2. Update the row (UPDATE) --------------------------
        set_clause = ", ".join([f"{field} = %s" for field in dic.keys()])
        params = tuple(dic.values()) + (id,)

        update_sql = f"UPDATE guard_pii SET {set_clause} WHERE id = %s"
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

    logger.info(f" --- Database guard_pii update OK --- ")
    return True



# -------------------------- Test examples --------------------------
if __name__ == "__main__":

    item1 = (['direction', 'request'],
            ['action', 'mask'],
            ['isbuiltin', True],
            ['keyword', 'example-keyword'],
            ['mask', '***']
            )

    insertRet = insert_guard_pii_item(item1)
    logger.info(f"insertRet: {insertRet}")
