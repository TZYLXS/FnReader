#!/usr/bin/env bash
# 一键发版：升版本 → 构建 FPK → 装 NAS → 提交并打 tag 推送 → 等 CI 出 Release
# 用法: bash tools/auto-release.sh "改动说明1；改动说明2"
set -e

BASE="$(cd "$(dirname "$0")/.." && pwd)"
NODE="${NODE:-C:/Users/csjt1/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node.exe}"
PY="${PY:-C:/Users/csjt1/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/python/python.exe}"
REPO="${REPO:-C:/Users/csjt1/AppData/Local/Temp/FnReader}"
NOTE="${1:?用法: auto-release.sh \"改动说明1；改动说明2\"}"

cd "$BASE"

echo "==> 1/6 升版本 + 写更新日志"
if [ "${SKIP_BUMP:-0}" = "1" ]; then
  echo "（SKIP_BUMP=1，版本号已在文件里改好，跳过 bump）"
else
  "$PY" tools/release.py "$NOTE" | tail -3
  # 更新日志以 dist 为准，同步回 docs，避免旧副本再次覆盖仓库
  [ -f dist/更新日志.md ] && cp dist/更新日志.md docs/更新日志.md
  [ -f dist/更新日志.txt ] && cp dist/更新日志.txt docs/更新日志.txt
fi
VER=$(grep -m1 '^version=' "$BASE/fnos-legado/manifest" | cut -d= -f2)
echo "版本: $VER"

echo "==> 2/6 构建 FPK"
NODE="$NODE" bash tools/build-fpk.sh >/dev/null
ls -lh dist/legado-web.fpk

echo "==> 3/6 部署到 NAS（保留数据目录）"
VOLUME="${VOLUME:-4}"
DATA="/vol${VOLUME}/@appdata/legado-web"
"$NODE" tools/ssh.js put "$BASE/dist/legado-web.fpk" "//tmp/legado-web-new.fpk" >/dev/null
# 卸载会连 @appdata 一起删，所以先备份再装回来
"$NODE" tools/ssh.js exec "\
S=$DATA; B=\${S}.bak-deploy; \
echo 'a!123456' | sudo -S -p '' appcenter-cli stop legado-web >/dev/null 2>&1; sleep 1; \
echo 'a!123456' | sudo -S -p '' rm -rf \$B; \
[ -d \$S ] && echo 'a!123456' | sudo -S -p '' cp -a \$S \$B; \
echo 'a!123456' | sudo -S -p '' appcenter-cli uninstall legado-web >/dev/null 2>&1; sleep 1; \
echo 'a!123456' | sudo -S -p '' appcenter-cli install-fpk --volume $VOLUME /tmp/legado-web-new.fpk 2>&1 | tr '\r' '\n' | grep -i 'complete' | tail -1; \
if [ -d \$B ]; then echo 'a!123456' | sudo -S -p '' rm -rf \$S; echo 'a!123456' | sudo -S -p '' mv \$B \$S; echo 'a!123456' | sudo -S -p '' chown -R legado:legado \$S; fi; \
echo 'a!123456' | sudo -S -p '' appcenter-cli start legado-web >/dev/null 2>&1; sleep 3" 2>&1 | tail -2

echo "==> 4/6 同步文件到仓库副本"
"$PY" - "$BASE" "$REPO" <<'PYEOF'
import io, os, shutil, sys
base, repo = sys.argv[1], sys.argv[2]
pairs = [
    ("fnos-legado/manifest", "legado-web/manifest"),
    ("fnos-legado/app/web/app.js", "legado-web/app/web/app.js"),
    ("fnos-legado/app/web/index.html", "legado-web/app/web/index.html"),
    ("fnos-legado/app/web/style.css", "legado-web/app/web/style.css"),
    ("fnos-legado/app/web/markdown.js", "legado-web/app/web/markdown.js"),
    ("fnos-legado/app/web/qrcode.min.js", "legado-web/app/web/qrcode.min.js"),
    ("dist/更新日志.txt", "docs/更新日志.txt"),
    ("dist/更新日志.md", "docs/更新日志.md"),
]
for src, dst in pairs:
    s = os.path.join(base, src)
    if os.path.exists(s):
        os.makedirs(os.path.dirname(os.path.join(repo, dst)), exist_ok=True)
        shutil.copy2(s, os.path.join(repo, dst))
# Python 引擎与随包原生依赖（vendor / vendor39 / libatomic）也要进仓库，否则 CI 打出来的 FPK 是旧的
for sub in ("python", "lib", "runtime"):
    src = os.path.join(base, "fnos-legado/app/server", sub)
    dst = os.path.join(repo, "legado-web/app/server", sub)
    if os.path.isdir(src):
        shutil.copytree(src, dst, dirs_exist_ok=True, ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
# 所有服务端源码（含子目录，如 ebook/）
src_dir = os.path.join(base, "fnos-legado/app/server/src")
dst_dir = os.path.join(repo, "legado-web/app/server/src")
os.makedirs(dst_dir, exist_ok=True)
for root, _dirs, names in os.walk(src_dir):
    rel = os.path.relpath(root, src_dir)
    target = os.path.join(dst_dir, rel) if rel != "." else dst_dir
    os.makedirs(target, exist_ok=True)
    for name in names:
        if name.endswith(".js"):
            shutil.copy2(os.path.join(root, name), os.path.join(target, name))
# 文档：本地 docs 里新增/改过的 md 也一起同步
local_docs = os.path.join(base, "docs")
if os.path.isdir(local_docs):
    repo_docs = os.path.join(repo, "docs")
    os.makedirs(repo_docs, exist_ok=True)
    for name in os.listdir(local_docs):
        # 更新日志以 dist 为准（上面已同步），避免用本地 docs 里的旧副本覆盖
        if name.endswith(".md") and not name.startswith("更新日志"):
            shutil.copy2(os.path.join(local_docs, name), os.path.join(repo_docs, name))
print("synced")
PYEOF

echo "==> 5/6 提交并推送（GitHub API）"
TOK_CHK="${GH_TOKEN:-$(powershell.exe -NoProfile -ExecutionPolicy Bypass -File 'C:/Users/csjt1/AppData/Local/Temp/gettok.ps1' | tr -d '\r\n')}"
CODE=$(curl -k -s -o /dev/null -w '%{http_code}' -m 20 -H "Authorization: Bearer $TOK_CHK" "https://api.github.com/repos/TZYLXS/FnReader/git/ref/tags/v$VER")
if [ "$CODE" = "200" ]; then
  echo "tag v$VER 已存在，拒绝覆盖历史 tag（请检查版本号）"; exit 1
fi
TOK="${GH_TOKEN:-$(powershell.exe -NoProfile -ExecutionPolicy Bypass -File 'C:\Users\csjt1\AppData\Local\Temp\gettok.ps1' | tr -d '\r\n')}"
[ -n "$TOK" ] || { echo "拿不到 GitHub token"; exit 1; }
FILES_LIST="$BASE/dist/.pushfiles.txt"
: > "$FILES_LIST"
echo "legado-web/manifest" >> "$FILES_LIST"
find "$REPO/legado-web/app/server/src" "$REPO/legado-web/app/server/python" "$REPO/legado-web/app/server/lib" -type f 2>/dev/null | sed "s|^$REPO/||" >> "$FILES_LIST"
find "$REPO/docs" -name '*.md' | sed "s|^$REPO/||" >> "$FILES_LIST"
{
  echo "legado-web/app/web/app.js"
  echo "legado-web/app/web/index.html"
  echo "legado-web/app/web/style.css"
  echo "legado-web/app/web/markdown.js"
  echo "legado-web/app/web/qrcode.min.js"
  echo "docs/更新日志.txt"
  echo "docs/更新日志.md"
} >> "$FILES_LIST"
NODE_TLS_REJECT_UNAUTHORIZED=0 GH_TOKEN="$TOK" "$NODE" tools/gh-push-files.js "$REPO" "v$VER" "release(v$VER): $NOTE" "@dist/.pushfiles.txt" | tail -3

echo "==> 6/6 等 CI 出 Release"
NODE_TLS_REJECT_UNAUTHORIZED=0 GH_TOKEN="$TOK" "$NODE" tools/ci-wait.js "v$VER" | tail -5
curl -s http://10.5.4.70:1122/api/health; echo
echo "完成：v$VER"
