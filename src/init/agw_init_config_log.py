import logging
import os
from logging.handlers import RotatingFileHandler

DEFAULT_LOG_FILE = os.environ.get("AGW_LOG_FILE", "/var/log/agw.log")


def mask_secret(value) -> str:
    """Mask a secret value for logging."""
    if not value:
        return ""
    text = str(value)
    if len(text) <= 8:
        return "***"
    return f"{text[:4]}...{text[-2:]}"


_SENSITIVE_HINTS = ("token", "apikey", "secret", "password", "authorization", "credential")


def _is_sensitive_key(key) -> bool:
    normalized = str(key).lower().replace("_", "").replace("-", "")
    return any(hint in normalized for hint in _SENSITIVE_HINTS)


def sanitize_payload(value, max_len: int = 500):
    """Return a log-safe copy of JSON-like data with sensitive fields masked."""
    if isinstance(value, dict):
        return {
            k: (mask_secret(v) if _is_sensitive_key(k) else sanitize_payload(v, max_len))
            for k, v in value.items()
        }
    if isinstance(value, list):
        return [sanitize_payload(v, max_len) for v in value]
    if isinstance(value, str):
        return value if len(value) <= max_len else f"{value[:max_len]}...(len={len(value)})"
    return value


def setup_logging(log_file=None, max_bytes=10 * 1024 * 1024, backup_count=100):
    """Configure the root logger with a rotating file handler."""
    log_file = log_file or DEFAULT_LOG_FILE
    logger = logging.getLogger()
    logger.setLevel(logging.INFO)
    logger.handlers.clear()

    file_handler = RotatingFileHandler(
        log_file,
        maxBytes=max_bytes,
        backupCount=backup_count,
        encoding="utf-8",
    )
    file_handler.setFormatter(logging.Formatter("%(asctime)s - %(levelname)s - %(message)s"))
    logger.addHandler(file_handler)
    return logger
