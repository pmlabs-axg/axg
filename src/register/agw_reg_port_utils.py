import logging
import socket

logger = logging.getLogger(__name__)


def is_port_in_use(port, host='127.0.0.1'):
    """Check whether a TCP port is already in use."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(1)
        try:
            # connect_ex returns 0 when the connection succeeds (port is open)
            result = s.connect_ex((host, port))
            return result == 0
        except socket.timeout:
            return False
        except Exception as e:
            logger.info(f"ERR: check listening port: {port} {e}")
            return False
