import logging
import pymysql
from pymysql import MySQLError

from pathlib import Path

logger = logging.getLogger(__name__)

file_name = Path(__file__).resolve().stem

from init.agw_init_db import db_config

DB_CONFIG = db_config()

def create_agent_skill_mapping_table():
    conn = None
    cursor = None
    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)
        sql = """
        CREATE TABLE IF NOT EXISTS agent_skill_mapping (
            id INT AUTO_INCREMENT PRIMARY KEY,
            agent_instance_name VARCHAR(200) NOT NULL UNIQUE,
            skill_signature VARCHAR(200) NOT NULL,
            agent_name VARCHAR(200) NOT NULL,
            update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
        """
        cursor.execute(sql)
        logger.info(f"{file_name}: Database agent_skill_mapping table create successful!")
    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()
