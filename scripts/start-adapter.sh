#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
: "${FOLLOW_THROUGH_MODE:=fixture}"
export FOLLOW_THROUGH_MODE
exec node dist/server.cjs "$@"
