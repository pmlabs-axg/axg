#!/bin/bash
# agentgw-manager.sh - 智能体网关管理脚本

# 颜色定义
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

INSTALL_DIR="/opt/agentgw"
VERSION_FILE="${INSTALL_DIR}/VERSION"

# ==================== 基础函数 ====================

# 获取包版本
get_package_version() {
    if [ -f "VERSION" ]; then
        cat VERSION
    else
        local img_file=$(ls agentgw-*.tar.gz 2>/dev/null | head -1)
        if [ -n "$img_file" ]; then
            echo $img_file | sed 's/agentgw-\(.*\)\.tar\.gz/\1/'
        else
            echo "unknown"
        fi
    fi
}

# 获取已安装版本
get_installed_version() {
    if [ -f "${VERSION_FILE}" ]; then
        cat ${VERSION_FILE}
    else
        echo "not_installed"
    fi
}

# 加载 Docker 镜像（支持嵌套压缩）
load_docker_image() {
    local version=$1
    local image_file="agentgw-${version}.tar.gz"
    
    if [ ! -f "${image_file}" ]; then
        echo -e "${RED}错误: 镜像文件 ${image_file} 不存在${NC}"
        return 1
    fi
    
    echo "正在加载 Docker 镜像..."
    
    # 检查是否是嵌套压缩包
    docker load < ${image_file}
    return $?
}

# ==================== 配置函数 ====================

# Generate a random database password (hex only: safe for SQL/Shell/URL)
generate_db_password() {
    if command -v openssl >/dev/null 2>&1; then
        openssl rand -hex 16
    else
        tr -dc 'a-f0-9' < /dev/urandom | head -c 32
    fi
}

# 生成默认配置（仅当 .env 不存在时；已存在则原样保留，避免覆盖用户配置）
save_env_file() {
    local env_dir="${INSTALL_DIR}/src/init"
    local env_path="${env_dir}/.env"
    mkdir -p "${env_dir}"

    if [ -f "${env_path}" ]; then
        echo -e "${GREEN}配置文件已存在，保留现有配置: ${env_path}${NC}"
        return 0
    fi

    local db_password
    db_password=$(generate_db_password)
    if [ -z "${db_password}" ]; then
        echo -e "${RED}错误: 无法生成数据库随机密码${NC}" >&2
        return 1
    fi

    cat > "${env_path}" << EOF
# 网关对外地址（留空则安装后打开 /ui/ 配置页填写）
AGENTGATEWAY_HOST=

# mcp-agent binding-port
MCP_AGENT_PORT=3000

# serf-gw node address (deprecated, kept for compatibility; not read by the gateway)
GW_NODE_ADDR=2001:db8:1::1

# serf-gw domain name, used as serf --node parameter
GW_DOMAIN=beijing-dc

# MySQL password for account agentgw (auto-generated on install; keep private)
DB_PASSWORD=${db_password}
EOF

    chmod 600 "${env_path}" 2>/dev/null || true
    echo -e "${GREEN}已生成默认配置: ${env_path}${NC}"
    echo -e "${YELLOW}数据库密码已随机生成并写入 ${env_path}（DB_PASSWORD），请妥善保管${NC}"
    echo -e "${YELLOW}如需修改其他配置，请编辑该文件后重启容器${NC}"
}

# Ensure existing .env has DB_PASSWORD (fills one for installs created before this change)
ensure_db_password_in_env() {
    local env_dir="${INSTALL_DIR}/src/init"
    local env_path="${env_dir}/.env"

    if [ ! -f "${env_path}" ]; then
        save_env_file
        return $?
    fi

    local existing
    existing=$(grep -E '^[[:space:]]*DB_PASSWORD=' "${env_path}" | head -n 1 | cut -d'=' -f2- | tr -d '\r')
    if [ -n "${existing}" ]; then
        chmod 600 "${env_path}" 2>/dev/null || true
        return 0
    fi

    local db_password
    db_password=$(generate_db_password)
    if [ -z "${db_password}" ]; then
        echo -e "${RED}错误: 无法生成数据库随机密码${NC}" >&2
        return 1
    fi

    if grep -qE '^[[:space:]]*DB_PASSWORD=' "${env_path}"; then
        sed -i "s|^[[:space:]]*DB_PASSWORD=.*|DB_PASSWORD=${db_password}|" "${env_path}"
    else
        if [ -s "${env_path}" ] && [ -n "$(tail -c 1 "${env_path}")" ]; then
            echo >> "${env_path}"
        fi
        printf '\n# MySQL password for account agentgw (auto-generated on install; keep private)\nDB_PASSWORD=%s\n' "${db_password}" >> "${env_path}"
    fi

    chmod 600 "${env_path}" 2>/dev/null || true
    echo -e "${GREEN}已为现有配置生成数据库密码: ${env_path}${NC}"
    echo -e "${YELLOW}重启容器后生效${NC}"
    return 0
}

# ==================== 容器操作函数 ====================

# 启动容器
start_container() {
    local PKG_VERSION=$(get_package_version)
    
    if [ -z "$PKG_VERSION" ] || [ "$PKG_VERSION" = "unknown" ]; then
        echo -e "${RED}错误: 无法获取版本信息${NC}"
        return 1
    fi
    
    # 自动清理已存在的容器
    if docker ps -a | grep -q "agentgw"; then
        echo -e "${YELLOW}发现已存在的容器，正在清理...${NC}"
        docker stop agentgw 2>/dev/null || true
        docker rm agentgw 2>/dev/null || true
        echo -e "${GREEN}已清理旧容器${NC}"
    fi
    
    # 检查镜像是否存在
    if ! docker images | grep -q "agentgw.*${PKG_VERSION}"; then
        echo -e "${RED}错误: 镜像 agentgw:${PKG_VERSION} 不存在${NC}"
        echo -e "${YELLOW}请先执行安装${NC}"
        return 1
    fi
    
    echo -e "${YELLOW}正在启动服务...${NC}"

    if ! ensure_db_password_in_env; then
        echo -e "${RED}错误: 初始化数据库密码失败${NC}"
        return 1
    fi

    mkdir -p /srv/agentgw/request-logs

    docker run -d \
        --name agentgw \
        --restart always \
        --ulimit nofile=65536:1048576 \
        --net=host \
        --log-opt max-size=200m \
        --log-opt max-file=5 \
        -e HTTP_PROXY= \
        -e HTTPS_PROXY= \
        -e http_proxy= \
        -e https_proxy= \
        -e PROTOCOL_HUB_PROMPT_TEMPLATE_FILE="/app/lib/agentgateway/prompt_template.txt" \
        -v agentgw-data:/var/lib/mysql \
        -v agentgw-logs:/app/logs \
        -v ${INSTALL_DIR}/src/init/.env:/app/src/init/.env \
        agentgw:${PKG_VERSION}
    
    if [ $? -eq 0 ]; then
        echo -e "${GREEN}✅ 服务启动成功${NC}"
        return 0
    else
        echo -e "${RED}❌ 服务启动失败${NC}"
        return 1
    fi
}

# 停止容器
stop_container() {
    if docker ps | grep -q agentgw; then
        echo -e "${YELLOW}正在停止服务...${NC}"
        docker stop agentgw
        echo -e "${GREEN}✅ 服务已停止${NC}"
    else
        echo -e "${YELLOW}服务未运行${NC}"
    fi
}

# 重启容器
restart_container() {
    echo -e "${YELLOW}正在重启服务...${NC}"
    
    # 停止并删除旧容器
    if docker ps -a | grep -q "agentgw"; then
        docker stop agentgw 2>/dev/null || true
        docker rm agentgw 2>/dev/null || true
        echo -e "${GREEN}已停止并删除旧容器${NC}"
    fi
    
    # 启动新容器
    start_container
}

# ==================== 安装/升级/卸载 ====================

# 安装
install() {
    local PKG_VERSION=$(get_package_version)
    
    echo -e "${YELLOW}开始安装 v${PKG_VERSION}...${NC}"

    # 检查镜像文件
    if [ ! -f "agentgw-${PKG_VERSION}.tar.gz" ]; then
        echo -e "${RED}错误: 未找到镜像文件 agentgw-${PKG_VERSION}.tar.gz${NC}"
        exit 1
    fi

    # 生成默认配置（已存在则跳过；DB_PASSWORD 由 ensure_db_password_in_env 补齐）
    if ! save_env_file; then
        echo -e "${RED}错误: 初始化配置文件失败${NC}"
        exit 1
    fi
    
    # 加载镜像
    if ! load_docker_image ${PKG_VERSION}; then
        echo -e "${RED}错误: 镜像加载失败${NC}"
        exit 1
    fi
    
    # 创建安装目录
    mkdir -p ${INSTALL_DIR}

    # 启动容器
    if start_container; then
        echo ${PKG_VERSION} > ${VERSION_FILE}

        echo -e "${GREEN}✅ 安装完成！${NC}"
        echo -e "${YELLOW}等待服务启动 60 秒...${NC}"
        sleep 60
        show_status
    else
        echo -e "${RED}❌ 安装失败！${NC}"
        exit 1
    fi
}

# 卸载
uninstall() {
    echo -e "${RED}==================================================${NC}"
    echo -e "${RED}    卸载智能体网关${NC}"
    echo -e "${RED}==================================================${NC}"
    
    if ! docker ps -a | grep -q agentgw; then
        echo -e "${YELLOW}智能体网关未安装${NC}"
        return
    fi
    
    docker ps -a | grep agentgw
    echo ""
    
    read -p "${RED}确认删除所有容器、镜像和数据? (y/n): ${NC}" confirm
    if [[ ! ${confirm} =~ ^[Yy]$ ]]; then
        echo "已取消"
        return
    fi
    
    echo -e "${YELLOW}正在卸载...${NC}"
    
    docker stop agentgw 2>/dev/null || true
    docker rm agentgw 2>/dev/null || true
    docker volume rm agentgw-data 2>/dev/null || true
    docker volume rm agentgw-logs 2>/dev/null || true
    docker rmi $(docker images agentgw -q) 2>/dev/null || true

    rm -rf ${INSTALL_DIR}
    
    echo -e "${GREEN}✅ 卸载完成！${NC}"
}

# 升级
upgrade() {
    local PKG_VERSION=$(get_package_version)
    local OLD_VERSION=$(get_installed_version)
    
    echo -e "${YELLOW}正在从 v${OLD_VERSION} 升级到 v${PKG_VERSION}...${NC}"
    
    read -p "是否备份数据? (y/n): " backup_choice
    if [[ ${backup_choice} =~ ^[Yy]$ ]]; then
        backup_data
    fi
    
    # 停止并删除旧容器
    docker stop agentgw 2>/dev/null || true
    docker rm agentgw 2>/dev/null || true
    
    # 加载新镜像
    if ! load_docker_image ${PKG_VERSION}; then
        echo -e "${RED}错误: 镜像加载失败${NC}"
        exit 1
    fi
    
    # 启动新容器
    if start_container; then
        echo ${PKG_VERSION} > ${VERSION_FILE}
        echo -e "${GREEN}✅ 升级完成！${NC}"
        sleep 30
        show_status
    else
        echo -e "${RED}❌ 升级失败！${NC}"
        exit 1
    fi
}

# 重新安装
reinstall() {
    echo -e "${RED}警告: 重新安装将清空所有数据！${NC}"
    read -p "是否备份数据? (y/n): " backup_choice
    
    if [[ ${backup_choice} =~ ^[Yy]$ ]]; then
        backup_data
    fi
    
    read -p "确认重新安装? (y/n): " confirm
    if [[ ! ${confirm} =~ ^[Yy]$ ]]; then
        echo "已取消"
        return
    fi
    
    docker stop agentgw 2>/dev/null || true
    docker rm agentgw 2>/dev/null || true
    docker volume rm agentgw-data 2>/dev/null || true
    docker volume rm agentgw-logs 2>/dev/null || true

    install
}

# 备份数据
backup_data() {
    local BACKUP_FILE="/tmp/agentgw-backup-$(date +%Y%m%d-%H%M%S).tar.gz"
    echo "正在备份数据到 ${BACKUP_FILE}..."
    
    docker run --rm \
        --volumes-from agentgw \
        -v /tmp:/backup \
        ubuntu \
        tar czf /backup/$(basename ${BACKUP_FILE}) /var/lib/mysql /app/logs 2>/dev/null || true
    
    echo -e "${GREEN}✅ 备份完成: ${BACKUP_FILE}${NC}"
}

# ==================== 状态显示 ====================

show_status() {
    local INSTALLED_VERSION=$(get_installed_version)
    
    echo ""
    echo "=================================================="
    echo "    智能体网关状态"
    echo "=================================================="
    echo "版本: ${INSTALLED_VERSION}"
    
    if docker ps | grep -q agentgw; then
        echo -e "状态: ${GREEN}运行中${NC}"
        echo ""
        
        if [ -f "${INSTALL_DIR}/src/init/.env" ]; then
            echo "当前配置:"
            cat "${INSTALL_DIR}/src/init/.env"
            echo ""
        fi
    else
        echo -e "状态: ${RED}已停止${NC}"
        
        if docker ps -a | grep -q "agentgw"; then
            echo ""
            echo "容器已停止，可以使用 '启动服务' 或 '重启服务' 来启动"
        fi
    fi
}

# 查看日志
show_logs() {
    if docker ps -a | grep -q agentgw; then
        echo -e "${YELLOW}正在显示容器日志（按 Ctrl+C 退出）...${NC}"
        docker logs -f agentgw
    else
        echo -e "${RED}错误: 服务未安装${NC}"
    fi
}

# ==================== 配置管理 ====================

config_menu() {
    echo ""
    echo "=================================================="
    echo "    配置管理"
    echo "=================================================="
    echo "1) 查看当前配置"
    echo "2) 修改配置"
    echo "3) 返回主菜单"
    echo ""
    read -p "选择 (1-3): " config_choice
    
    case $config_choice in
        1)
            if [ -f "${INSTALL_DIR}/src/init/.env" ]; then
                echo ""
                cat "${INSTALL_DIR}/src/init/.env"
            else
                echo -e "${YELLOW}配置文件不存在${NC}"
            fi
            ;;
        2)
            echo ""
            echo -e "${YELLOW}请手工编辑配置文件（保存后需重启容器）:${NC}"
            echo "  ${INSTALL_DIR}/src/init/.env"
            echo ""
            if [ ! -f "${INSTALL_DIR}/src/init/.env" ]; then
                save_env_file
            fi
            if docker ps | grep -q agentgw; then
                read -p "是否重启容器使配置生效? (y/n): " restart_choice
                if [[ ${restart_choice} =~ ^[Yy]$ ]]; then
                    restart_container
                fi
            fi
            ;;
        3)
            return
            ;;
    esac
}

# ==================== 智能部署 ====================

smart_deploy() {
    local PKG_VERSION=$(get_package_version)
    local INSTALLED_VERSION=$(get_installed_version)
    
    clear
    echo "=================================================="
    echo "    智能体网关部署工具 v${PKG_VERSION}"
    echo "=================================================="
    
    if [ "${INSTALLED_VERSION}" = "not_installed" ]; then
        echo -e "状态: ${RED}未安装${NC}"
        echo -e "包版本: ${GREEN}${PKG_VERSION}${NC}"
        read -p "是否安装? (y/n): " confirm
        if [[ ${confirm} =~ ^[Yy]$ ]]; then
            install
        fi
    else
        echo -e "当前版本: ${GREEN}${INSTALLED_VERSION}${NC}"
        echo -e "包版本: ${YELLOW}${PKG_VERSION}${NC}"
        
        if [ "${PKG_VERSION}" = "${INSTALLED_VERSION}" ]; then
            echo -e "${YELLOW}版本相同 (${PKG_VERSION})${NC}"
            echo ""
            echo "1) 重新安装（清空数据）"
            echo "2) 取消"
            read -p "选择 (1-2): " choice
            case $choice in
                1) reinstall ;;
                *) exit 0 ;;
            esac
        else
            echo -e "${YELLOW}发现新版本: ${PKG_VERSION}${NC}"
            read -p "是否升级? (y/n): " confirm
            if [[ ${confirm} =~ ^[Yy]$ ]]; then
                upgrade
            fi
        fi
    fi
}

# ==================== 主菜单 ====================

show_menu() {
    local PKG_VERSION=$(get_package_version)
    local INSTALLED_VERSION=$(get_installed_version)
    
    clear
    echo "=================================================="
    echo "    智能体网关管理工具 v${PKG_VERSION}"
    echo "=================================================="
    echo ""
    echo "当前状态:"
    echo "  包版本: ${PKG_VERSION}"
    echo "  已安装: ${INSTALLED_VERSION}"
    echo ""
    echo "请选择操作:"
    echo "1) 安装部署"
    echo "2) 查看状态"
    echo "3) 配置管理"
    echo "4) 启动服务"
    echo "5) 停止服务"
    echo "6) 重启服务"
    echo "7) 查看日志"
    echo "8) 卸载"
    echo "0) 退出"
    echo ""
    read -p "选择 (0-8): " choice
    
    case $choice in
        1) smart_deploy ;;
        2) show_status ;;
        3) config_menu ;;
        4) start_container ;;
        5) stop_container ;;
        6) restart_container ;;
        7) show_logs ;;
        8) uninstall ;;
        0) exit 0 ;;
        *) echo -e "${RED}无效选择${NC}" ;;
    esac
}

# ==================== 主入口 ====================

# 如果直接运行脚本（不是被source），显示菜单
if [[ "${BASH_SOURCE[0]}" == "${0}" ]]; then
    while true; do
        show_menu
        echo ""
        read -p "按回车键继续..." dummy
    done
fi
