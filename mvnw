#!/bin/sh
set -eu

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
if [ -z "${HOME:-}" ] && [ -z "${MAVEN_USER_HOME:-}" ]; then
  export MAVEN_USER_HOME="${TMPDIR:-/tmp}/canteen-maven-home"
fi
cd "$script_dir/canteen-backend"
exec ./mvnw "$@"
