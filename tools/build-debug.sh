#!/usr/bin/env bash
# 构建 debug 版（legado-web-debug）：同步源码 → 递增 0.0.X（或指定版本）→ fnpack
set -e
BASE="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$BASE/fnos-legado"
DBG="$BASE/debug/legado-web-debug"
PY="${PY:-C:/Users/csjt1/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/python/python.exe}"
NODE="${NODE:-C:/Users/csjt1/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node.exe}"
ESB="${FNREADER_ESBUILD:-}"
VER="$1"

mkdir -p "$DBG/app/server" "$DBG/app/web"

echo "==> 打包服务端（esbuild）"
cd "$SRC/app/server"
if [ -n "$ESB" ] && [ -f "$ESB" ]; then
  "$ESB" src/server.js --bundle --platform=node --target=node18 --format=cjs --minify --outfile=server.bundle.js >/dev/null
  "$ESB" src/parse-worker.js --bundle --platform=node --target=node18 --format=cjs --minify --outfile=parse-worker.bundle.js >/dev/null
else
  "$NODE" node_modules/esbuild/bin/esbuild src/server.js --bundle --platform=node --target=node18 --format=cjs --minify --outfile=server.bundle.js >/dev/null
  "$NODE" node_modules/esbuild/bin/esbuild src/parse-worker.js --bundle --platform=node --target=node18 --format=cjs --minify --outfile=parse-worker.bundle.js >/dev/null
fi

echo "==> 同步代码到 debug 目录"
cp "$SRC/app/server/server.bundle.js" "$DBG/app/server/server.bundle.js"
if [ -f "$SRC/app/server/parse-worker.bundle.js" ]; then cp "$SRC/app/server/parse-worker.bundle.js" "$DBG/app/server/parse-worker.js"; elif [ -f "$SRC/app/server/parse-worker.js" ]; then cp "$SRC/app/server/parse-worker.js" "$DBG/app/server/parse-worker.js"; fi
rm -rf "$DBG/app/server/python" "$DBG/app/server/java" "$DBG/app/server/src"
cp -r "$SRC/app/server/python" "$DBG/app/server/python"
if [ -d "$SRC/app/server/lib" ]; then mkdir -p "$DBG/app/server/lib"; cp -r "$SRC/app/server/lib/." "$DBG/app/server/lib/"; fi
cp -r "$SRC/app/web/." "$DBG/app/web/"
# 随包 Node runtime
if [ -f "$BASE/build-cache/node-linux/bin/node" ]; then
  rm -rf "$DBG/app/server/runtime"
  mkdir -p "$DBG/app/server/runtime/node/bin" "$DBG/app/server/runtime/node/lib"
  cp "$BASE/build-cache/node-linux/bin/node" "$DBG/app/server/runtime/node/bin/node"
  chmod +x "$DBG/app/server/runtime/node/bin/node"
  if [ -f "$SRC/app/server/lib/libatomic.so.1" ]; then
    cp "$SRC/app/server/lib/libatomic.so.1" "$DBG/app/server/runtime/node/lib/"
  fi
fi
cp "$SRC/cmd/"* "$DBG/cmd/" 2>/dev/null || true

mkdir -p "$DBG/app/web/docs"
if [ -d "$BASE/docs" ]; then cp "$BASE/docs/"*.md "$DBG/app/web/docs/" 2>/dev/null || true; fi

echo "==> 同步 manifest（依赖/端口按 debug 改写）"
OLD_DEBUG_VER=$(grep '^version' "$DBG/manifest" | head -1 | cut -d= -f2 | tr -d ' \r')
cp "$SRC/manifest" "$DBG/manifest"
"$PY" - "$DBG/manifest" "$OLD_DEBUG_VER" <<'PYEOF2'
import io, re, sys
p, old_ver = sys.argv[1], sys.argv[2]
s = io.open(p, encoding='utf-8').read()
if re.match(r'^0\.\d+\.\d+$', old_ver or ''):
    s = re.sub(r'(?m)^version\s*=.*$', 'version           = ' + old_ver, s)
s = re.sub(r'(?m)^appname\s*=.*$', 'appname               = legado-web-debug', s)
s = re.sub(r'(?m)^display_name\s*=.*$', 'display_name          = 阅读Debug', s)
s = re.sub(r'(?m)^service_port\s*=.*$', 'service_port          = 1123', s)
s = re.sub(r'(?m)^desktop_applaunchname\s*=.*$', 'desktop_applaunchname = legado-web-debug.main', s)
s = re.sub(r'(?m)^desc\s*=.*$', 'desc                  = 内部调试版（本地模拟通过后上 NAS 实测用）', s)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
PYEOF2

echo "==> 设置 debug 版本号"
"$PY" - "$DBG" "$VER" <<'PYEOF'
import io, re, sys
dbg, ver = sys.argv[1], sys.argv[2]
mpath = dbg + '/manifest'
s = io.open(mpath, encoding='utf-8-sig').read()
cur = re.search(r'^version\s*=\s*(.+)$', s, re.M).group(1).strip()
if not ver:
    parts = cur.split('.')
    ver = '.'.join(parts[:2] + [str(int(parts[2]) + 1)])
s = re.sub(r'^version\s*=.*$', 'version           = ' + ver, s, count=1, flags=re.M)
s = re.sub(r'^changelog\s*=.*$', 'changelog         = ' + ver + ' debug 内部调试包', s, count=1, flags=re.M)
io.open(mpath, 'w', encoding='utf-8', newline='\n').write(s)
ipath = dbg + '/app/web/index.html'
h = io.open(ipath, encoding='utf-8').read()
h = re.sub(r'content="\d+\.\d+\.\d+"', 'content="' + ver + '"', h, count=1)
h = re.sub(r'\?v=\d+\.\d+\.\d+', '?v=' + ver, h)
io.open(ipath, 'w', encoding='utf-8', newline='\n').write(h)
print('调试版版本号:', ver)
PYEOF

echo "==> fnpack 打包"
cd "$DBG"
rm -f ./*.fpk
FNPACK="$BASE/build-tools/fnpack-1.3.4.exe"
[ -x "$FNPACK" ] || FNPACK="$BASE/build-tools/fnpack-1.3.3.exe"
[ -x "$FNPACK" ] || FNPACK="$BASE/build-tools/fnpack.exe"
if ! "$FNPACK" cert status >/dev/null 2>&1 && [ -f "$BASE/build-tools/developer.key" ] && [ -f "$BASE/build-tools/developer.crt" ]; then
  echo "检测到 developer.key / developer.crt，自动导入签名证书…"
  "$FNPACK" cert import -key "$BASE/build-tools/developer.key" -crt "$BASE/build-tools/developer.crt" >/dev/null 2>&1 || true
fi
if "$FNPACK" cert status >/dev/null 2>&1; then
  echo "使用已导入的开发者证书签名"
else
  echo "警告：未导入签名证书，debug 包未签名（发布包必须签名）"
fi
"$FNPACK" build >/dev/null
ls -lh ./*.fpk
