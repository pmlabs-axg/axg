#!/bin/bash
# entrypoint.sh - 容器入口脚本
set -e
echo "=========================================="
echo "    智能体网关一体化容器启动"
echo "=========================================="
echo "启动时间: $(date)"
echo ""
export PATH=$PATH:/usr/local/bin

echo "创建系统目录..."
mkdir -p /var/log/supervisor /var/run/supervisor
mkdir -p /app/logs/mcp
chmod 755 /var/log/supervisor /var/run/supervisor
chmod 755 /app/logs /app/logs/mcp
# /app/data：运行期数据目录（config.yaml 的 request_log.db 等）
mkdir -p /app/data

# 初始化数据库
/docker-entrypoint-initdb.d/init-db.sh &
echo "等待MySQL启动..."
sleep 10

# ==== 启动 supervisor 前的最后配置 ====
echo "配置 supervisor..."

# 确保 socket 目录存在且权限正确
mkdir -p /var/run/supervisor
chmod 755 /var/run/supervisor

# 删除可能存在的旧 socket 文件
rm -f /var/run/supervisor.sock
cat >> /root/.bashrc << 'EOF'
alias supervisorctl='supervisorctl -c /etc/supervisor/conf.d/supervisord.conf'
alias sctl='supervisorctl -c /etc/supervisor/conf.d/supervisord.conf'
alias sstatus='supervisorctl -c /etc/supervisor/conf.d/supervisord.conf status'
EOF

# 立即生效
source /root/.bashrc 2>/dev/null || true
# ====================================

echo "启动所有服务..."
exec /usr/bin/supervisord -n -c /etc/supervisor/conf.d/supervisord.conf
