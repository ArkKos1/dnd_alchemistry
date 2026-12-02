#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js is not installed. Download LTS from https://nodejs.org"
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "Installing dependencies..."
  npm install
fi

if [ ! -f "dist/index.html" ] || [ ! -f "dist-server/server.mjs" ]; then
  echo "Building application..."
  npm run build
fi

export NODE_ENV=production
export PORT="${PORT:-3000}"

echo "Starting Alchemy Crucible D&D server on port $PORT..."
node dist-server/server.mjs
