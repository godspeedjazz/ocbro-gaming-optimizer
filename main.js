const { app, BrowserWindow, ipcMain, shell, dialog, clipboard, nativeImage } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { spawn } = require('child_process');
const updater = require('./updater');

let win = null;
let activeJob = '';
const jobs = new Set(['profile','pubg-settings','cpu-install','cpu-uninstall','auto-optimize','restore-all','system-restore','system-opt','power-plan','nvidia','restart-admin','update-apply','update-download']);
function handle(channel, handler) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!win || win.isDestroyed() || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) throw new Error('窗口来源无效');
    if (!jobs.has(channel)) return handler(event, ...args);
    if (activeJob) return {ok:false, steps:[], message:'另一项操作正在进行，请稍后重试'};
    activeJob = channel;
    try { return await handler(event, ...args); }
    catch (e) { return {ok:false, steps:[], message:e.message}; }
    finally { activeJob = ''; }
  });
}

// 启动日志（打包后无控制台，只能写文件排查）
// 双写：临时目录（无需权限）+ ProgramData（用户能在软件文件夹里找到）
const dbgFile = path.join(os.tmpdir(), 'ocbro_debug.log');
const dbgFile2 = path.join('C:\\ProgramData\\OCBro', 'startup.log');
function dbg(m) {
  const line = `[${new Date().toISOString()}] ${m}\n`;
  [dbgFile, dbgFile2].forEach((f) => {
    try {
      const dir = path.dirname(f);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      if (fs.existsSync(f) && fs.statSync(f).size > 200 * 1024) fs.writeFileSync(f, '');
      fs.appendFileSync(f, line);
    } catch {}
  });
}
process.on('uncaughtException', (e) => {
  dbg('UNCAUGHT: ' + (e && e.stack ? e.stack : e));
  // 启动阶段炸掉时，至少让用户看到原因，而不是「双击没反应」
  try {
    if (app.isReady()) {
      dialog.showErrorBox('超频兄弟 · 启动出错',
        String(e && e.message ? e.message : e) +
        '\n\n日志：C:\\ProgramData\\OCBro\\startup.log\n把这个文件发给作者即可定位。');
    }
  } catch {}
});
process.on('unhandledRejection', (e) => dbg('REJECT: ' + (e && e.stack ? e.stack : e)));
dbg('--- app start, packaged=' + app.isPackaged + ' resources=' + process.resourcesPath +
    ' admin=' + !!process.env.OCBRO_NONADMIN + ' argv=' + JSON.stringify(process.argv.slice(1)));

// 单实例：第二个实例不再静默退出，而是提示用户（很多人以为「双击没反应」就是这个）
const gotLock = app.requestSingleInstanceLock();
dbg('singleInstanceLock=' + gotLock);
if (!gotLock) {
  dbg('已有实例在运行，本次退出');
  app.whenReady().then(() => {
    dialog.showMessageBoxSync({
      type: 'info',
      title: '超频兄弟吃鸡一键优化 · 已在运行',
      message: '软件已经开着了。',
      detail: '如果没看到窗口，可能是它被最小化了，或者上一次的进程卡住了。\n' +
              '解决办法：打开任务管理器，结束 OCBro_Gaming_Optimizer 进程，再双击一次。',
      buttons: ['知道了'],
      noLink: true
    });
  }).catch(() => {}).finally(() => app.quit());
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
  });
}

function resourcePath(...parts) {
  const base = app.isPackaged ? process.resourcesPath : __dirname;
  return path.join(base, ...parts);
}

const CORE_DIR = () => resourcePath('core');
const NPI_DIR = () => (app.isPackaged ? resourcePath('NeonNV') : path.join(__dirname, 'assets', 'NeonNV'));

// 运行 PowerShell 脚本，脚本把结果写到 -Out 指定的 json
function runPS(scriptName, args = [], timeoutMs = 180000) {
  return new Promise((resolve) => {
    const script = path.join(CORE_DIR(), scriptName);
    const outFile = path.join(os.tmpdir(), `ocbro_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.json`);

    if (!fs.existsSync(script)) {
      resolve({ ok: false, message: `缺少脚本：${scriptName}`, steps: [] });
      return;
    }

    const psArgs = [
      '-NoProfile',
      '-ExecutionPolicy', 'Bypass',
      '-File', script,
      ...args,
      '-Out', outFile
    ];

    let child;
    try {
      child = spawn('powershell.exe', psArgs, { windowsHide: true });
    } catch (e) {
      resolve({ ok: false, message: '无法启动 PowerShell：' + e.message, steps: [] });
      return;
    }

    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      // Windows 上 child.kill() 只终止 powershell.exe，它派生的 powercfg / netsh 等仍在跑。
      // 必须先 taskkill /T /F 收整棵进程树：主进程也在树里，若先 kill，PID 消失后子树会变孤儿。
      // taskkill 不可用或失败时再回退到 child.kill()，保证至少主进程能被收掉。
      if (process.platform === 'win32' && child.pid) {
        try {
          const tk = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'],
            { windowsHide: true, stdio: 'ignore' });
          tk.on('error', () => { try { child.kill(); } catch {} });
          tk.on('close', (code) => { if (code !== 0) { try { child.kill(); } catch {} } });
        } catch { try { child.kill(); } catch {} }
      } else {
        try { child.kill(); } catch {}
      }
    }, timeoutMs);

    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });

    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (timedOut) {
        try { if (fs.existsSync(outFile)) fs.unlinkSync(outFile); } catch {}
        resolve({ ok: false, message: `PowerShell 执行超时（${Math.round(timeoutMs / 1000)} 秒），已终止进程及其子进程；请检查系统状态后重试`, steps: [] });
        return;
      }
      let data = null;
      try {
        if (fs.existsSync(outFile)) {
          const raw = fs.readFileSync(outFile, 'utf8').replace(/^\uFEFF/, '');
          data = JSON.parse(raw);
          try { fs.unlinkSync(outFile); } catch {}
        }
      } catch (e) {
        data = { ok: false, message: '结果解析失败：' + e.message, steps: [] };
      }
      if (!data) {
        data = {
          ok: false,
          message: (stderr || stdout || `脚本没有返回结果（退出码 ${code}${signal ? `，信号 ${signal}` : ''}）`).trim().split('\n').slice(-3).join(' '),
          steps: []
        };
      }
      resolve(data);
    });

    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ ok: false, message: '执行失败：' + e.message, steps: [] });
    });
  });
}

// 启动后静默检查更新（截图自检模式下跳过，避免干扰截图）
function scheduleUpdateCheck() {
  setTimeout(async () => {
    if (!win || win.isDestroyed()) return;
    try {
      const r = await updater.checkUpdate();
      dbg('update-check ok=' + r.ok + ' cur=' + r.current + ' has=' + r.hasUpdate +
          ' latest=' + (r.latest && r.latest.version) + ' msg=' + (r.message || ''));
      if (r.ok && r.hasUpdate && !win.isDestroyed()) {
        win.webContents.send('update-available', r.latest);
      }
    } catch (e) {
      dbg('update-check fail: ' + e.message);
    }
  }, 4500);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1000,
    height: 760,
    minWidth: 850,
    minHeight: 620,
    frame: false,
    backgroundColor: '#0b0e14',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  win.on('close', event => {
    if (activeJob && !['restart-admin','update-apply'].includes(activeJob)) {
      event.preventDefault();
      dialog.showMessageBox(win, {type:'info', message:'正在处理任务，请等待完成后关闭。'});
    }
  });
  const pageFile = path.join(__dirname, 'renderer', 'index.html');
  const themeArg = process.env.OCBRO_THEME || '';
  if (themeArg) win.loadFile(pageFile, { query: { theme: themeArg } });
  else win.loadFile(pageFile);
  win.webContents.on('did-fail-load', (_e, code, desc) => dbg('did-fail-load ' + code + ' ' + desc));
  win.webContents.on('render-process-gone', (_e, d) => {
    dbg('render-gone ' + JSON.stringify(d));
    // 界面进程崩了不能让用户对着空气——直接把窗口显示出来并写明原因
    try {
      if (!win.isDestroyed()) {
        win.show();
        win.webContents.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(
          '<body style="background:#0b0e14;color:#e6eaf2;font:15px system-ui;padding:40px">' +
          '<h2>界面加载失败</h2><p>日志：C:\\ProgramData\\OCBro\\startup.log</p>' +
          '<p>可以把日志发给作者，或先结束进程再重开一次。</p></body>'));
      }
    } catch {}
  });

  // 兜底显示：部分显卡/驱动组合下 ready-to-show 不触发，窗口会一直藏着，
  // 用户看到的就是「双击没反应，但任务管理器里有进程」
  let shown = false;
  const forceShow = (why) => {
    if (shown || !win || win.isDestroyed()) return;
    shown = true;
    dbg('force-show(' + why + ')');
    try { win.show(); win.focus(); } catch {}
  };

  win.once('ready-to-show', () => {
    dbg('ready-to-show');
    shown = true;
    win.show();
    const isShot = process.argv.includes('--shot') || process.env.OCBRO_SHOT === '1';
    if (!isShot) scheduleUpdateCheck();
  });
  win.webContents.once('did-finish-load', () => setTimeout(() => forceShow('did-finish-load'), 400));
  setTimeout(() => forceShow('watchdog-8s'), 8000);
  win.on('closed', () => { win = null; });

  // 自检：--shot 或 OCBRO_SHOT=1 时截图后退出，用于开发/打包校验界面
  const shotMode = process.argv.includes('--shot') || process.env.OCBRO_SHOT === '1';
  if (shotMode) {
    win.webContents.once('did-finish-load', async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const save = async (name) => {
        const img = await win.capturePage();
        fs.writeFileSync(path.join(os.tmpdir(), name), img.toPNG());
      };
      await wait(7000);
      try {
        // 自检：OCBRO_TEST_POWER=1 时真实调用一次第 4 步（走 preload → ipc → 脚本 全链路）
        if (!app.isPackaged && process.env.OCBRO_TEST_POWER === '1') {
          const r = await win.webContents.executeJavaScript(
            'window.api.powerPlan().then(function(r){ return JSON.stringify(r); })'
          );
          console.log('POWER_RUN=' + r);
          setTimeout(() => app.quit(), 300);
          return;
        }
        // 更新弹层外观自检：OCBRO_UPD=1，注入一份示例数据
        if (!app.isPackaged && process.env.OCBRO_UPD === '1') {
          await win.webContents.executeJavaScript(`
            document.getElementById('updCur').textContent = 'v1.3.6';
            var n = document.getElementById('updNew');
            n.textContent = 'v1.3.7'; n.classList.remove('empty');
            var m = document.getElementById('updMsg');
            m.textContent = '新版本 v1.3.7　67.4 MB · 点右边按钮一键升级';
            m.className = 'upd-msg ok';
            var ul = document.getElementById('updNotes');
            ul.innerHTML = '<li>新增：软件自动检查更新，发现新版点一下就能升级，不用再找下载链接</li>'
              + '<li>新增：下载源分流，Gitee 走不通时自动切换备用线路</li>'
              + '<li>改进：一键优化的执行日志按实际顺序输出</li>';
            ul.style.display = '';
            document.getElementById('btnUpdGo').disabled = false;
            document.getElementById('updModal').classList.add('on');
            1
          `);
          await wait(700);
          await save('ocbro_upd.png');
          console.log('SHOT_SAVED');
          setTimeout(() => app.quit(), 200);
          return;
        }
        if (!app.isPackaged && process.env.OCBRO_SHOT_POWER === '1') {
          // 只截「③ 系统优化 + ④ 电源计划」：开发自检第 4 步的界面
          await win.webContents.executeJavaScript(`
            document.getElementById('advToggle').click();
            setTimeout(function () {
              var b = document.getElementById('btnPowerPlan');
              if (b) b.scrollIntoView({ block: 'center' });
            }, 250);
            1
          `);
          await wait(1200);
          await save('ocbro_power.png');
          const apiType = await win.webContents.executeJavaScript('typeof window.api.powerPlan');
          const rows = await win.webContents.executeJavaScript(
            "Array.from(document.querySelectorAll('#powerPlanInfo .pp-row')).map(function(r){return r.innerText.replace(/\\s+/g,' ');})"
          );
          console.log('SHOT_SAVED api.powerPlan=' + apiType + ' rows=' + JSON.stringify(rows));
          setTimeout(() => app.quit(), 200);
          return;
        }
        if (!app.isPackaged && process.env.OCBRO_SHOT_GEAR === '1') {
          // 只截「外设 · 启动项」栏目：开发自检新区块排版
          await win.webContents.executeJavaScript(`
            document.getElementById('sec-gear').scrollIntoView({ block: 'start' }); 1
          `);
          await wait(900);
          await save('ocbro_gear.png');
          // 再滚到区块底部，确认四步与说明没被日志栏挡住
          await win.webContents.executeJavaScript(`
            var s = document.getElementById('sec-gear');
            s.scrollIntoView({ block: 'end' }); 1
          `);
          await wait(700);
          await save('ocbro_gear_bottom.png');
          const info = await win.webContents.executeJavaScript(`
            (function(){
              var s = document.getElementById('sec-gear');
              var code = document.getElementById('launchRes');
              var btn = document.getElementById('btnCopyRes');
              return JSON.stringify({
                code: code ? code.textContent : null,
                hasBtn: !!btn,
                poll: Array.from(s.querySelectorAll('.poll-hz')).map(function(e){return e.textContent;}),
                steps: s.querySelectorAll('.launch-steps li').length,
                h: Math.round(s.getBoundingClientRect().height)
              });
            })()
          `);
          console.log('SHOT_SAVED gear=' + info);
          setTimeout(() => app.quit(), 200);
          return;
        }        if (!app.isPackaged && process.env.OCBRO_SHOT_SYS === '1') {
          // 只截「③ 系统优化」：确认新增开关与默认勾选状态（先关掉公告弹窗，免得挡住）
          await win.webContents.executeJavaScript(`
            var nm = document.getElementById('noticeModal');
            if (nm) nm.classList.remove('on');
            document.getElementById('advToggle').click();
            setTimeout(function () {
              var b = document.getElementById('sysChecks');
              if (b) b.scrollIntoView({ block: 'center' });
            }, 250);
            1
          `);
          await wait(1300);
          await save('ocbro_sys.png');
          const info = await win.webContents.executeJavaScript(`
            JSON.stringify(Array.from(document.querySelectorAll('#sysChecks input')).map(function (i) {
              return (i.checked ? '[x] ' : '[ ] ') + i.value;
            }))
          `);
          console.log('SHOT_SAVED sys=' + info);
          setTimeout(() => app.quit(), 200);
          return;
        }
        if (themeArg) {
          // 只看配色：首屏 + 折叠展开 + 画质栏 + 联系栏
          await save(`ocbro_theme_${themeArg}.png`);
          await win.webContents.executeJavaScript(
            `document.getElementById('advToggle').click(); 1`
          );
          await wait(600);
          await save(`ocbro_theme_${themeArg}_adv.png`);
          await win.webContents.executeJavaScript(
            `document.getElementById('advToggle').click(); document.getElementById('sec-dlss').scrollIntoView({ block: 'start' }); 1`
          );
          await wait(600);
          await save(`ocbro_theme_${themeArg}_dlss.png`);
          await win.webContents.executeJavaScript(
            `document.getElementById('sec-oc').scrollIntoView({ block: 'start' }); 1`
          );
          await wait(600);
          await save(`ocbro_theme_${themeArg}_oc.png`);
          await win.webContents.executeJavaScript(`document.getElementById('btnDonate').click(); 1`);
          await wait(500);
          await save(`ocbro_theme_${themeArg}_donate.png`);
          console.log('SHOT_SAVED');
          setTimeout(() => app.quit(), 200);
          return;
        }
        await save('ocbro_shot.png');
        await win.webContents.executeJavaScript(
          `document.getElementById('sec-dlss').scrollIntoView({ block: 'start' }); 1`
        );
        await wait(700);
        await save('ocbro_shot2.png');
        await win.webContents.executeJavaScript(
          `document.querySelector('.gpu-tab[data-gen="50"]').click(); document.getElementById('sec-dlss').scrollIntoView({ block: 'start' }); 1`
        );
        await wait(700);
        await save('ocbro_shot3.png');
        // 单独截「画质 / DLSS」这张卡，给网站当配图
        await win.webContents.executeJavaScript(
          `document.querySelector('.gpu-tab[data-gen="30"]').click();
           document.querySelectorAll('.col-main > .card').forEach((c) => { c.style.display = (c.id === 'sec-dlss') ? '' : 'none'; });
           document.querySelector('main').scrollTop = 0; 1`
        );
        await wait(700);
        await save('ocbro_shot4.png');
        // 超频调试 · 系统优化（扫码联系）栏目
        await win.webContents.executeJavaScript(
          `document.querySelectorAll('.col-main > .card').forEach((c) => { c.style.display = (c.id === 'sec-oc') ? '' : 'none'; });
           document.querySelector('main').scrollTop = 0; 1`
        );
        await wait(600);
        await save('ocbro_shot5.png');
        console.log('SHOT_SAVED');
      } catch (e) {
        console.log('SHOT_FAIL', e.message);
      }
      setTimeout(() => app.quit(), 300);
    });
  }

  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

app.whenReady().then(() => {
  dbg('app ready');
  if (!gotLock) { dbg('skip createWindow (second instance)'); return; }
  updater.register(dbg, handle);
  createWindow();
  if (!app.isPackaged && process.env.OCBRO_AUTOUPDATE === '1') {
    setTimeout(() => updater.autoTestRun(), 2500);
  }
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on('before-quit', () => dbg('before-quit'));

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ---------------- IPC ----------------

const { pubg } = require('./pubg');
const profileKeys = ['mouse','keyboard','gamemode','gamebar','usbpower'];
const fail = message => ({ok:false, message, steps:[]});
function changeProfiles(items, action) {
  return runPS('profile_action.ps1',['-Action',action,'-Items',items.join(',')],45000);
}
function combine(parts) {
  const steps = [], errors = [];
  for (const part of parts) {
    steps.push(...(part.steps || []));
    if (!part.ok) errors.push(part.message || '执行失败');
  }
  return {ok:!errors.length,steps,message:errors.join('；') || '处理完成'};
}
async function changeSystem(items) {
  const personal = items.filter(k=>profileKeys.includes(k));
  const rest = items.filter(k=>!profileKeys.includes(k));
  const parts = [];
  if (personal.length) parts.push(await changeProfiles(personal,'apply'));
  if (rest.length) parts.push(await runPS('system_opt.ps1',['-Items',rest.join(',')],180000));
  return combine(parts);
}
async function restoreSystem() {
  const parts = [await changeProfiles(profileKeys,'restore')];
  const backupDir = 'C:\\ProgramData\\OCBro\\backup';
  if (['system_original.json','power_plan_original.json','cpu_policy_original.json'].some(name=>fs.existsSync(path.join(backupDir,name)))) {
    parts.push(await runPS('system_restore.ps1',[],150000));
  }
  return combine(parts);
}
handle('profile', async (_e,{key,action}) => {
  if (!profileKeys.includes(key) || !['apply','restore'].includes(action)) return fail('项目无效');
  return changeProfiles([key],action);
});
handle('dashboard',async ()=>{
  const data = await runPS('profile_action.ps1',['-Action','status'],30000);
  try { data.pubg = pubg(process.env.LOCALAPPDATA,'status'); }
  catch(e) { data.pubg = {error:e.message}; }
  return data;
});
handle('pubg-settings',async (_e,action)=>{
  if (!['backup','restore','undo'].includes(action)) return fail('操作无效');
  const d=await runPS('detect.ps1',[],30000);
  return {ok:true,steps:[],message:pubg(process.env.LOCALAPPDATA,action,d.gameRunning)};
});

handle('detect', async () => {
  return await runPS('detect.ps1', [], 30000);
});

// 一键智能优化：按硬件识别结果执行 CPU 调度、系统游戏优化和 NVIDIA 配置。
handle('auto-optimize', async () => {
  const report = { ok: false, message: '', steps: [], detected: null };
  const d = await runPS('detect.ps1', [], 30000);
  if (!d || !d.cpuName) return { ...report, message: '硬件识别失败，未执行任何修改' };
  if (d.gameRunning !== false) return fail('请完全退出 PUBG 后再一键优化，未执行修改');
  report.detected = { cpuName: d.cpuName, vendor: d.vendor, ccdType: d.ccdType, isHybrid: d.isHybrid };
  if (!d.isAdmin) return { ...report, message: '需要管理员权限，请重新以管理员身份运行' };
  const addSteps = (label, r) => {
    (r.steps || []).forEach(s => report.steps.push({ text: `${label}：${s.text}`, ok: !!s.ok }));
    if (!r.ok) report.steps.push({ text: `${label}未完成：${r.message || '未知错误'}`, ok: false });
  };

  // 第 1 步 · CPU 核心绑定
  // 只对已知拓扑安全映射的 CPU 应用固定 affinity；未知型号不猜测核心编号。
  if (d.affinitySupported && Number(d.suggestMask) > 0) {
    const cpu = await installDetectedCpu(d,d.intelMode || d.preset);
    addSteps('① CPU 核心绑定', cpu);
  } else {
    report.steps.push({ text: '① CPU 核心绑定：未验证此拓扑，跳过绑核。已安装的守护不会自动撤销', ok: true });
  }

  // 第 2 步 · N 卡控制面板
  if (d.isNvidia) {
    const nv = await runPS('nvidia.ps1', ['-Action','perf','-NpiDir', NPI_DIR()], 120000);
    addSteps('② N 卡控制面板', nv);
  } else {
    report.steps.push({ text: '② N 卡控制面板：未检测到 NVIDIA 显卡，跳过', ok: true });
  }

  // 第 3 步 · 系统优化（不含电源，电源是独立的第 4 步）
  const sysItems = ['mouse','keyboard','gamemode','gamebar'];
  const sys = await changeSystem(sysItems);
  addSteps('③ 系统优化', sys);

  // 第 4 步 · 电源计划：先切方案（Intel 卓越性能 / AMD 双 CCD 平衡），再写三项异类策略
  const vendor = d.vendor === 'Intel' ? 'Intel' : (d.vendor === 'AMD' ? 'AMD' : null);
  if (vendor) {
    const ccd = ['single','dual'].includes(d.ccdType) ? d.ccdType : 'unknown';
    const plan = await runPS('power_plan.ps1', ['-Vendor', vendor, '-CcdType', ccd], 90000);
    addSteps('④ 电源计划', plan);
  } else {
    report.steps.push({ text: '④ 电源计划：CPU 厂商无法确认，跳过（避免写入不适用的调度策略）', ok: false });
  }

  addSteps('④ USB 插电策略', await changeProfiles(['usbpower'],'apply'));
  const failures = report.steps.filter(s => !s.ok);
  report.ok = failures.length === 0;
  report.message = report.ok ? '智能优化流程完成；建议重启后进入游戏测试' : `优化流程部分完成，${failures.length} 项需要检查，请查看日志`;
  return report;
});

// The renderer can only request a named, pre-validated choice, never an arbitrary mask.
function installDetectedCpu(d, mode) {
  if (!d.isAdmin) return fail('需要管理员权限');
  if (d.gameRunning !== false) return fail('请退出 PUBG 后再绑定');
  if (!d.affinitySupported || !Number.isSafeInteger(d.suggestMask) || d.suggestMask<=0) return fail('当前处理器未通过验证');
  const args=[];
  let mask=d.suggestMask, title=d.presetTitle || d.cpuName;
  if (d.vendor==='Intel') {
    const pick=d.intelChoices?.find(c=>c.id===mode);
    if (!d.maskVerified || !pick || d.intelRelease!==app.getVersion()) return fail('Intel 方案不可用或与当前发行版本不一致');
    mask=pick.mask;
    title='Intel · '+pick.label+' · v'+d.intelRelease;
    args.push('-IntelMode',pick.id,'-Release',d.intelRelease);
  } else if (d.vendor!=='AMD' || mode!=='amd_full' || d.preset!=='amd_full') return fail('没有匹配的预设');
  return runPS('cpu_install.ps1',['-Mask',String(mask),'-Title',title,...args],120000);
}
handle('cpu-install',async (_e,{mode})=>{
  const d=await runPS('detect.ps1',[],30000);
  return installDetectedCpu(d,mode);
});

handle('cpu-uninstall', async () => {
  return await runPS('cpu_uninstall.ps1', [], 60000);
});

handle('nvidia', async (_e, { action }) => {
  if (!['perf','gsync','restore','backup'].includes(action)) return {ok:false, message:'无效的显卡操作', steps:[]};
  return await runPS('nvidia.ps1', ['-Action', action, '-NpiDir', NPI_DIR()], 120000);
});

handle('system-opt', async (_e, { items }) => {
  const allowed = ['telemetry','hibernate','faststartup','sysmain',...profileKeys,'fso','nagle'];
  if (!Array.isArray(items) || !items.length || items.length > allowed.length || new Set(items).size !== items.length || items.some(i => !allowed.includes(i))) {
    return { ok: false, steps: [], message: '系统选项无效' };
  }
  return changeSystem(items);
});

// 第 4 步 · 电源计划（单独执行）
handle('power-plan', async () => {
  const d = await runPS('detect.ps1', [], 30000);
  if (!d || !d.cpuName) return { ok: false, message: '硬件识别失败，未修改电源设置', steps: [] };
  if (!d.isAdmin) return { ok: false, message: '需要管理员权限，请重新以管理员身份运行', steps: [] };
  const vendor = d.vendor === 'Intel' ? 'Intel' : (d.vendor === 'AMD' ? 'AMD' : null);
  if (!vendor) return { ok: false, message: 'CPU 厂商无法确认，为避免写错策略已跳过', steps: [] };
  const ccd = ['single', 'dual'].includes(d.ccdType) ? d.ccdType : 'unknown';
  return await runPS('power_plan.ps1', ['-Vendor', vendor, '-CcdType', ccd], 90000);
});

handle('system-restore', async () => {
  return restoreSystem();
});

// 一键恢复：撤销核心守护、Windows 系统设置、电源策略和（如存在）NVIDIA 配置备份。
handle('restore-all', async () => {
  const report = { ok: true, message: '', steps: [] };
  const add = (label, r) => {
    (r.steps || []).forEach(s => report.steps.push({ text: `${label}：${s.text}`, ok: !!s.ok }));
    if (!r.ok) { report.ok = false; report.steps.push({ text: `${label}恢复失败：${r.message || '未知错误'}`, ok: false }); }
  };
  add('CPU 核心调度', await runPS('cpu_uninstall.ps1', [], 90000));
  add('输入、游戏及系统设置', await restoreSystem());
  const nvBackup = path.join('C:\\ProgramData\\OCBro\\backup\\nvdrs', 'nvdrsdb0.bin');
  if (fs.existsSync(nvBackup)) add('NVIDIA 配置', await runPS('nvidia.ps1', ['-Action','restore','-NpiDir', NPI_DIR()], 120000));
  else report.steps.push({ text: '未发现 NVIDIA 配置备份，跳过显卡还原', ok: true });
  report.message = report.ok ? '支持的优化项目已恢复；建议重启电脑' : '部分设置恢复失败，请查看日志并联系技术支持';
  return report;
});

handle('open-folder', async (_e, { target }) => {
  if (target === 'pubgcfg') {
    const base = path.join(process.env.LOCALAPPDATA || '', 'TslGame', 'Saved');
    const cfg = path.join(base, 'Config', 'WindowsNoEditor');
    const dir = fs.existsSync(cfg) ? cfg : base;
    if (fs.existsSync(dir)) {
      const err = await shell.openPath(dir);
      return err ? { ok: false, message: err } : { ok: true };
    }
    return { ok: false, message: '没找到吃鸡配置目录，本机还没进过游戏？' };
  }

  let p = '';
  if (target === 'log') p = 'C:\\ProgramData\\OCBro';
  else if (target === 'pubg') p = 'steam://rungameid/578080';
  if (p.startsWith('steam://')) { await shell.openExternal(p); return { ok: true }; }
  if (fs.existsSync(p)) { shell.openPath(p); return { ok: true }; }
  return { ok: false, message: '目录不存在' };
});

// 二维码：从 asar 里拷到临时目录，供复制到剪贴板 / 外部打开
// name 允许白名单内的文件名，避免渲染层传任意路径
const QR_FILES = { main: 'qrcode.png', anke: 'anke-qr.png' };
function qrTempPath(which) {
  try {
    const file = QR_FILES[which] || QR_FILES.main;
    const src = path.join(__dirname, 'renderer', file);
    const dst = path.join(os.tmpdir(), 'ocbro_qr_' + file);
    const s = fs.statSync(src);
    if (!fs.existsSync(dst) || fs.statSync(dst).size !== s.size) fs.copyFileSync(src, dst);
    return dst;
  } catch (e) {
    dbg('qrTempPath fail: ' + e.message);
    return '';
  }
}

handle('qr-copy', async (_e, which) => {
  const p = qrTempPath(which);
  if (!p) return { ok: false, message: '找不到二维码图片' };
  const img = nativeImage.createFromPath(p);
  if (img.isEmpty()) return { ok: false, message: '二维码读取失败' };
  clipboard.writeImage(img);
  return { ok: true };
});

handle('qr-open', async (_e, which) => {
  const p = qrTempPath(which);
  if (!p) return { ok: false, message: '找不到二维码图片' };
  const err = await shell.openPath(p);
  return err ? { ok: false, message: err } : { ok: true };
});

// 复制文本（微信号 OCBRO1 之类）
handle('copy-text', async (_e, { text }) => {
  const s = String(text || '').trim();
  if (!s) return { ok: false, message: '没有可复制的内容' };
  clipboard.writeText(s);
  return { ok: true, text: s };
});

function donateImagePath() {
  const src = app.isPackaged ? resourcePath('donate.png') : path.join(__dirname, 'assets', 'donate.png');
  if (!fs.existsSync(src)) return '';
  const dst = path.join(os.tmpdir(), 'ocbro_donate.png');
  try { if (!fs.existsSync(dst) || fs.statSync(dst).size !== fs.statSync(src).size) fs.copyFileSync(src, dst); return dst; }
  catch (e) { dbg('donateImagePath fail: ' + e.message); return ''; }
}
handle('donate-open', async () => {
  const p = donateImagePath();
  if (!p) return { ok: false, message: '尚未配置打赏收款二维码。请将收款二维码保存为 assets/donate.png 后重新打包。' };
  const err = await shell.openPath(p);
  return err ? { ok: false, message: err } : { ok: true };
});

handle('win-min', () => { if (win) win.minimize(); });handle('win-close', () => { if (win) win.close(); });
handle('app-version', () => app.getVersion());

handle('restart-admin', async () => {
  // 便携版用户双击的那个 exe 由 electron-builder 注入到 PORTABLE_EXECUTABLE_FILE，
  // process.execPath 指向的其实是 %TEMP% 里解压出来的副本。用 execPath 提权会丢掉这个
  // 环境变量，更新器就会误判成「解压运行模式」，从此只能手动替换（updater.js 里靠它定位目标文件）。
  const portable = process.env.PORTABLE_EXECUTABLE_FILE;
  const exe = (portable && fs.existsSync(portable)) ? portable : process.execPath;
  const devRoot = app.isPackaged ? '' : __dirname;
  if (![exe, devRoot].every(value => typeof value === 'string' && !/["\r\n\0]/.test(value))) {
    return {ok:false,message:'启动路径无效'};
  }
  const env = { ...process.env, OCBRO_RESTART_FILE: exe, OCBRO_RESTART_DIR: devRoot };
  // Pass paths as data in the child environment. No paths are parsed as PowerShell code.
  const cmd = `$ErrorActionPreference = 'Stop'
    $params = @{ FilePath = $env:OCBRO_RESTART_FILE; Verb = 'RunAs' }
    if ($env:OCBRO_RESTART_DIR) { $params.ArgumentList = '"' + $env:OCBRO_RESTART_DIR + '"' }
    Start-Process @params`;
  try { app.releaseSingleInstanceLock(); } catch {}
  // 提权失败（UAC 被关掉 / 用户点了取消 / 精简系统不支持）时不要退出，
  // 否则用户看到的就是「窗口闪一下就没了」
  return new Promise((resolve) => {
    let err = '';
    let child;
    try {
      child = spawn('powershell.exe', ['-NoProfile', '-Command', cmd], { windowsHide: true, env });
    } catch (e) {
      dbg('restart-admin spawn fail: ' + e.message);
      resolve({ ok: false, message: '无法发起提权：' + e.message });
      return;
    }
    child.stderr.on('data', (d) => { err += d.toString(); });
    child.on('error', (e) => {
      dbg('restart-admin error: ' + e.message);
      resolve({ ok: false, message: '无法发起提权：' + e.message });
    });
    child.on('close', (code) => {
      if (code === 0) {
        dbg('restart-admin ok, quitting');
        resolve({ ok: true });
        setTimeout(() => app.quit(), 400);
      } else {
        const line = (err.split('\n').find((l) => l.trim()) || '').trim().slice(0, 120);
        dbg('restart-admin failed code=' + code + ' err=' + line);
        try { app.requestSingleInstanceLock(); } catch {}
        resolve({
          ok: false,
          message: line || '提权被取消，或系统不允许弹出管理员确认框'
        });
      }
    });
  });
});
