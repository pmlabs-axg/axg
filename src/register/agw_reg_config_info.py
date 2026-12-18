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

def create_config_info_table():
    """
    Create the config_info table.
    Args: none
    Returns: none

    Note: this module now owns table creation after the legacy config center was removed.
    Only columns used by the application are kept (data_id / app_name / content);
    server-specific columns such as group_id, tenant_id, md5 are no longer included.
    """

    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        # -------------------------- 2. Create the table --------------------------
        sql = """
        CREATE TABLE IF NOT EXISTS config_info (
            id BIGINT NOT NULL AUTO_INCREMENT,
            data_id VARCHAR(255) NOT NULL,
            app_name VARCHAR(255) NOT NULL,
            content LONGTEXT NOT NULL,
            gmt_create DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            gmt_modified DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            KEY idx_config_info_data_id (data_id),
            KEY idx_config_info_app_name (app_name)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
        """
        cursor.execute(sql)
        logger.info(f"{file_name}: Database config_info table create successful!")
    
    # -------------------------- Exception handling --------------------------
    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")

    finally:
        # -------------------------- 3. Close connection (always) --------------------------
        if cursor:
            cursor.close()
        if conn:
            conn.close()


def find_config_info_item(app_name):
    """
    Query one row from config_info.
    Args: app_name - the app_name of the row
    Returns: (ok, row dict)
    """

    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)


        # -------------------------- 2. Query the row (SELECT) --------------------------
        select_cond_sql = "SELECT * FROM config_info WHERE app_name = %s"
        cursor.execute(select_cond_sql, (app_name,))  # Parameters must be a tuple; single param needs a comma

        cond_data = cursor.fetchall()
        count = len(cond_data)
        if count >= 1:
            row = cond_data[0]
            logger.info(f" --- Database config_info find OK --- ")
            return True, row
        else:
            logger.info(f" --- Database config_info find None --- ")
            return False, None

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



def insert_config_info_item(app_name, agent_card):
    """
    Insert one row into config_info.
    Args: app_name - the app_name; agent_card - the content (JSON string)
    Returns: insertion success (bool)
    """

    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)



        # -------------------------- 2. Insert the row (INSERT) --------------------------
        cursor.execute('SET NAMES utf8mb4')
        insert_sql = "INSERT INTO config_info (data_id, app_name, content) VALUES (%s, %s, %s)"
        insert_data = (app_name, app_name, agent_card.replace('\n', '').replace('  "','"'))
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
        logger.info(f" --- Database config_info insert OK --- ")
        return True
    else:
        logger.info(f" --- Database config_info insert Fail --- ")
        return False



def delete_config_info_item(app_name):
    """
    Delete one row from config_info.
    Args: app_name - the app_name of the row
    Returns: deletion success (bool)
    """

    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        # -------------------------- 2. Delete the row (DELETE) --------------------------
        delete_sql = "DELETE FROM config_info WHERE app_name = %s"
        cursor.execute(delete_sql, app_name)

    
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
        logger.info(f" --- Database config_info delete OK --- ")
        return True
    else:
        logger.info(f" --- Database config_info delete Fail --- ")
        return False



def update_config_info_item(app_name, agent_card):
    """
    Update one row in config_info.
    Args: app_name - the app_name; agent_card - the new content (JSON string)
    Returns: update success (bool)
    """

    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)


        # -------------------------- 2. Update the row (UPDATE) --------------------------
        update_sql = "UPDATE config_info SET content = %s WHERE app_name = %s"
        cursor.execute(update_sql, (agent_card, app_name))  # Parameters must be a tuple; single param needs a comma
    
    # -------------------------- Exception handling --------------------------
    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
    finally:
        # -------------------------- 3. Close connection (always) --------------------------
        if cursor:
            cursor.close()
        if conn:
            conn.close()

    logger.info(f" --- Database config_info update OK --- ")
    return True

    


