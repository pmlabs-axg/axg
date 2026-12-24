#!/bin/bash
# entrypoint.sh - container entrypoint
set -e
echo "=========================================="
echo "    AXG all-in-one container starting"
echo "=========================================="
echo "Start time: $(date)"
echo ""
export PATH=$PATH:/usr/local/bin

echo "Creating system directories..."
mkdir -p /var/log/supervisor /var/run/supervisor
mkdir -p /app/logs/mcp
chmod 755 /var/log/supervisor /var/run/supervisor
chmod 755 /app/logs /app/logs/mcp
# /app/data: runtime data directory (request_log.db and similar from config.yaml)
mkdir -p /app/data

# Initialize the database
/docker-entrypoint-initdb.d/init-db.sh &
echo "Waiting for MySQL to start..."
sleep 10

# ==== Final configuration before starting supervisor ====
echo "Configuring supervisor..."

# Make sure the socket directory exists with the right permissions
mkdir -p /var/run/supervisor
chmod 755 /var/run/supervisor

# Remove any stale socket file
rm -f /var/run/supervisor.sock
cat >> /root/.bashrc << 'EOF'
alias supervisorctl='supervisorctl -c /etc/supervisor/conf.d/supervisord.conf'
alias sctl='supervisorctl -c /etc/supervisor/conf.d/supervisord.conf'
alias sstatus='supervisorctl -c /etc/supervisor/conf.d/supervisord.conf status'
EOF

# Apply the aliases immediately
source /root/.bashrc 2>/dev/null || true
# ====================================

echo "Starting all services..."
exec /usr/bin/supervisord -n -c /etc/supervisor/conf.d/supervisord.conf
