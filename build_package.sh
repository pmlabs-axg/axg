#!/bin/bash
########################################
# AgentGW build script
########################################

set -eu
set -o pipefail

########################################
# 1. Basic configuration
########################################
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
AGENTGW_DIR="${SCRIPT_DIR}"

########################################
# 2. Common variables
########################################
ARCH=$(uname -m)
case "${ARCH}" in
    x86_64|amd64) BUILD_ARCH="x86_64" ;;
    *) echo "ERROR: Unsupported CPU architecture: ${ARCH}"; exit 1 ;;
esac

DATE_ONLY=$(date '+%Y-%m-%d')

AGENT_PACKAGE=""
VERSION=""

########################################
# 3. Utility functions
########################################
log() {
    echo "=========================================="
    echo "$*"
    echo "=========================================="
}

########################################
# 4. Build AgentGW
########################################
build_agentgw() {
    if [ ! -d "${AGENTGW_DIR}" ]; then
        echo "ERROR: AgentGW source directory not found: ${AGENTGW_DIR}"
        return 1
    fi

    cd "${AGENTGW_DIR}" || return 1
    VERSION=$(cat VERSION)

    time ./build.sh || { echo "ERROR: build.sh failed"; return 1; }

    local package="${AGENTGW_DIR}/release/agentgw-${VERSION}.tar.gz"
    [ ! -f "${package}" ] && { echo "ERROR: Not found: ${package}"; return 1; }

    AGENT_PACKAGE="${package}"
    return 0
}

########################################
# 5. Build the deliverable archive.
#    Extracting it yields agentgw-<ver>/, where agentgw-manager.sh is executed.
########################################
package_agent_single() {
    local agent_pkg="$1"
    local out_name="agentgw-${VERSION}-${BUILD_ARCH}-${DATE_ONLY}.tar.gz"
    local out_pkg="${AGENTGW_DIR}/release/${out_name}"

    log "Packaging AgentGW release archive"

    [ -f "${agent_pkg}" ] || { echo "ERROR: Not found: ${agent_pkg}"; return 1; }

    # agent_pkg is produced by build-release.sh and already has agentgw-<ver>/ as its
    # top-level entry. Archive paths do not depend on the file name, so a rename is
    # enough - no need to unpack and re-compress the 1GB image.
    cp -f "${agent_pkg}" "${out_pkg}" || return 1

    # Sanity check: the top-level entry must be the agentgw-<ver>/ directory.
    local top
    top=$(tar -tzf "${out_pkg}" 2>/dev/null | head -n 1 || true)
    case "${top}" in
        agentgw-*/) : ;;
        *)
            echo "ERROR: deliverable archive top-level entry is not agentgw-<ver>/ (got: ${top:-empty})" >&2
            return 1
            ;;
    esac

    AGENT_PACKAGE="${out_pkg}"
    return 0
}

########################################
# 6. Main flow
########################################
main() {
    log "Building AgentGW"

    build_agentgw || exit 1
    package_agent_single "${AGENT_PACKAGE}" || exit 1

    log "AgentGW single archive build completed"
    echo "Artifact path: ${AGENT_PACKAGE}"
}

main