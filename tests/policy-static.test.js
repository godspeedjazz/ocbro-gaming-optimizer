const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const map = JSON.parse(read('core/cpu-policy-map.json'));

// ---------- 第 4 步 · 电源计划参数表 ----------
assert.equal(map.profiles.intelHybrid.heterogeneousSchedulingPolicy, 5);
assert.equal(map.profiles.intelHybrid.shortSchedulingPolicy, 1);
assert.equal(map.profiles.intelHybrid.effectiveHeteroPolicy, 0);
assert.equal(map.profiles.intelHybrid.powerPlan, 'ultimate');
assert.equal(map.profiles.amdSingleCcd.heterogeneousSchedulingPolicy, 0);
assert.equal(map.profiles.amdSingleCcd.shortSchedulingPolicy, 0);
assert.equal(map.profiles.amdSingleCcd.effectiveHeteroPolicy, 4);
assert.equal(map.profiles.amdSingleCcd.powerPlan, 'ultimate');
assert.equal(map.profiles.amdDualCcd.heterogeneousSchedulingPolicy, 0);
assert.equal(map.profiles.amdDualCcd.shortSchedulingPolicy, 0);
assert.equal(map.profiles.amdDualCcd.effectiveHeteroPolicy, 4);
assert.equal(map.profiles.amdDualCcd.powerPlan, 'balanced');

// 三个策略 GUID 必须与脚本里的常量一致
const GUID = {
  SCHED: '93b8b6dc-0698-4d1c-9ee4-0644e900c85d',
  SHORT: 'bae08b81-2d5e-4688-ad6a-13243356654b',
  HETERO: '7f2f5cfa-f10c-4823-b5e1-e93ae85f46b5',
};
const policy = read('core/power_plan.ps1');
for (const [name, guid] of Object.entries(GUID)) {
  assert.ok(policy.includes(`$${name}`), `power_plan.ps1 缺少变量 ${name}`);
  assert.ok(policy.includes(guid), `变量 ${name} 未指向 ${guid}`);
  assert.ok(Object.values(map.settings).some((s) => s.guid === guid), `参数表未登记 ${name}`);
}
assert.equal(map.schemes.ultimate, 'e9a42b02-d5df-448d-aa00-03f14749eb61');
assert.equal(map.schemes.balanced, '381b4222-f694-41f0-9685-ff5bb260df2e');

// Intel 5/1/0，AMD 0/0/4
assert.match(policy, /\$wantSched = 5; \$wantShort = 1; \$wantHetero = 0/);
assert.match(policy, /\$wantSched = 0; \$wantShort = 0; \$wantHetero = 4/);
// 顺序：先切方案再写策略
assert.ok(
  policy.indexOf('/setactive $wanted') < policy.indexOf('Set-One $apply $SCHED'),
  '必须先切方案再写策略'
);
// 十六进制正则必须带 A-F（只认小写会把 0x0000000A 截断成 0）
assert.match(policy, /0x\[0-9a-fA-F\]\+/);

// ---------- 主流程 ----------
const main = read('main.js');
const app = read('renderer/app.js');
const detect = read('core/detect.ps1');
assert.match(main, /auto-optimize/);
assert.match(main, /restore-all/);
assert.match(app, /btnAutoOptimize/);
assert.match(app, /btnRestoreAll/);

// ---------- 输入延迟（v1.6.0 新增） ----------
const opt = read('core/system_opt.ps1');
const restore = read('core/system_restore.ps1');

const profiles = read('core/profiles.ps1');
for (const token of ["'MouseSpeed','0'", "'MouseThreshold1','0'", "'MouseThreshold2','0'", "'MouseSensitivity','10'", "'KeyboardDelay','0'", "'KeyboardSpeed','31'",'SystemParametersInfoW','AutoGameModeEnabled','AppCaptureEnabled']) assert.ok(profiles.includes(token));
assert.doesNotMatch(profiles, /StickyKeys|FilterKeys|ToggleKeys/);
assert.ok(main.includes("handle('profile'"));
assert.ok(main.includes("changeSystem(sysItems)"));
assert.ok(main.includes("changeProfiles(profileKeys,'restore')"));
assert.ok(read('preload.js').includes("ipcRenderer.invoke('profile'"));
assert.ok(app.includes('window.api.profile(key,action)'));
assert.ok(JSON.parse(read('package.json')).build.files.includes('pubg.js'));
const usb = read('core/usb.ps1');
assert.ok(usb.includes('2a737441-1930-4402-8d77-b2bebba308a3'));
assert.ok(usb.includes('48e6b7a6-50f5-4782-a5d4-53bb8f07e226'));
assert.ok(usb.includes('PowerWriteACValueIndex'));
assert.doesNotMatch(usb, /PowerWriteDCValueIndex|ee12f906/);
assert.ok(main.includes("changeProfiles(['usbpower'],'apply')"));
// 还原：pwrcfg| 必须排在通用注册表分支之前拦截
const pwrcfgIdx = restore.indexOf("'pwrcfg|*'");
const regIdx = restore.indexOf("'*|*'");
assert.ok(pwrcfgIdx > 0, '还原脚本必须处理 pwrcfg| 键');
assert.ok(pwrcfgIdx < regIdx, 'pwrcfg| 分支必须排在 *|* 注册表分支之前，否则会被当路径写注册表');
assert.ok(restore.includes('48e6b7a6-50f5-4782-a5d4-53bb8f07e226'), '还原必须写回 USB 选择性暂停');
assert.ok(restore.includes('ee12f906-d277-404b-b6da-e5fa1a576df5'), '还原必须写回 PCIe ASPM');
assert.match(restore, /7f2f5cfa-f10c-4823-b5e1-e93ae85f46b5/); // 还原包含生效的异类策略

// 四个独立设置纳入一键操作
const m = main.match(/const sysItems = \[([^\]]+)\]/);
assert.equal(m[1], "'mouse','keyboard','gamemode','gamebar'");
for (const id of ['mouse','keyboard','usbpower','faststartup','hibernate','nagle']) {
  assert.ok(app.includes(`id: '${id}'`));
}
assert.ok(app.includes('const defaultOn = Object.hasOwn(profileInfo,it.id)'));
// 高风险项不得进一键优化
for (const id of ['update', 'firewall', 'defender', 'restore']) {
  assert.ok(!m[1].includes(`'${id}'`), `高风险项 ${id} 不得默认执行`);
}

// ---------- 关闭快速启动（v1.7.1 新增） ----------
assert.ok(opt.includes("'faststartup'"), 'system_opt.ps1 缺少 faststartup 分支');
assert.ok(
  opt.includes("'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power'"),
  '快速启动必须写 Session Manager\\Power 这个键'
);
assert.match(opt, /'HiberbootEnabled' 0/, '必须把 HiberbootEnabled 写成 0');
// 写入后必须回读，不能假成功
assert.match(opt, /\$fsNow[\s\S]{0,160}\[int\]\$fsNow -eq 0/, '关闭快速启动必须回读确认');
assert.ok(app.includes("id: 'faststartup'"), '界面缺少 faststartup 复选框');
assert.match(app, /label: '关闭快速启动'/);
// 还原靠通用注册表分支即可，但必须确认分支还在（快速启动的原值走 RegSet 备份）
assert.ok(regIdx > 0, '还原脚本缺少通用注册表分支，快速启动将无法还原');

// ---------- 公告弹窗（v1.7.1 新增，弹一个月） ----------
// （断言放在文件末尾：需要用到后面才声明的 html / css）

// ---------- 外设 · 启动项（v1.6.1 新增） ----------
const html = read('renderer/index.html');
const css = read('renderer/style.css');
// 轮询率：两个档位都要有，且 500 标为推荐
assert.ok(html.includes('500 Hz') && html.includes('1000 Hz'), '轮询率必须同时给出 500 与 1000');
assert.match(html, /poll-tag rec">推荐 · 压枪最稳/, '500Hz 必须标为推荐');
// 必须说清软件改不了轮询率
assert.ok(html.includes('本软件改不了'), '必须说明轮询率软件改不了');
// 启动项代码与复制按钮
assert.ok(html.includes('-ResX=1440 -ResY=1080'), '缺少 1440x1080 启动项');
assert.ok(html.includes('id="btnCopyRes"'), '缺少启动项复制按钮');
assert.match(app, /const LAUNCH_RES = '-ResX=1440 -ResY=1080'/, 'app.js 里的启动项常量与界面不一致');
assert.match(app, /btnCopyRes/, 'app.js 未绑定复制按钮');
// 关键前提不能漏：先建自定义分辨率 + 按两下 F11
assert.ok(html.includes('创建自定义分辨率'), '必须提示先建自定义分辨率');
assert.ok(html.includes('按两下 F11'), '必须提示进大厅按两下 F11');
// 栏目与导航
assert.ok(html.includes('id="sec-gear"'), '缺少外设栏目');
assert.ok(html.includes('data-go="sec-gear"'), '导航未接入外设栏目');
// 样式必须已定义
for (const cls of ['.poll-grid', '.poll-card', '.poll-hz', '.launch-code', '.launch-steps', '.gear-warn']) {
  assert.ok(css.includes(cls), `样式缺少 ${cls}`);
}
// 不封号说明必须保留（用户最关心的点）
assert.ok(html.includes('不会因此封号'), '必须说明不封号');

// ---------- 灵敏度调试 · 抖音安可（v1.6.2 新增） ----------
// 二维码图片必须真的在，且不是空文件
const ankePng = path.join(__dirname, '..', 'renderer', 'anke-qr.png');
assert.ok(fs.existsSync(ankePng), '缺少 anke-qr.png');
assert.ok(fs.statSync(ankePng).size > 1000, 'anke-qr.png 疑似空文件');
// 界面必须引用它，且带复制/打开两个按钮
assert.ok(html.includes('src="anke-qr.png"'), '界面未引用 anke-qr.png');
assert.ok(html.includes('id="btnCopyAnke"'), '缺少安可二维码复制按钮');
assert.ok(html.includes('id="btnOpenAnke"'), '缺少安可二维码打开按钮');
assert.ok(html.includes('灵敏度调试大神'), '缺少安可名称');
assert.ok(html.includes('抖音 · 安可'), '缺少抖音安可标识');
// 必须声明本软件不改灵敏度（避免用户误解）
assert.ok(html.includes('不修改任何灵敏度数值'), '必须声明本软件不修改灵敏度');
// app.js 必须绑定，且走 anke 通道
assert.match(app, /btnCopyAnke[\s\S]{0,80}'anke'/, 'app.js 未按 anke 通道绑定复制');
assert.match(app, /qrOpen\('anke'\)/, 'app.js 未按 anke 通道绑定打开');
// main.js 白名单必须含 anke-qr.png，且渲染层不能传任意路径
const mainSrc = read('main.js');
assert.ok(mainSrc.includes("anke: 'anke-qr.png'"), 'main.js 白名单缺少 anke-qr.png');
assert.ok(mainSrc.includes('QR_FILES[which] || QR_FILES.main'), 'main.js 必须对未知二维码名回退到默认');
// 样式
for (const cls of ['.sens', '.sens-qr', '.sens-txt', '.sens-name', '.sens-tag']) {
  assert.ok(css.includes(cls), `样式缺少 ${cls}`);
}

for(const name of ['core_guard.ps1','cpu_install.ps1','cpu_topology.ps1','intel_affinity.ps1','intel-release.json']) {
  assert.ok(!fs.existsSync(path.join(__dirname,'../core',name)));
}
for(const source of [main,app,html,read('preload.js'),...fs.readdirSync(path.join(__dirname,'../core')).filter(n=>n.endsWith('.ps1')).map(n=>read('core/'+n))]) {
  assert.doesNotMatch(source,/ProcessorAffinity|SetProcessAffinityMask|\bRegister-ScheduledTask|cpu-install|intelMode|suggestMask|bindOnly/i);
}
assert.match(html,/设置相关性/);
assert.match(read('core/cpu_uninstall.ps1'),/Actions\[0\].Arguments -ne \$expected/);

// ---------- 公告弹窗（v1.7.1 新增，弹一个月） ----------
assert.ok(html.includes('id="noticeModal"'), '界面缺少公告弹窗');
for (const id of ['ntBadge', 'ntTitle', 'ntParas', 'ntBullets', 'ntTip', 'btnNoticeOk', 'btnNoticeClose']) {
  assert.ok(html.includes(`id="${id}"`), `公告弹窗缺少 ${id}`);
}
assert.match(app, /const NOTICES = \[/, 'app.js 缺少 NOTICES 公告数组');
assert.ok(app.includes("id: 'pubg-stutter-20261206'"), '缺少 PUBG 卡顿公告');
assert.ok(app.includes("startAt: '2026-12-06T00:00:00+08:00'"), '公告缺少生效时间');
assert.ok(app.includes("endAt: '2027-01-06T00:00:00+08:00'"), '公告必须设一个月后的到期时间');
assert.ok(app.includes('三步一卡顿'), '公告必须提到三步一卡顿');
assert.ok(!app.includes('已解决 PUBG'));
// 到期必须自动停弹，不能一直弹
assert.match(app, /function noticeLive[\s\S]{0,400}now >= e\) return false/, '公告到期后必须自动停弹');
assert.match(app, /initNotice\(\);/, '启动时必须调用 initNotice');
// 公告内容只放行 <b>，防止夹带脚本
assert.match(app, /replace\(\/&lt;b&gt;\/g, '<b>'\)/, '公告富文本必须只放行 <b>');
// 提示框里有 <b>：必须走富文本清洗，用 textContent 会把标签原样显示出来
assert.match(app, /tip\.innerHTML = ntSafe\(n\.tip/, '公告提示框必须走富文本清洗');
assert.ok(!/set\('#ntTip'/.test(app), 'ntTip 不得用 textContent 赋值');
// 样式
for (const cls of ['.notice-box', '.nt-body', '.nt-list', '.nt-tip', '.nt-foot', '.nt-footnote']) {
  assert.ok(css.includes(cls), `样式缺少 ${cls}`);
}
// 更新弹窗不能抢在公告前面
assert.match(app, /noticeModal[\s\S]{0,160}classList\.contains\('on'\)\) return;/, '更新弹窗不得覆盖公告');

assert.doesNotMatch(read('core/cpu_uninstall.ps1'), /Stop-Process/);
assert.doesNotMatch(opt, /Disable-ComputerRestore|Set-MpPreference|Disable-ScheduledTask|netsh advfirewall/i);
assert.ok(main.includes('event.senderFrame !== win.webContents.mainFrame'));
assert.ok(main.includes('sandbox: true'));
assert.ok(html.includes('Content-Security-Policy'));
assert.doesNotMatch(html, / onerror=/i);
console.log('OC BRO static tests: PASS');