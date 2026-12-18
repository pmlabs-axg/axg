#!/bin/bash
# build-release.sh - Build user release package
# Usage: ./build-release.sh

set -e

# Color definitions
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
RED='\033[0;31m'
NC='\033[0m'

# Get script directory (avoid path dependency)
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "${SCRIPT_DIR}"

# Read version
if [ -f "VERSION" ]; then
    VERSION=$(cat VERSION)
else
    echo -e "${RED}ERROR: VERSION file not found${NC}"
    exit 1
fi

RELEASE_NAME="agentgw-${VERSION}"
BUILD_TMP_DIR="${BUILD_TMP_DIR:-${TMPDIR:-/tmp}}"
RELEASE_TMP_DIR="${BUILD_TMP_DIR}/${RELEASE_NAME}"
DIST_DIR="dist"
RELEASE_DIR="release"

log_info() {
    echo -e "${GREEN}[INFO]${NC} $1"
}

log_step() {
    echo -e "${BLUE}==>${NC} $1"
}

log_error() {
    echo -e "${RED}[ERROR]${NC} $1"
}

# 1. Check required files
check_files() {
    log_step "Checking required files..."
    
    # Check image file
    if [ ! -f "${DIST_DIR}/agentgw-${VERSION}.tar.gz" ]; then
        log_error "Image file not found: ${DIST_DIR}/agentgw-${VERSION}.tar.gz"
        echo -e "${YELLOW}Please run ./build.sh to build the image first${NC}"
        exit 1
    fi
    
    # Check management script
    if [ ! -f "agentgw-manager.sh" ]; then
        log_error "agentgw-manager.sh not found"
        exit 1
    fi

    # Check version file
    if [ ! -f "VERSION" ]; then
        log_error "VERSION file not found"
        exit 1
    fi

    # Check release directory is writable by current user (avoid failing after packaging)
    mkdir -p "${RELEASE_DIR}"
    if [ ! -w "${RELEASE_DIR}" ]; then
        log_error "${RELEASE_DIR}/ is not writable (owner: $(ls -ld "${RELEASE_DIR}" | awk '{print $3}'))"
        echo -e "${YELLOW}Fix with: sudo chown -R $(id -un) ${RELEASE_DIR}${NC}"
        exit 1
    fi
    for f in "${RELEASE_DIR}/${RELEASE_NAME}.tar.gz" "${RELEASE_DIR}/${RELEASE_NAME}.tar.gz.md5"; do
        if [ -e "$f" ] && [ ! -w "$f" ]; then
            log_error "$f is not writable (owner: $(ls -l "$f" | awk '{print $3}'))"
            echo -e "${YELLOW}Fix with: sudo rm -f $f${NC}"
            exit 1
        fi
    done

    log_info "File check passed"
}

# 2. Create release directory
create_release_dir() {
    log_step "Creating release directory..."
    rm -rf ${RELEASE_TMP_DIR} 2>/dev/null || true
    mkdir -p ${RELEASE_TMP_DIR}
    log_info "Release directory created: ${RELEASE_TMP_DIR}"
}

# 3. Copy files
copy_files() {
    log_step "Copying files..."
    
    # Copy management scripts
    cp agentgw-manager.sh ${RELEASE_TMP_DIR}/
    chmod +x ${RELEASE_TMP_DIR}/agentgw-manager.sh
   
    # Copy version file
    cp VERSION ${RELEASE_TMP_DIR}/
    
    # Copy Docker image
    cp ${DIST_DIR}/agentgw-${VERSION}.tar.gz ${RELEASE_TMP_DIR}/
    
    # Copy README
    if [ -f "README.md" ]; then
        cp README.md ${RELEASE_TMP_DIR}/
        log_info "README.md copied"
    else
        log_info "README.md not found, skipped"
    fi

    log_info "File copy completed"
}

# 4. Package release
create_package() {
    log_step "Creating release package..."

    # Write the archive directly into release/ (no cross-device mv from /tmp).
    mkdir -p "${SCRIPT_DIR}/${RELEASE_DIR}"
    tar -czf "${SCRIPT_DIR}/${RELEASE_DIR}/${RELEASE_NAME}.tar.gz" -C "${BUILD_TMP_DIR}" "${RELEASE_NAME}/"

    # Check file existence
    local PACKAGE_FILE="${SCRIPT_DIR}/${RELEASE_DIR}/${RELEASE_NAME}.tar.gz"
    if [ -f "${PACKAGE_FILE}" ]; then
        log_info "Release package created: ${RELEASE_DIR}/${RELEASE_NAME}.tar.gz"
        
        # Show package info
        local size=$(du -h "${PACKAGE_FILE}" | cut -f1)
        log_info "Package size: ${size}"
        
        # Generate MD5
        md5sum "${PACKAGE_FILE}" > "${SCRIPT_DIR}/${RELEASE_DIR}/${RELEASE_NAME}.tar.gz.md5"
        log_info "MD5 checksum file generated"
    else
        log_error "Release package creation failed"
        exit 1
    fi
}

# 6. Clean up temporary files
cleanup() {
    log_step "Cleaning up temporary files..."
    rm -rf ${RELEASE_TMP_DIR}
    log_info "Cleanup completed"
}

# 7. Show release info
show_info() {
    local PACKAGE_FILE="${SCRIPT_DIR}/${RELEASE_DIR}/${RELEASE_NAME}.tar.gz"
    
    echo ""
    echo "=================================================="
    echo "    Release package build completed"
    echo "=================================================="
    echo ""
    echo "Release package info:"
    echo "  - Version: ${VERSION}"
    echo "  - File: ${RELEASE_DIR}/${RELEASE_NAME}.tar.gz"
    echo "  - Size: $(du -h ${PACKAGE_FILE} | cut -f1)"
    echo "  - MD5: $(cat ${SCRIPT_DIR}/${RELEASE_DIR}/${RELEASE_NAME}.tar.gz.md5 | cut -d' ' -f1)"
    echo ""
    echo "Included files:"
    echo "  - ${RELEASE_NAME}/agentgw-manager.sh    # Main management script"
    echo "  - ${RELEASE_NAME}/VERSION               # Version file"
    echo "  - ${RELEASE_NAME}/agentgw-${VERSION}.tar.gz  # Docker image"
    echo "  - ${RELEASE_NAME}/README.md             # Installation guide"
    echo ""
    echo "Release steps:"
    echo "  1. Upload the release package to the target server"
    echo "  2. tar -xzf ${RELEASE_NAME}.tar.gz"
    echo "  3. cd ${RELEASE_NAME}"
    echo "  4. sudo bash ./agentgw-manager.sh"
    echo ""
    echo "Directory structure:"
    echo "  ${DIST_DIR}/                    # Docker image directory"
    echo "    └── agentgw-${VERSION}.tar.gz"
    echo ""
    echo "Release package contents:"
    echo "  ${RELEASE_DIR}/                 # Release package directory"
    echo "    └── ${RELEASE_NAME}.tar.gz"
    echo ""
    echo "=================================================="
}

# Main function
main() {
    echo ""
    echo "=================================================="
    echo "    AgentGW release package builder v${VERSION}"
    echo "=================================================="
    echo ""
    
    check_files
    create_release_dir
    copy_files
    create_package
    cleanup
    show_info
}

# Run main function
main "$@"
