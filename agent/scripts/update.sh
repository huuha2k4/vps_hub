#!/bin/sh
set -eu
[ "$#" -eq 1 ] || { printf '%s\n' 'Usage: update.sh release-version' >&2; exit 1; }
exec sh "$(dirname "$0")/install.sh" --update --version "$1"
