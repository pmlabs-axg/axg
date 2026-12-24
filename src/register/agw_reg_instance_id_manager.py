import logging
import pymysql
from pymysql import MySQLError

from pathlib import Path

logger = logging.getLogger(__name__)

file_name = Path(__file__).resolve().stem


from init.agw_init_db import db_config

DB_CONFIG = db_config()


def check_instance_id_manager_exists():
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
        cursor.execute(sql, (DB_CONFIG['database'], 'instance_id_manager'))
    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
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


def create_instance_id_manager_table():
    conn = None
    cursor = None
    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)
        sql = """
        CREATE TABLE IF NOT EXISTS instance_id_manager (
            id INT AUTO_INCREMENT PRIMARY KEY,
            agent_name VARCHAR(200) NOT NULL,
            instance_id INT NOT NULL,
            url VARCHAR(500) NOT NULL DEFAULT '',
            is_used TINYINT DEFAULT 0,
            update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            UNIQUE KEY uk_name_id (agent_name, instance_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
        """
        cursor.execute(sql)
        logger.info(f"{file_name}: Database instance_id_manager table create successful!")
    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()


def allocate_instance_id(agent_name, url):
    if not agent_name or not url:
        logger.info(f"ERR: agent_name or url is empty")
        return None

    if not check_instance_id_manager_exists():
        create_instance_id_manager_table()

    conn = None
    cursor = None
    instance_id = None

    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        cursor.execute(
            "SELECT instance_id FROM instance_id_manager WHERE agent_name=%s AND url=%s AND is_used=1",
            (agent_name, url)
        )
        existing = cursor.fetchone()
        if existing:
            logger.info(f"WARN: {agent_name} / {url} already has allocated instance_id {existing['instance_id']}, reject")
            return None

        cursor.execute(
            "SELECT instance_id FROM instance_id_manager WHERE agent_name=%s AND is_used=0 ORDER BY instance_id LIMIT 1",
            (agent_name,)
        )
        result = cursor.fetchone()

        if result:
            instance_id = result['instance_id']
            cursor.execute(
                "UPDATE instance_id_manager SET is_used=1, url=%s WHERE agent_name=%s AND instance_id=%s",
                (url, agent_name, instance_id)
            )
            logger.info(f"Reuse freed instance_id {instance_id} for {agent_name}")
        else:
            cursor.execute(
                "SELECT MAX(instance_id) as max_id FROM instance_id_manager WHERE agent_name=%s",
                (agent_name,)
            )
            result = cursor.fetchone()
            max_id = result['max_id'] if result['max_id'] is not None else 0
            instance_id = max_id + 1

            if instance_id > 4096:
                logger.info(f"ERR: No available instance_id for {agent_name}, max 4096 reached")
                return None

            cursor.execute(
                "INSERT INTO instance_id_manager (agent_name, instance_id, url, is_used) VALUES (%s, %s, %s, 1)",
                (agent_name, instance_id, url)
            )
            logger.info(f"Allocate new instance_id {instance_id} for {agent_name}")

    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
        return None
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()

    logger.info(f"{file_name}: allocate_instance_id OK: {instance_id}")
    return instance_id


def release_instance_id(agent_name, instance_id):
    if not agent_name or instance_id is None:
        return False

    if not check_instance_id_manager_exists():
        return False

    conn = None
    cursor = None

    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        cursor.execute(
            "SELECT is_used FROM instance_id_manager WHERE agent_name=%s AND instance_id=%s",
            (agent_name, instance_id)
        )
        row = cursor.fetchone()
        if not row:
            logger.info(f"WARN: release failed, {agent_name}.instance-{instance_id} not found in table")
            return False
        if row['is_used'] == 0:
            logger.info(f"WARN: release skipped, {agent_name}.instance-{instance_id} already released")
            return True

        cursor.execute(
            "UPDATE instance_id_manager SET is_used=0, url='' WHERE agent_name=%s AND instance_id=%s",
            (agent_name, instance_id)
        )

    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
        return False
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()

    logger.info(f"{file_name}: release_instance_id OK: {agent_name}.instance-{instance_id}")
    return True


def find_instance_id(agent_name, url):
    if not agent_name or not url:
        return None

    if not check_instance_id_manager_exists():
        return None

    conn = None
    cursor = None
    instance_id = None

    try:
        conn = pymysql.connect(**DB_CONFIG)
        cursor = conn.cursor(cursor=pymysql.cursors.DictCursor)

        cursor.execute(
            "SELECT instance_id FROM instance_id_manager WHERE agent_name=%s AND url=%s AND is_used=1",
            (agent_name, url)
        )
        result = cursor.fetchone()
        if result:
            instance_id = result['instance_id']

    except MySQLError as e:
        logger.info(f"{file_name}: Database operation failed: {e}")
        return None
    finally:
        if cursor:
            cursor.close()
        if conn:
            conn.close()

    return instance_id
