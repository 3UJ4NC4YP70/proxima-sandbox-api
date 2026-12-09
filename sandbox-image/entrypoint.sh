#!/bin/sh
set -eu
chown 1000:1000 /workspace
exec gosu 1000:1000 "$@"
