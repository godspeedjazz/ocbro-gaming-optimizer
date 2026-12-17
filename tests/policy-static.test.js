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
assert.match(detect, /affinitySupported = \$false/); // 未知 CCD 映射不强行绑核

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

// ---------- Intel 奇数绑核方案（v1.7.0 改版） ----------
const detectSrc = read('core/detect.ps1');
const topoSrc = read('core/cpu_topology.ps1');
const installSrc = read('core/cpu_install.ps1');

// 旧方案必须彻底移除：4095 / 65535 只允许出现在 AMD 分支
assert.ok(!detectSrc.includes("'intel_6p'"), 'detect.ps1 仍残留旧预设 intel_6p');
assert.ok(!detectSrc.includes("'intel_8p'"), 'detect.ps1 仍残留旧预设 intel_8p');
assert.ok(!app.includes("key: 'intel_6p'"), 'app.js 仍残留旧预设 intel_6p');
assert.ok(!app.includes("key: 'intel_8p'"), 'app.js 仍残留旧预设 intel_8p');
assert.ok(!detectSrc.includes('P 核 12 线程'), 'detect.ps1 仍残留「P 核 12 线程」旧文案');
assert.ok(!detectSrc.includes('P 核 16 线程'), 'detect.ps1 仍残留「P 核 16 线程」旧文案');

// 新预设必须存在，且掩码与编号一致
assert.ok(app.includes("key: 'intel_6p_odd'"), '缺少 intel_6p_odd 预设');
assert.ok(app.includes("key: 'intel_8p_odd'"), '缺少 intel_8p_odd 预设');
assert.ok(app.includes("key: 'intel_12_8p_odd'"), '缺少 12 代 intel_12_8p_odd 预设');
const policyRelease = JSON.parse(read('core/intel-release.json'));
assert.equal(policyRelease.version,JSON.parse(read('package.json')).version);
assert.ok(app.includes('intelChoices'));
assert.ok(app.includes('window.api.cpuInstall(mode)'));
assert.ok(main.includes('installDetectedCpu(d,d.intelMode || d.preset)'));
assert.ok(read('core/intel_affinity.ps1').includes('$lp = $i * 2 + 1'));
assert.ok(app.includes('127 / 129'), '界面缺少 12 代卡片标签');

// 12 代必须走与 13/14 代 i7/i9 相同的 8 大核奇数方案：detect 与界面 key 一致
assert.match(detectSrc, /i\[79\]-12\(700\|900\)/, 'detect.ps1 未识别 12 代 i7-12700 / i9-12900');
assert.match(detectSrc, /'intel_12_8p_odd'[\s\S]{0,120}\$oddCount = 8/, '12 代预设应设 oddCount=8');

// 掩码必须由代码算出，不能手写常量（改 P 核数时不会漏改）
assert.ok(!/^\s*\$mask = 2730\s*$/m.test(detectSrc), '掩码不应手写为常量 2730');
assert.ok(!/^\s*\$mask = 43690\s*$/m.test(detectSrc), '掩码不应手写为常量 43690');

// 拓扑验证是安全底线，缺一不可
assert.ok(topoSrc.includes('GetLogicalProcessorInformationEx'), '拓扑探测必须用 Win32 API 读真实拓扑');
assert.ok(topoSrc.includes('EfficiencyClass'), '必须读 EfficiencyClass 才能区分 P/E 核');
assert.ok(topoSrc.includes('function Test-MaskOnPCores'), '缺少 P 核落点检查函数');
assert.ok(detectSrc.includes('Test-MaskOnPCores'), 'detect.ps1 未调用拓扑验证');
assert.ok(detectSrc.includes('$affinitySupported = $false'), '验证不过时必须取消绑核');
assert.ok(installSrc.includes('Test-MaskOnPCores'), 'cpu_install.ps1 未做装机前拓扑复核');
assert.ok(installSrc.includes('已拒绝安装'), '装机复核失败时必须拒绝安装');

// 界面必须把验证结果显示出来
assert.ok(app.includes('maskVerifyNote'), 'app.js 未展示拓扑验证结果');
assert.ok(app.includes('maskVerified'), 'app.js 未判断拓扑验证状态');
assert.ok(app.includes('已阻止安装'), '手动安装未做拓扑拦截');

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

assert.doesNotMatch(installSrc, /Stop-Process|PowerThrottlingOff|Win32PrioritySeparation/);
assert.doesNotMatch(read('core/cpu_uninstall.ps1'), /Stop-Process/);
assert.doesNotMatch(opt, /Disable-ComputerRestore|Set-MpPreference|Disable-ScheduledTask|netsh advfirewall/i);
assert.ok(main.includes('event.senderFrame !== win.webContents.mainFrame'));
assert.ok(main.includes('sandbox: true'));
assert.ok(html.includes('Content-Security-Policy'));
assert.doesNotMatch(html, / onerror=/i);
console.log('OC BRO static tests: PASS');