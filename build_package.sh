#!/bin/bash
########################################
# AXG build script
########################################

set -eu
set -o pipefail

########################################
# 1. Basic configuration
########################################
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
AXG_DIR="${SCRIPT_DIR}"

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
# 4. Build AXG
########################################
build_axg() {
    if [ ! -d "${AXG_DIR}" ]; then
        echo "ERROR: AXG source directory not found: ${AXG_DIR}"
        return 1
    fi

    cd "${AXG_DIR}" || return 1
    VERSION=$(cat VERSION)

    time ./build.sh || { echo "ERROR: build.sh failed"; return 1; }

    local package="${AXG_DIR}/release/axg-${VERSION}.tar.gz"
    [ ! -f "${package}" ] && { echo "ERROR: Not found: ${package}"; return 1; }

    AGENT_PACKAGE="${package}"
    return 0
}

########################################
# 5. Build the deliverable archive.
#    Extracting it yields axg-<ver>/, where axg-manager.sh is executed.
########################################
package_agent_single() {
    local agent_pkg="$1"
    local out_name="axg-${VERSION}-${BUILD_ARCH}-${DATE_ONLY}.tar.gz"
    local out_pkg="${AXG_DIR}/release/${out_name}"

    log "Packaging AXG release archive"

    [ -f "${agent_pkg}" ] || { echo "ERROR: Not found: ${agent_pkg}"; return 1; }

    # agent_pkg is produced by build-release.sh and already has axg-<ver>/ as its
    # top-level entry. Archive paths do not depend on the file name, so a rename is
    # enough - no need to unpack and re-compress the 1GB image.
    cp -f "${agent_pkg}" "${out_pkg}" || return 1

    # Sanity check: the top-level entry must be the axg-<ver>/ directory.
    local top
    top=$(tar -tzf "${out_pkg}" 2>/dev/null | head -n 1 || true)
    case "${top}" in
        axg-*/) : ;;
        *)
            echo "ERROR: deliverable archive top-level entry is not axg-<ver>/ (got: ${top:-empty})" >&2
            return 1
            ;;
    esac

    # Remove the intermediate package (and its md5) so only the final
    # deliverable remains in release/, avoiding confusion between two identical archives.
    rm -f "${agent_pkg}" "${agent_pkg}.md5"
    (cd "${AXG_DIR}/release" && md5sum "${out_name}" > "${out_name}.md5")

    AGENT_PACKAGE="${out_pkg}"
    return 0
}

########################################
# 6. Main flow
########################################
main() {
    log "Building AXG"

    build_axg || exit 1
    package_agent_single "${AGENT_PACKAGE}" || exit 1

    local out_name
    out_name="$(basename "${AGENT_PACKAGE}")"

    echo ""
    echo "=================================================="
    echo "    Release package build completed"
    echo "=================================================="
    echo "Release package info:"
    echo "  - Version: ${VERSION}"
    echo "  - File: release/${out_name}"
    echo "  - Size: $(du -h "${AGENT_PACKAGE}" | cut -f1)"
    echo "  - MD5: $(cut -d' ' -f1 "${AGENT_PACKAGE}.md5")"
    echo ""
    echo "Release steps:"
    echo "  1. Upload release/${out_name} to the target server"
    echo "  2. tar -xzf ${out_name}"
    echo "  3. cd axg-${VERSION}"
    echo "  4. sudo bash ./axg-manager.sh"
    echo "=================================================="
    log "AXG single archive build completed"
    echo "Artifact path: ${AGENT_PACKAGE}"
}

main