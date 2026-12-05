#!/usr/bin/env bash
# 导入 FPK 开发者证书：把 developer.key / developer.crt 放到 build-tools/ 后执行一次
set -e
BASE="$(cd "$(dirname "$0")/.." && pwd)"
FNPACK="$BASE/build-tools/fnpack-1.3.3.exe"
[ -x "$FNPACK" ] || FNPACK="$BASE/build-tools/fnpack.exe"
KEY="${1:-$BASE/build-tools/developer.key}"
CRT="${2:-$BASE/build-tools/developer.crt}"
[ -f "$KEY" ] || { echo "缺少私钥：$KEY（从 fnOS 开发者控制台下载证书时一并提供）"; exit 1; }
[ -f "$CRT" ] || { echo "缺少证书：$CRT"; exit 1; }
"$FNPACK" cert import -key "$KEY" -crt "$CRT"
"$FNPACK" cert status
