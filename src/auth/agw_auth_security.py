import logging
import pymysql
from pymysql import Error
from typing import Dict, Any, Optional
from auth.agw_auth_common import API_KEY_AUTH_TYPE, SQL_AXG_GLOBAL_CONFIG
from auth.apikey.agw_auth_apikey import generate_api_key, insert_api_key_to_db, delete_api_key_from_db
from auth.agw_auth_common import handle_database_error
from init.agw_init_db import db_config
from init.agw_init_config_log import mask_secret

logger = logging.getLogger(__name__)


SQL_GLOBAL_CONFIG = db_config(database=None, autocommit=None, charset=None)

RX_TOKEN_TABLE_NAME = "rx_token_table"
AGENT_RESOURCE_TABLE_NAME = "agent_resource"

TABLE_SQL_MAP = {
    # Key: value of RX_TOKEN_TABLE_NAME (rx_token_table)
    RX_TOKEN_TABLE_NAME: """
        CREATE TABLE IF NOT EXISTS ${TABLE_NAME} (
            token VARCHAR(200) NOT NULL PRIMARY KEY COMMENT 'Access token, up to 200 chars',
            auth_type VARCHAR(200) NOT NULL COMMENT 'Authentication type, up to 200 chars',
            expires INT UNSIGNED NULL COMMENT 'Expiration timestamp in seconds, unsigned',
            scopes VARCHAR(200) NULL COMMENT 'Permission scopes, up to 200 chars',
            token_type VARCHAR(200) NULL COMMENT 'Token type, up to 200 chars'
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
            """,
            # Key: value of AGENT_RESOURCE_TABLE_NAME (agent_resource)
            AGENT_RESOURCE_TABLE_NAME: """
        CREATE TABLE IF NOT EXISTS ${TABLE_NAME} (
            url VARCHAR(200) NOT NULL COMMENT 'Endpoint URL, up to 200 chars',
            name VARCHAR(200) NOT NULL COMMENT 'Display name, up to 200 chars',
            auth_type VARCHAR(200) NULL COMMENT 'Authentication type, up to 200 chars',
            apikey_token VARCHAR(200) NULL COMMENT 'API key token, up to 200 chars',
            client_id VARCHAR(200) NULL COMMENT 'OAuth2 client ID, up to 200 chars',
            client_secret VARCHAR(200) NULL COMMENT 'OAuth2 client secret, up to 200 chars',
            PRIMARY KEY (url, name)  -- Composite primary key: url + name
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 ROW_FORMAT=DYNAMIC;
    """
}

REGISTER_SECURITY_NONE_TYPE               = 0
REGISTER_SECURITY_API_KEY_TYPE            = 1
REGISTER_SECURITY_OAUTH2_TYPE             = 2
REGISTER_SECURITY_API_KEY_AND_OAUTH2_TYPE = 3

def create_sql_database():
    connection = None
    cursor = None
    try:
        # Connect to MySQL (database not selected yet).
        connection = pymysql.connect(
            **SQL_GLOBAL_CONFIG,
            charset="utf8mb4"
        )
        if connection.open:
            cursor = connection.cursor()
            database_name = db_config()["database"]
            create_db_sql = f"CREATE DATABASE IF NOT EXISTS {database_name} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci"
            cursor.execute(create_db_sql)
    
    except Error as e:
        logger.info(f"operation failed: {e}")
        raise  # Propagate to caller.
    finally:
        # Release resources safely.
        if cursor:
            cursor.close()
        if connection and connection.open:
            connection.close()
            
def create_sql_table(
    table_name: str,
    charset: str = "utf8mb4"
):
    database_name = db_config()["database"]
    # Validate that TABLE_SQL_MAP contains a valid template.
    if table_name not in TABLE_SQL_MAP:
        raise ValueError(f"undefined database table:{table_name}")
    sql_template = TABLE_SQL_MAP[table_name]
    if "${TABLE_NAME}" not in sql_template:
        raise ValueError(f"{table_name} is missing ${{TABLE_NAME}} in TABLE_SQL_MAP")
    
    try:
        # Connect to MySQL (database not selected yet).
        with pymysql.connect(**SQL_GLOBAL_CONFIG, charset=charset) as connection:
            with connection.cursor() as cursor:
                 # Parameterized query to prevent SQL injection.
                cursor.execute(f"USE {database_name}")
                # Replace placeholder and execute the DDL.
                final_sql = sql_template.replace("${TABLE_NAME}", table_name)
                cursor.execute(final_sql)

    except Error as e:
        logger.info(f"operation failed:{e}")
        raise  # Propagate to caller.
            
def query_token_from_db(
    token: str
) -> Dict[str, Any]:  
    try:
        # 1. Database connection (context manager).
        with pymysql.connect(**SQL_AXG_GLOBAL_CONFIG) as connection:
            with connection.cursor(pymysql.cursors.DictCursor) as cursor:
                # 2. Core query: fetch all columns for the token.
                query_sql = """
                SELECT * FROM rx_token_table WHERE token = %s LIMIT 1;
                """
                cursor.execute(query_sql, token)
                # Fetch result (DictCursor returns a dict).
                token_record: Optional[Dict[str, Any]] = cursor.fetchone()

                # 4. Return the raw query result.
                if token_record:
                    return {
                        "success": True,
                        "message": f"Token {mask_secret(token)} query success",
                        "data": token_record  # Full record dict
                    }
                else:
                    return {
                        "success": False,
                        "message": f"Token {mask_secret(token)} not exist",
                        "data": None  # No record
                    }

    # 5. Exception handling.
    except Error as e:
        return handle_database_error(e)
    except Exception as e:
        error_msg = f"unknown error: {type(e).__name__} - {e}"
        logger.info(error_msg)
        return {"success": False, "message": error_msg, "data": None}                

def validate_token(token: str)-> bool:
    if not isinstance(token, str): 
        logger.info("Token is not a string, format error (type={})".format(type(token).__name__))
        return False
    try:
        result = query_token_from_db(token)
    except Exception as e:
        logger.info("query_token_from_db error:{}".format(e))
        return False
    if "success" not in result or result["success"] == False: 
        return False
    if "data" not in  result or "auth_type" not in result["data"]:
        return False
    # Currently only checks whether auth_type is API_KEY.
    if result["data"]["auth_type"] == API_KEY_AUTH_TYPE:
        return True
    return False
def register_security_table(url:str, name:str, auth_type:int)->Dict[str, Any]: 
    logger.info("register_security_table url:{}, name:{}, auth_type:{}".format(url, name, auth_type))
    if not isinstance(auth_type, int) or auth_type != int(auth_type): 
        logger.info("auth_type {} not a vaild integer".format(auth_type))
        return {"result":False}
    if auth_type == REGISTER_SECURITY_NONE_TYPE:
        logger.info("No auth required")
        return {"result":True}
    if auth_type in (REGISTER_SECURITY_API_KEY_TYPE,REGISTER_SECURITY_API_KEY_AND_OAUTH2_TYPE):
        client_id = ""
        client_secret = ""
        api_key = generate_api_key()
        try:
            result = insert_api_key_to_db(api_key)
        except Exception as e:
            logger.info("insert_api_key_to_db error:{}".format(e))
            return {"result":False}
        response = {
            "result":True,
            "apikey_token":api_key,
            "client_id":client_id,
            "client_secret":client_secret
        }
        logger.info("register_security_table result:{}, apikey_token:{}".format(
            response["result"], mask_secret(response.get("apikey_token"))))
        return response
    else:
        logger.info("auth_type {} not supported".format(auth_type))
        return {"result":False}

def unregister_security_table(dict:Dict[str, Any])->bool:
    apikey_token = dict.get("apikey_token")
    if apikey_token:
        if not isinstance(apikey_token, str) or apikey_token == "":
            logger.info("apikey_token {} format error, must be a non-empty string")
            return False
        try:
            result = delete_api_key_from_db(apikey_token)
        except Exception as e:
            logger.info("delete_api_key_from_db error:{}".format(e))
            return False
    
    client_id = dict.get("client_id")
    client_secret = dict.get("client_secret")
    if (client_id is not None and client_id != "") or (client_secret is not None and client_secret != ""):
        logger.info("not support oauth2 yet!")
        return False
    return True
