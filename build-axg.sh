#!/bin/bash
set -e
set -o pipefail

########################################
# Current directory
########################################

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "${SCRIPT_DIR}"

########################################
# VERSION
########################################

if [ -f "VERSION" ]; then
	VERSION=$(cat VERSION)
else
	echo "ERROR: VERSION file not found"
	exit 1
fi

IMAGE_NAME="axg:${VERSION}"

########################################
# Select build files by CPU architecture
########################################

ARCH=$(uname -m)

case "${ARCH}" in

	x86_64|amd64)
		BUILD_ARCH="x86_64"
		DOCKERFILE="Dockerfile.x86"
		REQUIREMENTS_FILE="requirements.x86.txt"
		PYTHON_PKG="lib/Python-3.11.9.tgz"
		;;

	*)
		echo "ERROR: Unsupported CPU architecture: ${ARCH}"
		exit 1
		;;

esac

HTTP_PROXY="${http_proxy:-$HTTP_PROXY}"
HTTPS_PROXY="${https_proxy:-$HTTPS_PROXY}"

echo "=========================================="
echo "Building AXG image"
echo "=========================================="
echo "Version: ${VERSION}"
echo "Architecture: ${BUILD_ARCH}"
echo "Dockerfile: ${DOCKERFILE}"
echo "Python source package: ${PYTHON_PKG}"
echo "Requirements: ${REQUIREMENTS_FILE}"
echo "Proxy: ${HTTPS_PROXY:-none}"

########################################
# Check build dependencies
########################################

echo ""
echo "=========================================="
echo "Check ${BUILD_ARCH} build dependencies"
echo "=========================================="

if [ ! -f "${DOCKERFILE}" ]; then
	echo "ERROR: Dockerfile not found: ${DOCKERFILE}"
	exit 1
fi

if [ ! -f "${REQUIREMENTS_FILE}" ]; then
	echo "ERROR: requirements not found: ${REQUIREMENTS_FILE}"
	exit 1
fi

if [ ! -f "${PYTHON_PKG}" ]; then
	echo "ERROR: Python source package not found: ${PYTHON_PKG}"
	exit 1
fi

echo "${BUILD_ARCH} build dependencies check passed"

########################################
# Check dist write permission before the long build
########################################

mkdir -p dist
DIST_FILE="dist/axg-${VERSION}.tar.gz"

if [ ! -w dist ]; then
	echo "ERROR: dist/ is not writable (owner: $(ls -ld dist | awk '{print $3}'))."
	echo "Fix with: sudo chown -R $(id -un) dist"
	exit 1
fi

if [ -e "${DIST_FILE}" ] && [ ! -w "${DIST_FILE}" ]; then
	echo "ERROR: ${DIST_FILE} is not writable (owner: $(ls -l "${DIST_FILE}" | awk '{print $3}'))."
	echo "Fix with: sudo rm -f ${DIST_FILE}  (or: sudo chown $(id -un) ${DIST_FILE})"
	exit 1
fi

########################################
# Docker build
########################################

echo ""
echo "Starting Docker image build..."

docker build \
	--network=host \
	--build-arg AGW_VERSION="${VERSION}" \
	--build-arg HTTP_PROXY="${HTTP_PROXY}" \
	--build-arg HTTPS_PROXY="${HTTPS_PROXY}" \
	-f "${DOCKERFILE}" \
	-t "${IMAGE_NAME}" \
	.

########################################
# Save image
########################################

docker save "${IMAGE_NAME}" | gzip > "${DIST_FILE}"

if [ ! -s "${DIST_FILE}" ]; then
	echo "ERROR: Image save failed or file empty: ${DIST_FILE}"
	exit 1
fi

echo "Image saved:"
ls -lh "${DIST_FILE}"

echo ""
echo "=========================================="
echo "Build completed: ${IMAGE_NAME}"
echo "=========================================="

