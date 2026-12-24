#!/bin/bash
set -e

echo "=== RzWeb Build Script ==="

# Vite 7 needs Node 20.19+ (crypto.hash). Cloudflare Pages v2 still injects
# Node 18 via NODE_VERSION even when .nvmrc pins 22.12.0.
node_ok() {
    node -e 'const [maj,min]=process.versions.node.split(".").map(Number); process.exit((maj===20&&min>=19)||maj>=22?0:1)'
}

echo "Node $(node -v)"
if ! node_ok; then
    echo "Node $(node -v) is below engines; installing 22.12.0..."
    if command -v asdf >/dev/null 2>&1; then
        asdf install nodejs 22.12.0
        asdf local nodejs 22.12.0
        NODE_HOME="$(asdf where nodejs)"
        export PATH="${NODE_HOME}/bin:${PATH}"
        hash -r
    fi
    if ! node_ok; then
        NODE_DIST="node-v22.12.0-linux-x64"
        curl -fsSL "https://nodejs.org/dist/v22.12.0/${NODE_DIST}.tar.gz" -o "/tmp/${NODE_DIST}.tar.gz"
        tar -xzf "/tmp/${NODE_DIST}.tar.gz" -C /tmp
        export PATH="/tmp/${NODE_DIST}/bin:${PATH}"
        hash -r
    fi
    if ! node_ok; then
        echo "Error: need Node 20.19+ or 22.12+ (have $(node -v)). Set Cloudflare NODE_VERSION=22." >&2
        exit 1
    fi
    echo "Now using $(command -v node) $(node -v)"
fi

echo "Installing dependencies..."
npm ci

# a preview of a branch takes the engine that is published, whatever it is.
if [ -n "$CF_PAGES_BRANCH" ] && [ "$CF_PAGES_BRANCH" != main ]; then export RZWEB_UNPINNED_ENGINE=1; fi

echo "Building..."
npm run build

echo "=== Build Complete ==="
ls -la dist/
