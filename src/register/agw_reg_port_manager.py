import logging
import pymysql
from pymysql import MySQLError

from pathlib import Path

from .agw_reg_port_utils import is_port_in_use

logger = logging.getLogger(__name__)

file_name = Path(__file__).resolve().stem


# port=3000 is reserved for MCP
# Normal port pool (single registration etc.): 3001 ~ 4000, 1000 ports
PORT_START = 3001
PORT_END = 4001

# All port ranges written at init (normal pool)
ALL_PORT_RANGES = [
    (PORT_START, PORT_END),
]


# -------------------------- Database configuration --------------------------
from init.agw_init_db import db_config

DB_CONFIG = db_config()


def check_port_manager_exists():
    """Check whether the port manager table exists."""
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
        data = (DB_CONFIG['database'], 'port_manager')
        cursor.execute(sql, data)
    
    # -------------------------- Exception handling --------------------------
    except MySQLError as e:
        logger.info(f"{file_name}: Check port_manager table failed: {e}")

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



def create_port_manager_table():
    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        # -------------------------- 2. Create the table --------------------------
        sql = """
        CREATE TABLE IF NOT EXISTS port_manager (
            num INT AUTO_INCREMENT PRIMARY KEY,
            is_used TINYINT DEFAULT 0,
            sys_used TINYINT DEFAULT 0,
            update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
        """
        cursor.execute(sql)
        logger.info(f"{file_name}: Database port_manager table create successful!")


        # Initialize port ranges (normal pool)
        init_sql = """
        INSERT IGNORE INTO port_manager (num, is_used)
        VALUES (%s, 0)
        """

        # Bulk insert normal port pool
        port_values = []
        for _start, _end in ALL_PORT_RANGES:
            port_values.extend((port,) for port in range(_start, _end))
        cursor.executemany(init_sql, port_values)
        logger.info(f"{file_name}: Database port_manager table initialization successful!")
    
    # -------------------------- Exception handling --------------------------
    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")

    finally:
        # -------------------------- 3. Close connection (always) --------------------------
        if cursor:
            cursor.close()
        if conn:
            conn.close()



def allocate_port():

    if not check_port_manager_exists():
        create_port_manager_table()

    num = 0
    loop_OK = False

    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        # -------------------------- 2. Allocate a port --------------------------
        while not loop_OK:
            # Prefer released ports (is_used=0), pick the smallest
            cursor.execute(
                f"SELECT num FROM port_manager WHERE is_used=0 AND sys_used=0 AND num BETWEEN {PORT_START} AND {PORT_END} ORDER BY num LIMIT 1"
            )
            result = cursor.fetchone()
            logger.info(f"cursor.fetchone result: {result}")
            
            if result:
                num = result['num']

                # Check whether the port is used by the OS
                if is_port_in_use(num):
                    cursor.execute("UPDATE port_manager SET sys_used=1 WHERE num=%s", (num,))
                    logger.info(f"Port {num} has Already occupied by the system!")
                else:
                    cursor.execute("UPDATE port_manager SET is_used=1 WHERE num=%s", (num,))
                    logger.info(f"Port {num} has Already occupied by the is_used!")
                    loop_OK = True
            else:
                logger.info("ERR: No available port number, allocation failed!")
                loop_OK = True
              
    
    # -------------------------- Exception handling --------------------------
    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
        return None
    finally:
        # -------------------------- 3. Close connection (always) --------------------------
        if cursor:
            cursor.close()
        if conn:
            conn.close()

    if result:
        logger.info(f"{file_name}: Database port_manager allocate port: {num}")
        return num
    else:
        logger.info(f"{file_name}: Database port_manager no available port number, allocation failed!")
        return None


def release_port(num):

    if num < PORT_START or num > PORT_END:
        logger.info(f"ERR: Port number {num} exceeds {PORT_START} ~ {PORT_END} range, release failed!")
        return False

    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        # -------------------------- 2. Release the port --------------------------
        cursor.execute(
            "UPDATE port_manager SET is_used=0 WHERE num=%s",
            (num,)
        )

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


    # Check whether the update succeeded
    if cursor.rowcount > 0:
        logger.info(f"{file_name}: Database port_manager release port: {num} OK!")
        return True
    else:
        logger.info(f"{file_name}: Database port_manager port number {num} doesn't exist or isn't occupied, release failed!")
        return False


def set_port(num, is_use):

    if num < PORT_START or num > PORT_END:
        logger.info(f"ERR: Port number {num} exceeds {PORT_START} ~ {PORT_END} range, release failed!")
        return False

    conn = None
    cursor = None

    try:
        # -------------------------- 1. Open database connection --------------------------
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        # -------------------------- 2. Release the port --------------------------
        cursor.execute(
            f"UPDATE port_manager SET is_used={is_use} WHERE num=%s",
            (num,)
        )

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


    # Check whether the update succeeded
    if cursor.rowcount > 0:
        logger.info(f"{file_name}: Database port_manager set port: {num} OK!")
        return True
    else:
        logger.info(f"{file_name}: Database port_manager port number {num} doesn't exist or isn't occupied, set failed!")
        return False
