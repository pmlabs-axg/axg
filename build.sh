#!/bin/bash
set -e

trap 'echo "Build failed, command: $BASH_COMMAND"' ERR

########################################
# Build timing
########################################

BUILD_START_TIME=$(date +%s)

function now_time()
{
    date +%s
}


function cost_time()
{
    local name=$1
    local start=$2
    local end=$(now_time)

    echo "${name} elapsed: $((end-start))s"
}

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

########################################
# Read version
########################################

if [ -f "VERSION" ]; then
   VERSION=$(cat VERSION)
else
   echo "ERROR: VERSION file not found"
   exit 1
fi


########################################
# Detect CPU architecture
########################################

ARCH=$(uname -m)

case "${ARCH}" in
  x86_64|amd64)
      BUILD_ARCH="x86_64"
      ;;

  *)

      echo "ERROR: Unsupported architecture: ${ARCH}"
      exit 1
      ;;

esac

########################################
# Start build
########################################

echo "=========================================="
echo "Build frontend + image + package"
echo "=========================================="

echo "[1/2] Building Docker image..."
STAGE_START=$(now_time)
./build-axg.sh
cost_time "Docker image build" $STAGE_START

echo "[2/2] Packaging release..."
STAGE_START=$(now_time)
./build-release.sh
cost_time "Intermediate package build" $STAGE_START

########################################
# Final check
########################################


PACKAGE="release/axg-${VERSION}.tar.gz"

if [ ! -f "$PACKAGE" ]; then
   echo "ERROR: Intermediate package not found: $PACKAGE"
   exit 1
fi

echo ""
echo "Intermediate package: $PACKAGE"
ls -lh "$PACKAGE"

TOTAL_END=$(now_time)
echo "Total elapsed: $((TOTAL_END-BUILD_START_TIME))s"

