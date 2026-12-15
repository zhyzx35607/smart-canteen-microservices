#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

fail() {
  printf '营业时间恢复冒烟预检失败：%s\n' "$1" >&2
  exit 1
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || fail "缺少命令：$1"
}

version_major() {
  local version="$1"
  if [[ "$version" =~ ^1\.([0-9]+) ]]; then
    printf '%s' "${BASH_REMATCH[1]}"
  elif [[ "$version" =~ ^([0-9]+) ]]; then
    printf '%s' "${BASH_REMATCH[1]}"
  else
    return 1
  fi
}

for command in docker java javac mvn node npm curl python3 openssl rg cmp seq mktemp find; do
  require_command "$command"
done

docker compose version >/dev/null 2>&1 || fail '需要 Docker Compose v2（docker compose）。'
docker info >/dev/null 2>&1 || fail 'Docker daemon 不可用；请启动 Docker Engine/Desktop 并确认当前用户有权限。'

if ! java_output="$(java -version 2>&1)"; then
  fail '无法运行 Java。'
fi
if [[ ! "$java_output" =~ version[[:space:]]\"([^\"]+)\" ]]; then
  fail '无法识别 Java 版本。'
fi
java_version="${BASH_REMATCH[1]}"
java_major="$(version_major "$java_version")" || fail "无法识别 Java 版本：$java_version"
(( java_major >= 17 )) || fail "需要 Java 17 或更高版本，当前为 $java_version。"

if ! javac_output="$(javac -version 2>&1)"; then
  fail '无法运行 javac；请安装完整 JDK。'
fi
javac_version="${javac_output##* }"
javac_major="$(version_major "$javac_version")" || fail "无法识别 javac 版本：$javac_output"
(( javac_major >= 17 )) || fail "需要 JDK 17 或更高版本，当前 javac 为 $javac_version。"

if ! maven_output="$(mvn -version 2>&1)"; then
  fail '无法运行 Maven。'
fi
maven_java_version=''
while IFS= read -r line; do
  if [[ "$line" =~ ^Java\ version:[[:space:]]*([^,[:space:]]+) ]]; then
    maven_java_version="${BASH_REMATCH[1]}"
    break
  fi
done <<< "$maven_output"
[[ -n "$maven_java_version" ]] || fail '无法从 Maven 读取所用 Java 版本。'
maven_java_major="$(version_major "$maven_java_version")" || fail "无法识别 Maven 所用 Java 版本：$maven_java_version"
(( maven_java_major >= 17 )) || fail "Maven 使用 Java $maven_java_version；需要 Java 17 或更高版本。"

node_version="$(node --version 2>/dev/null)" || fail '无法运行 Node.js。'
node_version="${node_version#v}"
node_major="$(version_major "$node_version")" || fail "无法识别 Node.js 版本：$node_version"
(( node_major >= 22 )) || fail "需要 Node.js 22 或更高版本，当前为 $node_version。"
npm --version >/dev/null 2>&1 || fail '无法运行 npm。'
curl --version >/dev/null 2>&1 || fail '无法运行 curl。'
python3 -c 'import socket' >/dev/null 2>&1 || fail 'Python 3 缺少标准库 socket。'
openssl rand -hex 1 >/dev/null 2>&1 || fail '无法使用 OpenSSL 生成本次冒烟的临时密钥。'

if [[ -d "$ROOT/frontend/node_modules/@playwright/test" ]]; then
  chromium_path="$(cd "$ROOT/frontend" && node --input-type=module -e 'import { chromium } from "@playwright/test"; process.stdout.write(chromium.executablePath())' 2>/dev/null)" \
    || fail '无法从已安装的 Playwright 依赖定位 Chromium。'
  [[ -x "$chromium_path" ]] || fail "Playwright Chromium 不可执行：$chromium_path；请运行 cd frontend && npx playwright install chromium。"
else
  browser_cache="${PLAYWRIGHT_BROWSERS_PATH:-${XDG_CACHE_HOME:-${HOME:-}/.cache}/ms-playwright}"
  if [[ "$browser_cache" == 0 ]]; then
    browser_cache="$ROOT/frontend/node_modules/playwright-core/.local-browsers"
  fi
  [[ -d "$browser_cache" ]] || fail "未找到 Playwright 浏览器缓存：$browser_cache；请运行 cd frontend && npx playwright install chromium。"
  chromium_path=''
  while IFS= read -r candidate; do
    if [[ -x "$candidate" ]]; then
      chromium_path="$candidate"
      break
    fi
  done < <(find "$browser_cache" -type f \( -name chrome -o -name chrome-headless-shell \) -print 2>/dev/null)
  [[ -n "$chromium_path" ]] || fail "未在 Playwright 浏览器缓存中找到 Chromium：$browser_cache；请运行 cd frontend && npx playwright install chromium。"
fi

printf '预检通过：Docker Compose daemon、Java/JDK 17+、Maven、Node.js 22+/npm、curl、Python 3、OpenSSL 和 Playwright Chromium。\n'

RECOVERY_TMP="${TMPDIR:-/tmp}/opening-hours-recovery"
mkdir -p "$RECOVERY_TMP/npm-cache" "$RECOVERY_TMP/playwright-results"
export NPM_CONFIG_CACHE="$RECOVERY_TMP/npm-cache"
export npm_config_cache="$NPM_CONFIG_CACHE"
export WINDOW_HOURS_TRACE_DIR="$RECOVERY_TMP/playwright-results"

unset DIETARY_NACOS_ADDR DIETARY_ROCKETMQ_NAMESRV
unset DIETARY_NACOS_IMAGE DIETARY_MYSQL_IMAGE DIETARY_REDIS_IMAGE DIETARY_ROCKETMQ_IMAGE
unset MYSQL_PASSWORD JWT_SECRET INTERNAL_TOKEN
unset NACOS_ADDR ROCKETMQ_NAMESRV MYSQL_HOST MYSQL_PORT MYSQL_USER REDIS_HOST REDIS_PORT SERVER_PORT
unset JAVA_TOOL_OPTIONS _JAVA_OPTIONS JDK_JAVA_OPTIONS MAVEN_OPTS MAVEN_ARGS
for variable in ${!SPRING_@}; do
  unset "$variable"
done

printf '正在执行隔离的窗口营业时间与暂停恢复浏览器验收。\n'
exec bash "$ROOT/scripts/smoke-window-hours.sh"
