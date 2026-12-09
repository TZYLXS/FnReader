#!/usr/bin/env bash
# 送审版：基于当前构建目录，去掉 manifest changelog 与所有更新日志文件后重新签名打包
set -e
BASE="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$BASE/build/fnos-legado"
OUT="$BASE/dist/legado-web-review.fpk"
TMP="$BASE/build/review"
FNPACK="$BASE/build-tools/fnpack-1.3.4.exe"
[ -x "$FNPACK" ] || FNPACK="$BASE/build-tools/fnpack-1.3.3.exe"
[ -d "$SRC" ] || { echo "缺少 $SRC，请先执行 tools/build-fpk.sh"; exit 1; }
rm -rf "$TMP" && mkdir -p "$TMP" && cp -r "$SRC/." "$TMP/"
PY="${PY:-python3}"
node -e '
const fs=require("fs"),path=require("path");const T=process.argv[1];
const mf=path.join(T,"manifest");let s=fs.readFileSync(mf,"utf8");
s=s.split(/\r?\n/).filter(l=>!l.startsWith("changelog=")).join("\n")+"\n";fs.writeFileSync(mf,s);
function walk(d){for(const f of fs.readdirSync(d)){const p=path.join(d,f);const st=fs.statSync(p);if(st.isDirectory())walk(p);else if(/更新日志|changelog/i.test(f))fs.rmSync(p);}}
walk(T);console.log("review: manifest changelog removed, changelog files removed");
' "$(cygpath -w "$TMP" 2>/dev/null || echo "$TMP")"
cd "$TMP"
rm -f ./*.fpk
"$FNPACK" build
cp ./*.fpk "$OUT"
ls -lh "$OUT"
