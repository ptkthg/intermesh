#!/bin/sh
set -eu
cd "$(dirname "$0")"
node -e 'if(Number(process.versions.node.split(".")[0])<24)process.exit(1)'
npm link
