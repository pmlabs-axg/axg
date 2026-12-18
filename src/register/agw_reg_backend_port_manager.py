import logging
import pymysql
from pymysql import MySQLError

from pathlib import Path

logger = logging.getLogger(__name__)

file_name = Path(__file__).resolve().stem

PORT_START = 61000
PORT_END = 62001

from init.agw_init_db import db_config

DB_CONFIG = db_config()


def create_backend_port_manager_table():
    conn = None
    cursor = None
    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)
        sql = """
        CREATE TABLE IF NOT EXISTS backend_port_manager (
            num INT AUTO_INCREMENT PRIMARY KEY,
            is_used TINYINT DEFAULT 0,
            sys_used TINYINT DEFAULT 0,
            update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
        """
        cursor.execute(sql)
        logger.info(f"{file_name}: Database backend_port_manager table create successful!")

        init_sql = """
        INSERT IGNORE INTO backend_port_manager (num, is_used)
        VALUES (%s, 0)
        """
        port_values = [(port,) for port in range(PORT_START, PORT_END)]
        cursor.executemany(init_sql, port_values)
        logger.info(f"{file_name}: Database backend_port_manager table initialization successful!")

    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()
