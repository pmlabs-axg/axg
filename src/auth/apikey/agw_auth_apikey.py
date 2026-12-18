import logging
import pymysql
from pymysql import Error
from typing import Dict, Any
import secrets
from auth.agw_auth_common import handle_database_error
from auth.agw_auth_common import API_KEY_AUTH_TYPE,SQL_AGENTGW_GLOBAL_CONFIG

logger = logging.getLogger(__name__)

DB_API_KEY_LENGTH = 200
API_KEY_PREFIX = "sk_"

def generate_api_key() -> str:
    """Generate an API key: sk_ + 40 hex chars (43 characters total)."""
    return f"{API_KEY_PREFIX}{secrets.token_hex(20)}"
def validate_api_key(api_key: str) -> Dict[str, Any]:
    """Unified parameter validation logic."""
    if not api_key or not isinstance(api_key, str):
        return {"success": False, "message": "API Key cannot be empty and must be string.", "data": None}
    if len(api_key) > DB_API_KEY_LENGTH:
        return {"success": False, "message": f"The length of API Key exceeds {DB_API_KEY_LENGTH}.(current:{len(api_key)})", "data": None}
    return {"success": True, "message": "", "data": None}
def insert_api_key_to_db(
    api_key: str
) -> Dict[str, Any]:
    
    validation_result = validate_api_key(api_key)
    if not validation_result["success"]:
        return validation_result
    
    # All fields except the API key and auth_type are empty.
    expires = 0
    scopes = ""
    token_type = ""
    auth_type = API_KEY_AUTH_TYPE
    try:
        with pymysql.connect(**SQL_AGENTGW_GLOBAL_CONFIG) as connection:
            with connection.cursor() as cursor:
                insert_sql = """
                INSERT INTO rx_token_table (token, auth_type, expires, scopes, token_type)
                VALUES (%s, %s, %s, %s, %s);
                """
                cursor.execute(insert_sql, (api_key, auth_type, expires, scopes, token_type))
                connection.commit()
                return {
                    "success": True,
                    "message": "API Key has been written to the database successfully.",
                    "data": {"token": api_key, 
                             "auth_type": auth_type, 
                             "expires": expires, 
                             "scopes": scopes, 
                             "token_type": token_type
                             }
                }
    except Error as e:
        error_msg = f"database operation failed:{e}"
        if "1062" in str(e):  # Duplicate primary key
            error_msg = "API Key already exists, insertion failed."
        logger.info(error_msg)
        return {"success": False, "message": error_msg, "data": None}
    except Exception as e:
        error_msg = f"unknown error:{type(e).__name__} - {e}"
        logger.info(error_msg)
        return {"success": False, "message": error_msg, "data": None}

def delete_api_key_from_db(
    api_key: str
) -> Dict[str, Any]:
    # 1. Parameter validation (same rules as insert).
    validation_result = validate_api_key(api_key)
    if not validation_result["success"]:
        return validation_result

    connection = None
    cursor = None
    try:
        # 2. Use a context manager to manage the connection and cursor.
        with pymysql.connect(**SQL_AGENTGW_GLOBAL_CONFIG) as connection:
            with connection.cursor() as cursor:
                # 3. Check whether the record exists.
                select_sql = "SELECT COUNT(*) FROM rx_token_table WHERE token = %s;"
                cursor.execute(select_sql, api_key)
                count = cursor.fetchone()[0]

                if count == 0:
                    logger.info("API Key not found, delete operation has no effect")
                    return {
                        "success": False,
                        "message": "API Key does not exist, delete failed.",
                        "data": None
                    }
                # 4. Execute the delete.
                delete_sql = "DELETE FROM rx_token_table WHERE token = %s;"
                cursor.execute(delete_sql, api_key)
                connection.commit()

                logger.info("API Key is deleted successfully")
                return {
                    "success": True,
                    "message": "API Key is deleted from rx_token_table successfully",
                    "data": {"token": api_key, "affected_rows": count}
                }
    # 5. Error handling.
    except Error as e:
       return handle_database_error(e)
    except Exception as e:
        error_msg = f"unknown error:{type(e).__name__} - {e}"
        logger.info(error_msg)
        return {"success": False, "message": error_msg, "data": None}
