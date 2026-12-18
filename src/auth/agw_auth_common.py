import logging
from typing import Dict, Any

logger = logging.getLogger(__name__)

API_KEY_AUTH_TYPE = "APIKey"

from init.agw_init_db import db_config

SQL_AGENTGW_GLOBAL_CONFIG = db_config(autocommit=None)
def handle_database_error(e: Exception) -> Dict[str, Any]:
    """Unified database exception handler."""
    error_code = getattr(e, 'args', [None])[0]
    if error_code == 1146:
        error_msg = "The database table does not exist; query failed"
    elif error_code == 1045:
        error_msg = "Database login failed; insufficient permissions"
    elif error_code == 1205:
        error_msg = "A deadlock occurred in the database; query failed"
    else:
        error_msg = f"Database operation failed: {e}"
    logger.info(error_msg)
    return {"success": False, "message": error_msg, "data": None}