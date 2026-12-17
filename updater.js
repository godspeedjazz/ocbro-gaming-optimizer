'use strict';
/**
 * 自动更新模块（portable 单文件 exe 专用）
 *
 * 为什么不用 electron-updater：electron-builder 的 portable 目标每次运行会把
 * app 解压到 %TEMP% 再启动，electron-updater 认不出「用户在用的那个 exe 在哪」，
 * 所以官方不支持 portable 自更新。这里自己实现：
 *   检查 latest.json → 下载新 exe → 校验 SHA256 → 等本进程退出后替换原 exe → 重启
 */

const { app, ipcMain, BrowserWindow, shell } = require('electron');
const https = require('https');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { spawn } = require('child_process');

// 清单地址：站点优先，Gitee 兜底（任一个挂了另一个还能报版本）
// OCBRO_MANIFEST 仅用于开发期把清单指到本地，正式运行时不会生效
const MANIFEST_URLS = [
  ...(!app.isPackaged && process.env.OCBRO_MANIFEST ? [process.env.OCBRO_MANIFEST] : []),
  'https://abu520.fun/data/latest.json',
  'https://gitee.com/ocbro1/ocbro-gaming-optimizer/raw/master/latest.json'
];

const UA = 'OCBro-Updater';

let log = () => {};
function setLogger(fn) { if (typeof fn === 'function') log = fn; }

function send(channel, payload) {
  BrowserWindow.getAllWindows().forEach((w) => {
    try { w.webContents.send(channel, payload); } catch {}
  });
}

// ---------- HTTP ----------

function rawGet(url, timeout, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 6) return reject(new Error('重定向次数过多'));
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error('更新仅允许 HTTPS');
    const req = https.get(parsed, {
      timeout,
      headers: { 'User-Agent': UA, Accept: '*/*', 'Cache-Control': 'no-cache' }
    }, (res) => {
      const code = res.statusCode || 0;
      if ([301, 302, 303, 307, 308].includes(code) && res.headers.location) {
        res.resume();
        let next;
        try { next = new URL(res.headers.location, url).toString(); } catch { return reject(new Error('跳转地址无效')); }
        return resolve(rawGet(next, timeout, redirects + 1));
      }
      resolve(res);
    });
    req.on('timeout', () => req.destroy(new Error('连接超时')));
    req.on('error', reject);
  });
}

async function getText(url, timeout = 8000) {
  const res = await rawGet(url, timeout);
  const code = res.statusCode || 0;
  if (code !== 200) { res.resume(); throw new Error('HTTP ' + code); }
  return await new Promise((resolve, reject) => {
    let buf = '';
    res.setEncoding('utf8');
    res.on('data', (d) => {
      buf += d;
      if (buf.length > 512 * 1024) { res.destroy(); reject(new Error('清单文件过大')); }
    });
    res.on('end', () => resolve(buf.replace(/^\uFEFF/, '').trim()));
    res.on('error', reject);
  });
}

// ---------- 版本 ----------

function verParts(v) {
  return String(v || '0').split(/[.\-+]/).map((n) => parseInt(n, 10) || 0);
}

function cmpVer(a, b) {
  const A = verParts(a), B = verParts(b);
  for (let i = 0; i < 3; i++) {
    const x = A[i] || 0, y = B[i] || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

// ---------- 检查 ----------

async function fetchManifest() {
  const errors = [];
  let newest = null;
  for (const url of MANIFEST_URLS) {
    try {
      const text = await getText(url);
      const data = JSON.parse(text);
      if (typeof data?.version !== 'string' || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(data.version)) throw new Error('版本号无效');
      if (!Number.isSafeInteger(data.size) || data.size <= 0 || data.size > 512 * 1024 * 1024 ||
          typeof data.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(data.sha256)) throw new Error('更新大小或 SHA256 无效');
      const urls = data.urls || [data.url];
      if (!Array.isArray(urls) || !urls.length || urls.length > 8 || urls.some(value => {
        const u = new URL(value);
        return !['https://gitee.com','https://abu520.fun'].includes(u.origin) || u.username || u.password;
      })) throw new Error('更新下载来源无效');
      log('manifest ok from ' + url + ' -> v' + data.version);
      if (!newest || cmpVer(data.version,newest.manifest.version)>0) newest={ok:true,manifest:data,source:url};
      if (!app.isPackaged && url===process.env.OCBRO_MANIFEST) return newest;
    } catch (e) {
      errors.push(url.replace(/^https?:\/\//, '').split('/')[0] + ': ' + e.message);
      log('manifest fail ' + url + ' : ' + e.message);
    }
  }
  return newest || { ok: false, message: errors.join('；') };
}

let offered = null;
let verified = null;
async function checkUpdate() {
  const current = app.getVersion();
  const r = await fetchManifest();
  if (!r.ok) return { ok: false, current, hasUpdate: false, message: r.message };

  const m = r.manifest;
  const hasUpdate = cmpVer(m.version, current) > 0;
  const result = {
    ok: true,
    current,
    hasUpdate,
    latest: {
      version: String(m.version),
      date: m.date || '',
      notes: Array.isArray(m.notes) ? m.notes : (m.notes ? [String(m.notes)] : []),
      size: Number(m.size) || 0,
      sha256: String(m.sha256 || '').toUpperCase(),
      urls: Array.isArray(m.urls) ? m.urls.filter(Boolean) : (m.url ? [m.url] : []),
      page: m.page || ''
    }
  };
  offered = hasUpdate ? structuredClone(result.latest) : null;
  return result;
}

// ---------- 下载 ----------

function updatesDir() {
  const dir = path.join(app.getPath('userData'), 'updates');
  try { fs.mkdirSync(dir, { recursive: true }); } catch {}
  return dir;
}

async function downloadOne(url, dest, expected, onProgress) {
  const res = await rawGet(url, 20000);
  if (res.statusCode !== 200 || (res.headers['content-length'] && Number(res.headers['content-length']) !== expected)) {
    res.destroy();
    throw new Error('下载响应错误或文件长度不符');
  }
  const part = dest + '.' + crypto.randomUUID() + '.part';
  let got = 0, emitted = 0;
  const meter = new Transform({
    transform(chunk, encoding, done) {
      got += chunk.length;
      if (got > expected) return done(new Error('超过声明大小'));
      if (Date.now() - emitted > 300) { emitted = Date.now(); onProgress(got, expected); }
      done(null, chunk);
    }
  });
  try {
    await pipeline(res, meter, fs.createWriteStream(part, {flags:'wx'}));
    if (got !== expected) throw new Error('下载不完整');
    fs.renameSync(part, dest);
  } finally { try { fs.unlinkSync(part); } catch {} }
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const rs = fs.createReadStream(file);
    rs.on('data', (d) => h.update(d));
    rs.on('end', () => resolve(h.digest('hex').toUpperCase()));
    rs.on('error', reject);
  });
}

async function downloadUpdate(latest) {
  if (!latest || !latest.version) return { ok: false, message: '缺少版本信息' };
  if (!latest.urls || !latest.urls.length) return { ok: false, message: '清单里没有下载地址' };

  const dir = updatesDir();
  const dest = path.join(dir, `OCBro-Gaming-Optimizer-v${latest.version}.exe`);

  // 已经下过且校验通过，直接复用
  if (fs.existsSync(dest)) {
    try {
      const size = fs.statSync(dest).size;
      const wantSize = latest.size || 0;
      const sizeOk = !wantSize || size === wantSize;
      if (sizeOk && ((await sha256File(dest)) === latest.sha256)) {
        log('reuse cached ' + dest);
        send('update-progress', { phase: 'done', percent: 100, received: size, total: size });
        return { ok: true, file: dest, cached: true };
      }
      fs.unlinkSync(dest);
    } catch {}
  }

  const errors = [];
  for (let i = 0; i < latest.urls.length; i++) {
    const url = latest.urls[i];
    const host = url.replace(/^https?:\/\//, '').split('/')[0];
    try {
      log('download try ' + host);
      send('update-progress', { phase: 'download', percent: 0, received: 0, total: latest.size || 0, host, index: i });
      await downloadOne(url, dest, latest.size, (received, total) => {
        const size = total || latest.size || 0;
        const percent = size ? Math.min(99, Math.round((received / size) * 100)) : 0;
        send('update-progress', { phase: 'download', percent, received, total: size, host, index: i });
      });

      // 大小校验
      const gotSize = fs.statSync(dest).size;
      if (latest.size && gotSize !== latest.size) throw new Error(`大小不符（${gotSize} ≠ ${latest.size}）`);

      // 哈希校验
      send('update-progress', { phase: 'verify', percent: 100, host });
      {
        const got = await sha256File(dest);
        if (got !== latest.sha256) throw new Error('SHA256 校验失败');
      }

      log('download ok from ' + host + ' size=' + gotSize);
      return { ok: true, file: dest, cached: false };
    } catch (e) {
      errors.push(host + ': ' + e.message);
      log('download fail ' + host + ' : ' + e.message);
      try { if (fs.existsSync(dest)) fs.unlinkSync(dest); } catch {}
    }
  }

  send('update-progress', { phase: 'error', percent: 0 });
  return { ok: false, message: '两个下载源都失败了（' + errors.join('；') + '）' };
}

// ---------- 应用更新（替换 exe 并重启） ----------

function appliedLog() {
  return path.join(updatesDir(), 'update.log');
}

function psQuote(s) {
  return "'" + String(s).replace(/'/g, "''") + "'";
}

function applyUpdate(newFile, expectedHash) {
  return new Promise((resolve) => {
    // portable 模式下，用户双击的那个 exe 路径由 electron-builder 注入
    const target = process.env.PORTABLE_EXECUTABLE_FILE || '';
    if (!target || !fs.existsSync(target)) {
      resolve({
        ok: false,
        manual: true,
        message: '这是解压运行模式，无法自动替换。已为你打开新版所在文件夹，关闭软件后手动替换即可。',
        folder: path.dirname(newFile)
      });
      return;
    }
    if (!fs.existsSync(newFile)) return resolve({ ok: false, message: '更新包不存在，请重新下载' });
    if (path.resolve(newFile) === path.resolve(target)) return resolve({ ok: false, message: '新旧路径相同，已是最新版' });

    const logFile = appliedLog();
    const bak = target + '.bak';
    const pid = process.pid;

    const inner = `
$ErrorActionPreference = 'SilentlyContinue'
$log = ${psQuote(logFile)}
function W($m) { try { Add-Content -LiteralPath $log -Value ((Get-Date).ToString('s') + ' ' + $m) -Encoding UTF8 } catch {} }
W 'apply start'
$target = ${psQuote(target)}
$new = ${psQuote(newFile)}
$bak = ${psQuote(bak)}
try { Get-Process -Id ${pid} -ErrorAction SilentlyContinue | Wait-Process -Timeout 120 -ErrorAction SilentlyContinue } catch {}
Start-Sleep -Milliseconds 900
$expected = '${expectedHash}'
try {
  if ((Get-FileHash -LiteralPath $new -Algorithm SHA256 -ErrorAction Stop).Hash -ne $expected) { throw 'hash' }
  Copy-Item -LiteralPath $target -Destination $bak -Force -ErrorAction Stop
  $original = (Get-FileHash -LiteralPath $target -Algorithm SHA256 -ErrorAction Stop).Hash
  if ((Get-FileHash -LiteralPath $bak -Algorithm SHA256 -ErrorAction Stop).Hash -ne $original) { throw 'backup' }
} catch { W 'verification or backup failed'; exit 1 }
$ok = $false
for ($i = 0; $i -lt 40; $i++) {
  try {
    Copy-Item -LiteralPath $new -Destination $target -Force -ErrorAction Stop
    if ((Get-FileHash -LiteralPath $target -Algorithm SHA256 -ErrorAction Stop).Hash -eq $expected) { $ok = $true; break }
  } catch {}
  Start-Sleep -Milliseconds 700
}
W ('copy ok=' + $ok)
# 清掉调试用环境变量，避免重启后又走一遍自动更新
Remove-Item Env:OCBRO_AUTOUPDATE -ErrorAction SilentlyContinue
Remove-Item Env:OCBRO_MANIFEST -ErrorAction SilentlyContinue
if ($ok) {
  Start-Process -FilePath $target
  W 'restarted'
  Remove-Item -LiteralPath $new -Force
} else {
  Copy-Item -LiteralPath $bak -Destination $target -Force
  if ((Get-FileHash -LiteralPath $target -Algorithm SHA256 -ErrorAction Stop).Hash -ne $original) { exit 1 }
  W 'rollback'
  Start-Process -FilePath $target
}
`;
    const innerB64 = Buffer.from(inner, 'utf16le').toString('base64');

    // 外层只做一件事：用 WMI 起一个真正独立的更新进程。
    // 普通 spawn 出来的子进程会跟主进程同生共死，主进程一退更新就跟着没了。
    const outer = `
$b64 = '${innerB64}'
$cmd = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -EncodedCommand ' + $b64
$r = $null
try { $r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd } } catch { exit 2 }
if ($r -and $r.ReturnValue -eq 0) { exit 0 } else { exit 1 }
`;
    const outerB64 = Buffer.from(outer, 'utf16le').toString('base64');

    log('apply -> ' + target);
    let child;
    try {
      child = spawn('powershell.exe', [
        '-NoProfile', '-ExecutionPolicy', 'Bypass',
        '-WindowStyle', 'Hidden', '-EncodedCommand', outerB64
      ], { windowsHide: true, stdio: 'ignore' });
    } catch (e) {
      return resolve({ ok: false, message: '无法启动更新进程：' + e.message });
    }

    let settled = false;
    child.on('error', (e) => {
      if (settled) return;
      settled = true;
      resolve({ ok: false, message: '无法启动更新进程：' + e.message });
    });
    child.on('exit', (code) => {
      if (code === 0) {
        if (!settled) { settled = true; resolve({ ok: true, message: '正在重启并完成更新…' }); }
        setTimeout(() => app.quit(), 400);
      } else if (!settled) {
        settled = true;
        resolve({ ok: false, message: '后台更新进程启动失败（代码 ' + code + '），请到发布页手动下载' });
      }
    });
    setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve({ ok: false, message: '启动更新超时，请到发布页手动下载' });
    }, 20000);
  });
}

// ---------- 注册 ----------

function register(dbgFn, handle) {
  setLogger(dbgFn);

  handle('update-check', async () => {
    try { return await checkUpdate(); } catch (e) { return { ok: false, hasUpdate: false, message: e.message }; }
  });

  handle('update-download', async (_e, latest) => {
    verified = null;
    const offer = offered;
    if (!offer || offer.version !== latest?.version) return {ok:false, message:'请重新检查更新'};
    try {
      const r = await downloadUpdate(offer);
      if (r.ok) verified = {file:r.file, sha256:offer.sha256};
      return r;
    } catch (e) { return { ok: false, message: e.message }; }
  });

  handle('update-apply', async (_e, { file }) => {
    try {
      // applyUpdate 返回的是 Promise，必须 await：否则 r.manual / r.folder 读到的是 undefined，
      // 绿色版（无 PORTABLE_EXECUTABLE_FILE）用户会看到「已为你打开新版所在文件夹」但文件夹根本没开。
      const packageInfo = verified;
      verified = null;
      if (!packageInfo || file !== packageInfo.file || (await sha256File(file)) !== packageInfo.sha256) {
        return {ok:false, message:'更新包未通过校验，请重新下载'};
      }
      const r = await applyUpdate(file, packageInfo.sha256);
      if (r && r.manual && r.folder) {
        try { await shell.openPath(r.folder); } catch {}
      }
      return r;
    } catch (e) { return { ok: false, message: e.message }; }
  });

  handle('update-open-page', async (_e, { page }) => {
    const url = 'https://gitee.com/ocbro1/ocbro-gaming-optimizer/releases';
    await shell.openExternal(url);
    return { ok: true };
  });
}

// 开发期全链路自测：OCBRO_AUTOUPDATE=1 时无人值守跑一遍 检查→下载→校验→替换→重启
async function autoTestRun() {
  try {
    const r = await checkUpdate();
    log('AUTOTEST check ok=' + r.ok + ' cur=' + r.current + ' has=' + r.hasUpdate +
        ' latest=' + (r.latest && r.latest.version) + ' msg=' + (r.message || ''));
    if (!r.ok || !r.hasUpdate) { setTimeout(() => app.quit(), 800); return; }

    const d = await downloadUpdate(r.latest);
    log('AUTOTEST download ok=' + d.ok + ' file=' + (d.file || '') + ' msg=' + (d.message || ''));
    if (!d.ok) { setTimeout(() => app.quit(), 800); return; }

    await new Promise((res) => setTimeout(res, 600));
    const a = await applyUpdate(d.file, r.latest.sha256);
    log('AUTOTEST apply ok=' + a.ok + ' msg=' + (a.message || ''));
  } catch (e) {
    log('AUTOTEST error ' + (e && e.message));
    setTimeout(() => app.quit(), 800);
  }
}

module.exports = { register, checkUpdate, cmpVer, autoTestRun };
