#!/usr/bin/env node
'use strict';

/**
 * fnOS 安装向导落盘脚本。
 *
 * 只写首次安装可确定的配置：
 * - accessMode / apiToken
 * - ebookMode / ebookEnabled
 * - downloadDir（TXT 导出与传输缓存目录）
 *
 * 注意：这里不写 setupVersion。软总线放行仍由用户首次打开 Web 后，
 * 在“缓存位置 / 软总线”引导页显式确认，避免把下载目录误当成总线初始化状态。
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function log(message) {
  console.log(`[install-wizard] ${message}`);
}

function fail(message) {
  console.error(`[install-wizard] ${message}`);
  process.exit(1);
}

function clean(value) {
  return String(value == null ? '' : value).trim();
}

const dataDir = clean(process.env.TRIM_PKGVAR);
if (!dataDir) fail('TRIM_PKGVAR 未设置，无法定位应用数据目录');

fs.mkdirSync(dataDir, { recursive: true });
const configFile = path.join(dataDir, 'config.json');

let config = {};
try {
  config = JSON.parse(fs.readFileSync(configFile, 'utf8')) || {};
} catch {
  config = {};
}

function setAccessSecurity() {
  const mode = clean(process.env.wizard_access_mode).toLowerCase();
  if (mode) {
    if (!['lan', 'wan'].includes(mode)) fail('访问模式只能是 lan 或 wan');
    config.accessMode = mode;
  }

  const token = clean(process.env.wizard_api_token);
  if (token) {
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(token)) {
      fail('访问令牌需为 8-64 位字母、数字、下划线或短横线');
    }
    config.apiToken = token;
  } else if (!config.apiToken) {
    config.apiToken = crypto.randomBytes(12).toString('hex');
  }
}

function setEbookMode() {
  const mode = clean(process.env.wizard_ebook_mode).toLowerCase();
  if (!mode) return;
  if (!['proxy', 'local', 'off'].includes(mode)) {
    fail('电子书解析模式只能是 proxy、local 或 off');
  }
  config.ebookMode = mode;
  config.ebookEnabled = mode !== 'off';
}

function isBlockedSystemDir(resolved) {
  const blocked = new Set([
    '/',
    '/bin',
    '/boot',
    '/dev',
    '/etc',
    '/lib',
    '/lib32',
    '/lib64',
    '/proc',
    '/root',
    '/sbin',
    '/sys',
    '/usr',
    '/var',
  ]);
  if (blocked.has(resolved)) return true;
  for (const base of blocked) {
    if (base !== '/' && resolved.startsWith(`${base}/`)) return true;
  }

  const appDest = clean(process.env.TRIM_APPDEST);
  if (appDest) {
    const appRoot = path.resolve(appDest);
    if (resolved === appRoot || resolved.startsWith(`${appRoot}/`)) return true;
  }

  const appName = clean(process.env.TRIM_APPNAME) || 'legado-web';
  const lifecycleRoot = `/var/apps/${appName}`;
  if (resolved === lifecycleRoot || resolved.startsWith(`${lifecycleRoot}/`)) return true;

  return false;
}

function appUserCanWrite(dir, uid) {
  if (process.getuid && process.getuid() !== 0) {
    try {
      fs.accessSync(dir, fs.constants.W_OK);
      return true;
    } catch {
      return false;
    }
  }

  const user = clean(process.env.WIZARD_APP_USER) || 'legado';
  const result = spawnSync(
    'su',
    ['-s', '/bin/sh', user, '-c', 'test -w "$1"', 'sh', dir],
    { encoding: 'utf8' }
  );
  // 某些精简系统可能没有 su；此时已 chown，不因为探测工具缺失而阻断安装。
  if (result.error && result.error.code === 'ENOENT') return true;
  return result.status === 0;
}

function setDownloadDir() {
  let wanted = clean(process.env.wizard_download_dir);
  // 某些 fnOS 版本会传选项 label 而不是 value；默认项的 label 不是路径
  if (/默认|应用数据目录/.test(wanted)) wanted = '';
  const uid = Number(clean(process.env.WIZARD_APP_UID));
  const gid = Number(clean(process.env.WIZARD_APP_GID));
  const canChown = process.getuid && process.getuid() === 0 && Number.isFinite(uid) && Number.isFinite(gid);

  if (!wanted) {
    const defaultDir = path.join(dataDir, 'downloads');
    fs.mkdirSync(path.join(defaultDir, 'cache'), { recursive: true });
    if (canChown) {
      fs.chownSync(defaultDir, uid, gid);
      fs.chownSync(path.join(defaultDir, 'cache'), uid, gid);
    }
    if (!config.downloadDir) config.downloadDir = defaultDir;
    return;
  }

  if (!wanted.startsWith('/') || /[\x00-\x1f]/.test(wanted)) {
    fail('下载目录必须是合法的 Linux 绝对路径');
  }

  const resolved = path.resolve(wanted);
  if (isBlockedSystemDir(resolved)) {
    fail('下载目录不能是系统目录或应用安装目录');
  }

  const cacheDir = path.join(resolved, 'cache');
  fs.mkdirSync(cacheDir, { recursive: true });

  if (canChown) {
    fs.chownSync(resolved, uid, gid);
    fs.chownSync(cacheDir, uid, gid);
  }

  if (!appUserCanWrite(resolved, uid)) {
    // 共享目录可能尚未授予 legado 用户访问权限；不阻断安装，回退默认目录，授权后可在网页首次引导重新选择。
    console.warn(`[install-wizard] 目录对 legado 用户不可写，回退默认目录：${resolved}`);
    // 保留用户此前配置的自定义目录；不要回退成 appdata 默认目录覆盖它
    if (config.downloadDir && config.downloadDir !== resolved) return;
    const defaultDir = path.join(dataDir, 'downloads');
    fs.mkdirSync(path.join(defaultDir, 'cache'), { recursive: true });
    if (canChown) {
      fs.chownSync(defaultDir, uid, gid);
      fs.chownSync(path.join(defaultDir, 'cache'), uid, gid);
    }
    config.downloadDir = defaultDir;
    return;
  }

  config.downloadDir = resolved;
}

setAccessSecurity();
setEbookMode();
setDownloadDir();

const temporaryFile = `${configFile}.tmp`;
fs.writeFileSync(temporaryFile, JSON.stringify(config, null, 2), {
  encoding: 'utf8',
  mode: 0o600,
});
fs.renameSync(temporaryFile, configFile);

try {
  fs.chmodSync(configFile, 0o600);
} catch {
  /* chmod 失败不影响配置内容 */
}

const uid = Number(clean(process.env.WIZARD_APP_UID));
const gid = Number(clean(process.env.WIZARD_APP_GID));
if (process.getuid && process.getuid() === 0 && Number.isFinite(uid) && Number.isFinite(gid)) {
  try {
    fs.chownSync(configFile, uid, gid);
    fs.chownSync(dataDir, uid, gid);
  } catch (error) {
    log(`配置属主设置被跳过：${error.message}`);
  }
}

log('首次安装配置已写入');
