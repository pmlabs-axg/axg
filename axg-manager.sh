#!/bin/bash
# axg-manager.sh - AXG management script

# Color definitions
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

INSTALL_DIR="/opt/axg"
VERSION_FILE="${INSTALL_DIR}/VERSION"

# ==================== Basic functions ====================

# Get package version
get_package_version() {
    if [ -f "VERSION" ]; then
        cat VERSION
    else
        local img_file=$(ls axg-*.tar.gz 2>/dev/null | head -1)
        if [ -n "$img_file" ]; then
            echo $img_file | sed 's/axg-\(.*\)\.tar\.gz/\1/'
        else
            echo "unknown"
        fi
    fi
}

# Get installed version
get_installed_version() {
    if [ -f "${VERSION_FILE}" ]; then
        cat ${VERSION_FILE}
    else
        echo "not_installed"
    fi
}

# Load Docker image
load_docker_image() {
    local version=$1
    local image_file="axg-${version}.tar.gz"
    
    if [ ! -f "${image_file}" ]; then
        echo -e "${RED}Error: image file ${image_file} not found${NC}"
        return 1
    fi
    
    echo "Loading Docker image..."
    
    # Load the image archive
    docker load < ${image_file}
    return $?
}

# ==================== Configuration functions ====================

# Generate a random database password (hex only: safe for SQL/Shell/URL)
generate_db_password() {
    if command -v openssl >/dev/null 2>&1; then
        openssl rand -hex 16
    else
        tr -dc 'a-f0-9' < /dev/urandom | head -c 32
    fi
}

# Generate default config (only when .env does not exist; existing file is kept as-is to avoid overwriting user config)
save_env_file() {
    local env_dir="${INSTALL_DIR}/src/init"
    local env_path="${env_dir}/.env"
    mkdir -p "${env_dir}"

    if [ -f "${env_path}" ]; then
        echo -e "${GREEN}Configuration file already exists, keeping existing config: ${env_path}${NC}"
        return 0
    fi

    local db_password
    db_password=$(generate_db_password)
    if [ -z "${db_password}" ]; then
        echo -e "${RED}Error: failed to generate a random database password${NC}" >&2
        return 1
    fi

    cat > "${env_path}" << EOF
# Gateway public address (leave empty, then fill it in via the /ui/ config page after installation)
AGENTGATEWAY_HOST=

# mcp-agent binding-port
MCP_AGENT_PORT=3000

# Gateway domain name
GW_DOMAIN=beijing-dc

# MySQL password for account axg (auto-generated on install; keep private)
DB_PASSWORD=${db_password}
EOF

    chmod 600 "${env_path}" 2>/dev/null || true
    echo -e "${GREEN}Default configuration generated: ${env_path}${NC}"
    echo -e "${YELLOW}A random database password has been generated and written to ${env_path} (DB_PASSWORD). Keep it safe.${NC}"
    echo -e "${YELLOW}To change other settings, edit this file and restart the container.${NC}"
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
        echo -e "${RED}Error: failed to generate a random database password${NC}" >&2
        return 1
    fi

    if grep -qE '^[[:space:]]*DB_PASSWORD=' "${env_path}"; then
        sed -i "s|^[[:space:]]*DB_PASSWORD=.*|DB_PASSWORD=${db_password}|" "${env_path}"
    else
        if [ -s "${env_path}" ] && [ -n "$(tail -c 1 "${env_path}")" ]; then
            echo >> "${env_path}"
        fi
        printf '\n# MySQL password for account axg (auto-generated on install; keep private)\nDB_PASSWORD=%s\n' "${db_password}" >> "${env_path}"
    fi

    chmod 600 "${env_path}" 2>/dev/null || true
    echo -e "${GREEN}Database password generated for existing configuration: ${env_path}${NC}"
    echo -e "${YELLOW}Restart the container to apply the change.${NC}"
    return 0
}

# ==================== Container operations ====================

# Start container
start_container() {
    local PKG_VERSION=$(get_package_version)
    
    if [ -z "$PKG_VERSION" ] || [ "$PKG_VERSION" = "unknown" ]; then
        echo -e "${RED}Error: failed to determine package version${NC}"
        return 1
    fi
    
    # Clean up any existing container
    if [ -n "$(docker ps -aq --filter "name=^/axg$")" ]; then
        echo -e "${YELLOW}Existing container found, removing it...${NC}"
        docker stop axg 2>/dev/null || true
        docker rm axg 2>/dev/null || true
        echo -e "${GREEN}Old container removed${NC}"
    fi
    
    # Check that the image exists
    if ! docker image inspect "axg:${PKG_VERSION}" >/dev/null 2>&1; then
        echo -e "${RED}Error: image axg:${PKG_VERSION} not found${NC}"
        echo -e "${YELLOW}Please run the install option first${NC}"
        return 1
    fi
    
    echo -e "${YELLOW}Starting service...${NC}"

    if ! ensure_db_password_in_env; then
        echo -e "${RED}Error: failed to initialize database password${NC}"
        return 1
    fi

    docker run -d \
        --name axg \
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
        -v axg-data:/var/lib/mysql \
        -v axg-logs:/app/logs \
        -v ${INSTALL_DIR}/src/init/.env:/app/src/init/.env \
        axg:${PKG_VERSION}
    
    if [ $? -eq 0 ]; then
        echo -e "${GREEN}Service started successfully${NC}"
        return 0
    else
        echo -e "${RED}Failed to start service${NC}"
        return 1
    fi
}

# Stop container
stop_container() {
    if [ -n "$(docker ps -q --filter "name=^/axg$")" ]; then
        echo -e "${YELLOW}Stopping service...${NC}"
        docker stop axg
        echo -e "${GREEN}Service stopped${NC}"
    else
        echo -e "${YELLOW}Service is not running${NC}"
    fi
}

# Restart container
restart_container() {
    echo -e "${YELLOW}Restarting service...${NC}"
    
    # Stop and remove the old container
    if [ -n "$(docker ps -aq --filter "name=^/axg$")" ]; then
        docker stop axg 2>/dev/null || true
        docker rm axg 2>/dev/null || true
        echo -e "${GREEN}Old container stopped and removed${NC}"
    fi
    
    # Start the new container
    start_container
}

# ==================== Install / Upgrade / Uninstall ====================

# Install
install() {
    local PKG_VERSION=$(get_package_version)
    
    echo -e "${YELLOW}Installing v${PKG_VERSION}...${NC}"

    # Check the image file
    if [ ! -f "axg-${PKG_VERSION}.tar.gz" ]; then
        echo -e "${RED}Error: image file axg-${PKG_VERSION}.tar.gz not found${NC}"
        exit 1
    fi

    # Generate default config (skipped if it already exists; DB_PASSWORD is filled in by ensure_db_password_in_env)
    if ! save_env_file; then
        echo -e "${RED}Error: failed to initialize configuration file${NC}"
        exit 1
    fi
    
    # Load the image
    if ! load_docker_image ${PKG_VERSION}; then
        echo -e "${RED}Error: failed to load image${NC}"
        exit 1
    fi
    
    # Create the install directory
    mkdir -p ${INSTALL_DIR}

    # Start the container
    if start_container; then
        echo ${PKG_VERSION} > ${VERSION_FILE}

        echo -e "${GREEN}Installation complete!${NC}"
        echo -e "${YELLOW}Waiting 60 seconds for the service to start...${NC}"
        sleep 60
        show_status
    else
        echo -e "${RED}Installation failed!${NC}"
        exit 1
    fi
}

# Uninstall
uninstall() {
    echo -e "${RED}==================================================${NC}"
    echo -e "${RED}    Uninstall AXG${NC}"
    echo -e "${RED}==================================================${NC}"
    
    if [ -z "$(docker ps -aq --filter "name=^/axg$")" ]; then
        echo -e "${YELLOW}AXG is not installed${NC}"
        return
    fi
    
    docker ps -a --filter "name=^/axg$" --format "table {{.ID}}\t{{.Names}}\t{{.Status}}"
    echo ""
    
    echo -ne "${RED}Delete all containers, images and data? (y/n): ${NC}"
    read -r confirm
    if [[ ! ${confirm} =~ ^[Yy]$ ]]; then
        echo "Cancelled"
        return
    fi
    
    echo -e "${YELLOW}Uninstalling...${NC}"
    
    docker stop axg 2>/dev/null || true
    docker rm axg 2>/dev/null || true
    docker volume rm axg-data 2>/dev/null || true
    docker volume rm axg-logs 2>/dev/null || true
    docker rmi $(docker images axg -q) 2>/dev/null || true

    rm -rf ${INSTALL_DIR}
    
    echo -e "${GREEN}Uninstall complete!${NC}"
}

# Upgrade
upgrade() {
    local PKG_VERSION=$(get_package_version)
    local OLD_VERSION=$(get_installed_version)
    
    echo -e "${YELLOW}Upgrading from v${OLD_VERSION} to v${PKG_VERSION}...${NC}"
    
    read -p "Back up data first? (y/n): " backup_choice
    if [[ ${backup_choice} =~ ^[Yy]$ ]]; then
        backup_data
    fi
    
    # Stop and remove the old container
    docker stop axg 2>/dev/null || true
    docker rm axg 2>/dev/null || true
    
    # Load the new image
    if ! load_docker_image ${PKG_VERSION}; then
        echo -e "${RED}Error: failed to load image${NC}"
        exit 1
    fi
    
    # Start the new container
    if start_container; then
        echo ${PKG_VERSION} > ${VERSION_FILE}
        echo -e "${GREEN}Upgrade complete!${NC}"
        sleep 30
        show_status
    else
        echo -e "${RED}Upgrade failed!${NC}"
        exit 1
    fi
}

# Reinstall
reinstall() {
    echo -e "${RED}Warning: reinstall will erase all data!${NC}"
    read -p "Back up data first? (y/n): " backup_choice
    
    if [[ ${backup_choice} =~ ^[Yy]$ ]]; then
        backup_data
    fi
    
    read -p "Reinstall now? (y/n): " confirm
    if [[ ! ${confirm} =~ ^[Yy]$ ]]; then
        echo "Cancelled"
        return
    fi
    
    docker stop axg 2>/dev/null || true
    docker rm axg 2>/dev/null || true
    docker volume rm axg-data 2>/dev/null || true
    docker volume rm axg-logs 2>/dev/null || true

    install
}

# Back up data
backup_data() {
    local BACKUP_FILE="/tmp/axg-backup-$(date +%Y%m%d-%H%M%S).tar.gz"
    echo "Backing up data to ${BACKUP_FILE}..."
    
    docker run --rm \
        --volumes-from axg \
        -v /tmp:/backup \
        ubuntu \
        tar czf /backup/$(basename ${BACKUP_FILE}) /var/lib/mysql /app/logs 2>/dev/null || true
    
    echo -e "${GREEN}Backup complete: ${BACKUP_FILE}${NC}"
}

# ==================== Status display ====================

show_status() {
    local INSTALLED_VERSION=$(get_installed_version)
    
    echo ""
    echo "=================================================="
    echo "    AXG Status"
    echo "=================================================="
    echo "Version: ${INSTALLED_VERSION}"
    
    if [ -n "$(docker ps -q --filter "name=^/axg$")" ]; then
        echo -e "Status: ${GREEN}running${NC}"
        echo ""
        
        if [ -f "${INSTALL_DIR}/src/init/.env" ]; then
            echo "Current configuration:"
            cat "${INSTALL_DIR}/src/init/.env"
            echo ""
        fi
    else
        echo -e "Status: ${RED}stopped${NC}"
        
        if [ -n "$(docker ps -aq --filter "name=^/axg$")" ]; then
            echo ""
            echo "Container is stopped. Use 'Start service' or 'Restart service' to start it."
        fi
    fi
}

# Show logs
show_logs() {
    if [ -n "$(docker ps -aq --filter "name=^/axg$")" ]; then
        echo -e "${YELLOW}Showing container logs (press Ctrl+C to exit)...${NC}"
        docker logs -f axg
    else
        echo -e "${RED}Error: service is not installed${NC}"
    fi
}

# ==================== Configuration management ====================

config_menu() {
    echo ""
    echo "=================================================="
    echo "    Configuration"
    echo "=================================================="
    echo "1) View current configuration"
    echo "2) Edit configuration"
    echo "3) Back to main menu"
    echo ""
    read -p "Select (1-3): " config_choice
    
    case $config_choice in
        1)
            if [ -f "${INSTALL_DIR}/src/init/.env" ]; then
                echo ""
                cat "${INSTALL_DIR}/src/init/.env"
            else
                echo -e "${YELLOW}Configuration file not found${NC}"
            fi
            ;;
        2)
            echo ""
            echo -e "${YELLOW}Edit the configuration file manually (restart the container to apply changes):${NC}"
            echo "  ${INSTALL_DIR}/src/init/.env"
            echo ""
            if [ ! -f "${INSTALL_DIR}/src/init/.env" ]; then
                save_env_file
            fi
            if [ -n "$(docker ps -q --filter "name=^/axg$")" ]; then
                read -p "Restart the container to apply changes? (y/n): " restart_choice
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

# ==================== Smart deploy ====================

smart_deploy() {
    local PKG_VERSION=$(get_package_version)
    local INSTALLED_VERSION=$(get_installed_version)
    
    clear
    echo "=================================================="
    echo "    AXG Deployment Tool v${PKG_VERSION}"
    echo "=================================================="
    
    if [ "${INSTALLED_VERSION}" = "not_installed" ]; then
        echo -e "Status: ${RED}not installed${NC}"
        echo -e "Package version: ${GREEN}${PKG_VERSION}${NC}"
        read -p "Install now? (y/n): " confirm
        if [[ ${confirm} =~ ^[Yy]$ ]]; then
            install
        fi
    else
        echo -e "Installed version: ${GREEN}${INSTALLED_VERSION}${NC}"
        echo -e "Package version: ${YELLOW}${PKG_VERSION}${NC}"
        
        if [ "${PKG_VERSION}" = "${INSTALLED_VERSION}" ]; then
            echo -e "${YELLOW}Same version (${PKG_VERSION})${NC}"
            echo ""
            echo "1) Reinstall (erases all data)"
            echo "2) Cancel"
            read -p "Select (1-2): " choice
            case $choice in
                1) reinstall ;;
                *) exit 0 ;;
            esac
        else
            echo -e "${YELLOW}New version available: ${PKG_VERSION}${NC}"
            read -p "Upgrade now? (y/n): " confirm
            if [[ ${confirm} =~ ^[Yy]$ ]]; then
                upgrade
            fi
        fi
    fi
}

# ==================== Main menu ====================

show_menu() {
    local PKG_VERSION=$(get_package_version)
    local INSTALLED_VERSION=$(get_installed_version)
    
    clear
    echo "=================================================="
    echo "    AXG v${PKG_VERSION}"
    echo "=================================================="
    echo ""
    echo "Current status:"
    echo "  Package version: ${PKG_VERSION}"
    echo "  Installed: ${INSTALLED_VERSION}"
    echo ""
    echo "Select an action:"
    echo "1) Install"
    echo "2) Show status"
    echo "3) Configuration"
    echo "4) Start service"
    echo "5) Stop service"
    echo "6) Restart service"
    echo "7) Show logs"
    echo "8) Uninstall"
    echo "0) Exit"
    echo ""
    read -p "Select (0-8): " choice
    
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
        *) echo -e "${RED}Invalid choice${NC}" ;;
    esac
}

# ==================== Entry point ====================

# Show the menu only when executed directly (not sourced)
if [[ "${BASH_SOURCE[0]}" == "${0}" ]]; then
    while true; do
        show_menu
        echo ""
        read -p "Press Enter to continue..." dummy
    done
fi
