#!/usr/bin/env bash
# 组装 fnOS 应用包并调用 fnpack 打包（Windows / Linux 通用）
set -e

BASE="$(cd "$(dirname "$0")/.." && pwd)"

# 应用目录可能是 legado-web（仓库）或 fnos-legado（本地工作目录）
# 两个都在时取 manifest 最新的那个，避免用到过期副本
SRC=""
NEWEST=0
for d in "$BASE/legado-web" "$BASE/fnos-legado"; do
  [ -f "$d/manifest" ] || continue
  ts=$(stat -c %Y "$d/manifest" 2>/dev/null || stat -f %m "$d/manifest" 2>/dev/null || echo 0)
  if [ "$ts" -gt "$NEWEST" ]; then NEWEST="$ts"; SRC="$d"; fi
done
if [ -z "$SRC" ]; then echo "找不到应用目录（legado-web / fnos-legado）"; exit 1; fi
echo "应用目录: $SRC"

OUT="$BASE/build/$(basename "$SRC")"
DIST="$BASE/dist"
mkdir -p "$DIST"

echo "==> 1/4 打包前端服务（esbuild）"
cd "$SRC/app/server"
NODE_BIN="${NODE:-node}"
ESB=node_modules/esbuild/bin/esbuild
if [ -n "${FNREADER_ESBUILD:-}" ] && [ -f "${FNREADER_ESBUILD}" ]; then
  # 显式指定 esbuild 可执行文件（本机没有平台包时用下载的二进制）
  "$FNREADER_ESBUILD" src/server.js --bundle --platform=node --target=node18 --format=cjs --minify --outfile=server.bundle.js >/dev/null
  "$FNREADER_ESBUILD" src/parse-worker.js --bundle --platform=node --target=node18 --format=cjs --minify --outfile=parse-worker.bundle.js >/dev/null
elif [ -f "$ESB" ] && "$ESB" --version >/dev/null 2>&1; then
  # Linux 下是原生可执行文件，直接跑
  "$ESB" src/server.js --bundle --platform=node --target=node18 --format=cjs --minify --outfile=server.bundle.js >/dev/null
  "$ESB" src/parse-worker.js --bundle --platform=node --target=node18 --format=cjs --minify --outfile=parse-worker.bundle.js >/dev/null
elif [ -f "$ESB" ]; then
  # Windows 下是 JS 包装脚本，用 node 跑
  "$NODE_BIN" "$ESB" src/server.js --bundle --platform=node --target=node18 --format=cjs --minify --outfile=server.bundle.js >/dev/null
  "$NODE_BIN" "$ESB" src/parse-worker.js --bundle --platform=node --target=node18 --format=cjs --minify --outfile=parse-worker.bundle.js >/dev/null
else
  npx --yes esbuild src/server.js --bundle --platform=node --target=node18 --format=cjs --minify --outfile=server.bundle.js >/dev/null
  npx --yes esbuild src/parse-worker.js --bundle --platform=node --target=node18 --format=cjs --minify --outfile=parse-worker.bundle.js >/dev/null
fi

echo "==> 2/4 组装应用目录"
rm -rf "$OUT"
mkdir -p "$OUT/app/server" "$OUT/app/ui/images" "$OUT/wizard" "$OUT/config" "$OUT/cmd"

cp "$SRC/manifest" "$OUT/manifest"
cp "$SRC/ICON.PNG" "$SRC/ICON_256.PNG" "$OUT/"
cp "$SRC/config/privilege" "$SRC/config/resource" "$OUT/config/"
cp "$SRC"/cmd/* "$OUT/cmd/"
chmod +x "$OUT"/cmd/*
cp "$SRC/app/ui/config" "$OUT/app/ui/config"
cp "$SRC/app/ui/images/"*.png "$OUT/app/ui/images/"
cp "$SRC/app/server/server.bundle.js" "$OUT/app/server/"
cp "$SRC/app/server/parse-worker.bundle.js" "$OUT/app/server/parse-worker.js"
# 随包 libatomic（nodejs_v26 在部分系统缺 libatomic.so.1）
if [ -d "$SRC/app/server/lib" ]; then
  mkdir -p "$OUT/app/server/lib"
  cp -r "$SRC/app/server/lib/." "$OUT/app/server/lib/"
fi

# 随包 Node runtime（不依赖应用中心 nodejs_v26）
NODE_RUNTIME="$BASE/build-cache/node-linux/bin/node"
if [ -d "$SRC/app/server/runtime/node" ]; then
  # CI 已在源码树里放好（workflow: Bundle Node runtime）
  mkdir -p "$OUT/app/server/runtime"
  cp -r "$SRC/app/server/runtime/." "$OUT/app/server/runtime/"
  chmod +x "$OUT/app/server/runtime/node/bin/node" 2>/dev/null || true
elif [ -f "$NODE_RUNTIME" ]; then
  mkdir -p "$OUT/app/server/runtime/node/bin" "$OUT/app/server/runtime/node/lib"
  cp "$NODE_RUNTIME" "$OUT/app/server/runtime/node/bin/node"
  chmod +x "$OUT/app/server/runtime/node/bin/node"
  if [ -f "$SRC/app/server/lib/libatomic.so.1" ]; then
    cp "$SRC/app/server/lib/libatomic.so.1" "$OUT/app/server/runtime/node/lib/"
  fi
fi

# Python 规则引擎（可选，缺 legado_rule 时自动回退 Node）

if [ -d "$SRC/app/server/python" ]; then
  mkdir -p "$OUT/app/server/python"
  cp -r "$SRC/app/server/python/." "$OUT/app/server/python/"
fi

mkdir -p "$OUT/app/web"
cp -r "$SRC/app/web/." "$OUT/app/web/"

# 系统更新日志随包发布
mkdir -p "$OUT/app/web/docs"
if [ -d "$BASE/docs" ]; then
  cp "$BASE"/docs/*.md "$OUT/app/web/docs/" 2>/dev/null || true
fi
if [ -f "$DIST/更新日志.txt" ]; then
  cp "$DIST/更新日志.txt" "$OUT/app/web/docs/changelog.txt"
elif [ -f "$BASE/docs/更新日志.txt" ]; then
  cp "$BASE/docs/更新日志.txt" "$OUT/app/web/docs/changelog.txt"
fi

echo "==> 3/4 检查包结构"
for f in manifest config/privilege config/resource ICON.PNG ICON_256.PNG app/ui/config app/server/server.bundle.js app/web/index.html app/server/runtime/node/bin/node; do
  [ -e "$OUT/$f" ] || { echo "缺少文件: $f"; exit 1; }
done
du -sh "$OUT"

echo "==> 4/4 fnpack build（签名）"
cd "$OUT"
FNPACK=""
if [ -x "$BASE/build-tools/fnpack-1.3.3.exe" ]; then FNPACK="$BASE/build-tools/fnpack-1.3.4.exe"
[ -x "$FNPACK" ] || FNPACK="$BASE/build-tools/fnpack-1.3.3.exe"
elif command -v fnpack >/dev/null 2>&1; then FNPACK="fnpack"
elif [ -x "$BASE/build-tools/fnpack.exe" ]; then FNPACK="$BASE/build-tools/fnpack.exe"
else echo "找不到 fnpack（本地请放到 build-tools/fnpack-1.3.3.exe）"; exit 1; fi
if ! "$FNPACK" cert status >/dev/null 2>&1 && [ -f "$BASE/build-tools/developer.key" ] && [ -f "$BASE/build-tools/developer.crt" ]; then
  echo "检测到 developer.key / developer.crt，自动导入签名证书…"
  "$FNPACK" cert import -key "$BASE/build-tools/developer.key" -crt "$BASE/build-tools/developer.crt" >/dev/null 2>&1 || true
fi
if "$FNPACK" cert status >/dev/null 2>&1; then
  echo "签名证书已配置"
else
  echo "未导入签名证书。请先执行："
  echo "  $FNPACK cert import -key ./developer.key -crt ./developer.crt"
  if [ "${FNREADER_ALLOW_UNSIGNED:-0}" != "1" ]; then
    echo "正式版默认拒绝未签名打包；仅本地调试可设 FNREADER_ALLOW_UNSIGNED=1"; exit 1
  fi
  echo "FNREADER_ALLOW_UNSIGNED=1，继续未签名打包（不用于发布）"
fi
"$FNPACK" build
mv -f "$(basename "$SRC").fpk" "$DIST/legado-web.fpk" 2>/dev/null || mv -f *.fpk "$DIST/legado-web.fpk"
ls -lh "$DIST"
