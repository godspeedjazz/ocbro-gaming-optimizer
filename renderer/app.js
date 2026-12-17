/* ---------------- 基础 ---------------- */
const $ = (s) => document.querySelector(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PRESETS = [
  {
    key: 'intel_6p_odd',
    name: 'Intel i5-13600 / 14600',
    sub: '6 大核 + 8 小核（13/14 代 i5）',
    tag: '136 / 146'
  },
  {
    key: 'intel_12_8p_odd',
    name: 'Intel i7 / i9-12700 12900（12 代）',
    sub: '8 大核 + 4/8 小核（12 代 i7/i9，含 KF/KS）',
    tag: '127 / 129'
  },
  {
    key: 'intel_8p_odd',
    name: 'Intel i7 / i9-13700 14700 13900 14900',
    sub: '8 大核 + 16 小核（13/14 代 i7/i9）',
    tag: '137 / 147 / 139 / 149'
  },
  {
    key: 'amd_full',
    mask: 0,
    name: 'AMD 单 CCD（全核心）',
    sub: '7800X3D / 9700X / 9600X / 7600 等',
    bind: '全部核心',
    bindRange: '全核',
    tag: 'AMD 单 CCD'
  },
  {
    key: 'amd_dualccd',
    mask: 65535,
    name: 'AMD 双 CCD（9950X3D / 7950X3D）',
    sub: '带 3D 缓存的 CCD0 才是游戏核',
    bind: 'CCD0 16 线程',
    bindRange: '0 - 15',
    tag: 'AMD 双 CCD'
  }
];

const SYS_ITEMS = [
  { id: 'telemetry', label: '关闭遥测', note: '减少后台上报占用' },
  { id: 'hibernate', label: '关闭休眠', note: '释放等于内存大小的磁盘' },
  { id: 'faststartup', label: '关闭快速启动', note: '开机不再恢复上次关机的内核快照，改驱动 / 电源后立即生效' },
  { id: 'sysmain', label: '关闭 SysMain', note: 'SSD 上无明显收益' },
  { id: 'gamemode', label: '启用游戏模式', note: '开启当前账户的 Windows 游戏模式' },
  { id: 'gamebar', label: '关闭后台录制', note: '关闭当前账户的 Windows 游戏捕获，不影响第三方录制工具' },
  { id: 'fso', label: '关闭全屏优化', note: '减少部分游戏卡顿' },
  { id: 'mouse', label: '关闭鼠标加速', note: '关闭系统指针加速并设为经典面板 6/11，不改变游戏内灵敏度' },
  { id: 'keyboard', label: '键盘重复速度', note: '仅调快按键重复，保留辅助功能' },
  { id: 'usbpower', label: 'USB 插电策略', note: '关闭当前方案插电时的 USB 选择性暂停，需管理员权限' },
  { id: 'nagle', label: '关闭 Nagle', note: '影响所有网卡的 TCP 设置，不保证降低游戏延迟' }
];

/* 第 4 步 · 电源计划：参数固定写在 core/cpu-policy-map.json 与 core/power_plan.ps1 */
function powerPlanInfo() {
  const vendor = DET && DET.vendor === 'AMD' ? 'AMD' : (DET && DET.vendor === 'Intel' ? 'Intel' : '');
  const dual = vendor === 'AMD' && DET && DET.ccdType === 'dual';
  if (!vendor) return null;
  return {
    vendor,
    dual,
    scheme: dual ? '平衡' : '卓越性能',
    sched: vendor === 'Intel' ? '自动' : '所有处理器',
    short: vendor === 'Intel' ? '高性能处理器' : '所有处理器',
    hetero: vendor === 'Intel' ? '0' : '4'
  };
}

function renderPowerPlan() {
  const box = $('#powerPlanInfo');
  if (!box) return;
  const p = powerPlanInfo();
  if (!p) {
    box.innerHTML = '<div class="pp-empty">CPU 厂商未能识别，这一项会自动跳过（避免写错策略）</div>';
    return;
  }
  const rows = [
    ['电源方案', p.dual ? '平衡（双 CCD 用平衡才是对的）' : '卓越性能'],
    ['异类线程调度策略', p.sched],
    ['异类短运行线程调度策略', p.short],
    ['生效的异类策略', p.hetero],
    ['最小/最大处理器状态 · 睿频 · 核心停放', '不改，卓越性能自带满值']
  ];
  box.innerHTML = rows
    .map(([k, v]) => `<div class="pp-row"><span>${k}</span><b>${v}</b></div>`)
    .join('');
}

let DET = null;

/* ---------------- 画质 / DLSS 指南 ----------------
   游戏内实际选项（43.1 起）：设置 → 图像 → 高级 → 分辨率缩放方式
   档位：关闭 / NVIDIA DLSS（自动 · 质量 · 平衡 · 性能 · 高性能 · DLAA）/ AMD FSR
   模型：CNN / 变形器（Transformer）
   注意：抗锯齿必须 ≥ 中，这一行才会出现；吃鸡只有超分，没有帧生成
--------------------------------------------------- */
const GPU_GUIDE = {
  30: {
    title: 'RTX 30 系 · Ampere',
    lead: 'Tensor 弱一档，档位别超过「平衡」；模型选 CNN，省下的 Tensor 开销直接变成帧。',
    tiers: [
      {
        res: '1080P', badge: '原生优先', hot: false, val: '关闭', alt: '或 质量',
        why: '3060 / 3060Ti 原生就有 150+，开了远处人影、铁丝网会发虚，竞技不划算'
      },
      {
        res: '2K / 1440P', badge: '竞技首选', hot: true, val: '质量', alt: '',
        why: '首选档。3060Ti 以上画面几乎无损，帧数能涨一截；还差一口气再退「平衡」'
      },
      {
        res: '4K / 2160P', badge: '帧数优先', hot: false, val: '平衡', alt: '',
        why: '3080 以下必须开。别上「性能」，4K 下草地和远景会糊成一片'
      }
    ],
    model: {
      v: 'CNN',
      why: '30 系跑「变形器」要多花一点 Tensor 开销，画质提升不如换张卡来得实在，省帧更值。想看差别就训练场切一局对比。'
    },
    warn: '8G 显存的 3060Ti / 3070：材质只开「中」。4K 开高会爆显存，掉帧比不开还难看。'
  },
  40: {
    title: 'RTX 40 系 · Ada',
    lead: '光栅够强，2K 直接「质量」。吃鸡没有插帧开关，别在驱动里找帧生成；模型选「变形器」，远景最干净。',
    tiers: [
      {
        res: '1080P', badge: '画面最干净', hot: false, val: '关闭', alt: '或 DLAA',
        why: '4060 系原生就能压满 144；有 DLAA 就选它，100% 渲染只换抗锯齿，比游戏自带的干净'
      },
      {
        res: '2K / 1440P', badge: '竞技首选', hot: true, val: '质量', alt: '',
        why: '4070 起稳 200+；4060Ti 想冲 240 再退「平衡」，别上「性能」'
      },
      {
        res: '4K / 2160P', badge: '大显存放开', hot: false, val: '平衡', alt: '或 质量',
        why: '4070Ti Super 以上可以直接试「质量」。4K 的损失主要在树叶和远景纹理，训练场看一眼再定'
      }
    ],
    model: {
      v: '变形器',
      why: '40 系 Tensor 够快，「变形器」基本不掉帧，远处人影边缘和细纹理明显更稳，没必要退回 CNN。'
    },
    warn: '想更稳：NVIDIA App → 图形 → 吃鸡 → DLSS 覆盖 → 模型预设 → 最新。游戏自带的模型版本通常偏老。'
  },
  50: {
    title: 'RTX 50 系 · Blackwell',
    lead: 'Tensor 最强，「质量」在 2K / 4K 几乎看不出差别；模型认准「变形器」。多帧生成用不上——吃鸡没有这个开关。',
    tiers: [
      {
        res: '1080P', badge: '画质拉满', hot: false, val: 'DLAA', alt: '或 关闭',
        why: '显卡太富余，1080P 用 DLAA 换最好的抗锯齿质量，比开「性能」有意义得多'
      },
      {
        res: '2K / 1440P', badge: '竞技首选', hot: true, val: '质量', alt: '或 DLAA',
        why: '5060Ti 起稳 240+；要画面最纯净就 DLAA，帧数依然够'
      },
      {
        res: '4K / 2160P', badge: '高刷够猛', hot: false, val: '质量', alt: '',
        why: '5070Ti 以上 4K「质量」能打满 240；5070 想稳 200+ 退一档用「平衡」'
      }
    ],
    model: {
      v: '变形器',
      why: '50 系就是为「变形器」准备的：开销几乎为零，边缘抖动和远景细节都比 CNN 好，没有理由关它。'
    },
    warn: '配 4K 240 屏：帧数限在 237（刷新率 -3）再开 G-SYNC，最跟手；别开垂直同步。'
  }
};

const QUICK = [
  { gen: '30', label: 'RTX 30 系', pick: [['1080P', '关闭'], ['2K', '质量'], ['4K', '平衡']], mdl: '模型 CNN' },
  { gen: '40', label: 'RTX 40 系', pick: [['1080P', '关闭 / DLAA'], ['2K', '质量'], ['4K', '平衡']], mdl: '模型 变形器' },
  { gen: '50', label: 'RTX 50 系', pick: [['1080P', 'DLAA'], ['2K', '质量'], ['4K', '质量']], mdl: '模型 变形器' }
];

const Q_CHIPS = [
  { k: '抗锯齿', v: '中', hi: true, tip: '开 DLSS 的入场券，也是最省性能的一档' },
  { k: '分辨率缩放', v: 'DLSS / FSR', hi: false, tip: '高级页里的那一行，就是本页在讲的东西' },
  { k: '屏幕比例', v: '100', hi: false, tip: '拉 120 边缘更清楚，但掉 15%~25% 帧' },
  { k: '后期处理', v: '非常低', hi: false, tip: '去雾去光晕，画面更干净' },
  { k: '阴影', v: '非常低', hi: false, tip: '暗处敌人更亮，对枪也不掉帧' },
  { k: '材质', v: '中 / 高', hi: false, tip: '8G 显存开中，12G 以上开高' },
  { k: '特效', v: '非常低', hi: false, tip: '爆炸烟雾不糊脸' },
  { k: '树叶', v: '非常低', hi: false, tip: '经典项，草丛不挡人' },
  { k: '视野距离', v: '中', hi: false, tip: '再高纯浪费，人不会刷在视野外' },
  { k: '鲜明度', v: '60 - 70', hi: false, tip: '轮廓更清楚，拉太高会闪' },
  { k: '垂直同步', v: '关', hi: false, tip: '撕裂交给 G-SYNC / FreeSync' },
  { k: '运动模糊', v: '关', hi: false, tip: '转身不糊，FPS 必关' }
];

let gpuGen = '40';

/* ---------------- 日志 ---------------- */
function nowStr() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function log(text, type = '') {
  const box = $('#log');
  const div = document.createElement('div');
  const time = document.createElement('span');
  time.className = 'time';
  time.textContent = nowStr();
  const message = document.createElement('span');
  message.className = type;
  message.textContent = text;
  div.append(time, message);
  if (box.childElementCount >= 500) box.firstElementChild.remove();
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}

function logSteps(steps) {
  (steps || []).forEach((s) => log(s.text, s.ok ? 'ok' : 'err'));
}

/* ---------------- 忙碌遮罩 ---------------- */
const busy = document.createElement('div');
busy.className = 'busy';
busy.innerHTML = '<div class="spinner"></div><p id="busyTxt">执行中，请稍候…</p>';
document.body.appendChild(busy);

function setBusy(on, text = '执行中，请稍候…') {
  $('#busyTxt').textContent = text;
  busy.classList.toggle('on', on);
}

/* ---------------- 窗口按钮 ---------------- */
$('#btnMin').onclick = () => window.api.winMin();
$('#btnClose').onclick = () => window.api.winClose();

/* ---------------- 主题（3 套配色，默认赛博紫青） ---------------- */
const THEMES = {
  gold: '战场黑金',
  cyber: '赛博紫青',
  lava: '熔岩橙金',
  white: '极白钛银'
};
const THEME_KEY = 'ocbro-theme';

function applyTheme(t, save = true) {
  if (!Object.hasOwn(THEMES,t)) t = 'gold';
  document.documentElement.setAttribute('data-theme', t);
  document.querySelectorAll('.tp').forEach((b) => { b.classList.toggle('on', b.dataset.theme === t); b.setAttribute('aria-pressed', String(b.dataset.theme === t)); });
  if (save) {
    try { localStorage.setItem(THEME_KEY, t); } catch (e) { }
  }
  return t;
}

function initTheme() {
  let t = '';
  try {
    t = new URLSearchParams(location.search).get('theme') || localStorage.getItem(THEME_KEY) || '';
  } catch (e) { }
  applyTheme(t || 'gold', false);
}

initTheme();

document.querySelectorAll('.tp').forEach((b) => {
  b.onclick = () => {
    const t = applyTheme(b.dataset.theme);
    const name = THEMES[t];
    b.title = name;
    try { log(`界面配色已切换：${name}`, 'info'); } catch (e) { }
  };
});

const profileInfo = {
  mouse: ['鼠标', '关闭指针加速，速度设为 6/11'],
  keyboard: ['键盘', '最短重复延迟，最快重复速度'],
  gamemode: ['游戏模式', '启用 Windows 游戏模式'],
  gamebar: ['后台录制', '关闭当前账户的游戏捕获']
};
function profileReadout(key, state) {
  if (!state) return '状态不可用';
  const v=state.values || {}, a=state.live || [];
  if (key==='mouse') return (a[2] ? '加速开' : '加速关') + ' · 速度 ' + a[3] + '/20';
  if (key==='keyboard') return '重复延迟 ' + a[0] + '/3 · 速度 ' + a[1] + '/31';
  if (key==='gamemode') return v.AutoGameModeEnabled == null ? '系统默认' : v.AutoGameModeEnabled ? '已开启' : '已关闭';
  if (v.GameDVR_Enabled===0 && v.AppCaptureEnabled===0) return '已关闭';
  return v.GameDVR_Enabled===1 && v.AppCaptureEnabled===1 ? '已开启' : '默认或部分启用';
}
function showProfiles(status) {
  const grid = $('#profileGrid');
  grid.replaceChildren();
  for (const [key,[label,description]] of Object.entries(profileInfo)) {
    const tile=document.createElement('article');
    tile.className='profile-tile';
    tile.innerHTML='<div><b></b><small></small></div><p></p><span></span><div class="row"><button class="btn small">应用</button><button class="btn small ghost">恢复</button></div>';
    const item=status?.[key];
    tile.querySelector('b').textContent=label;
    tile.querySelector('p').textContent=description;
    tile.querySelector('small').textContent=item?.saved?'有备份':'';
    tile.querySelector('span').textContent=status ? profileReadout(key,item) : '读取中…';
    const [apply,restore]=tile.querySelectorAll('button');
    apply.textContent=key==='gamemode'?'开启游戏模式':key==='gamebar'?'关闭后台录制':'优化'+label;
    restore.textContent='恢复'+label;
    apply.disabled=!item;
    restore.disabled=!item?.saved;
    restore.title=item?.saved?'仅还原本项':'当前账户尚无本项备份';
    for (const [button,action] of [[apply,'apply'],[restore,'restore']]) {
      button.dataset.profile=key;
      button.dataset.action=action;
      button.onclick=()=>quickAction(action==='apply'?description+'，将保留本轮首次备份。':'仅恢复'+label+'原值，其他项目保持不变。',()=>window.api.profile(key,action));
    }
    grid.appendChild(tile);
  }
}
function showMatch(data={}) {
  const stopped=DET?.gameRunning===false;
  const hz=DET?.pubgHz || [];
  $('#matchStatus').textContent=stopped?'游戏未启动':DET?.gameRunning?'游戏运行中':'进程状态未知';
  const s=data.settings || {};
  const size=s.resolutionsizex && s.resolutionsizey ? s.resolutionsizex+' × '+s.resolutionsizey : '—';
  const fps=s.frameratelimit==null?'—':Number(s.frameratelimit)===0?'未限制':Number(s.frameratelimit)+' FPS';
  const stats=[['系统刷新率',hz.length?hz.join(' / ')+' Hz':'—'],['配置分辨率',size],['垂直同步',s.busevsync==null?'—':/^true$/i.test(s.busevsync)?'开启':'关闭'],['配置帧率上限',fps]];
  const grid=$('#matchStats');
  grid.replaceChildren();
  for (const [label,value] of stats) {
    const cell=document.createElement('div');
    cell.append(document.createTextNode(label),document.createElement('b'));
    cell.lastChild.textContent=value;
    grid.appendChild(cell);
  }
  $('#matchBackup').textContent=data.error || (!data.available?'未找到本地配置，首次进游戏后可备份':data.saved?'配置备份 · '+new Date(data.saved).toLocaleString():'尚未备份 GameUserSettings.ini');
  for (const btn of document.querySelectorAll('[data-config]')) {
    const k=btn.dataset.config;
    btn.disabled=!stopped || !data.available || (k==='restore' && !data.saved) || (k==='undo' && !data.undo);
    if (k==='undo') btn.hidden=!data.undo;
  }
  $('#launchPubg').disabled=!stopped;
}
let dashboardRequest=0;
async function loadDashboard() {
  const request=++dashboardRequest;
  try {
    const data=await window.api.dashboard();
    if (request!==dashboardRequest) return;
    showProfiles(data.status || {});
    const usb=data.status?.usbpower;
    $('#usbState').textContent=usb?.ac==null?'不可用':usb.ac?'选择性暂停开启':'选择性暂停关闭';
    $('#usbApply').disabled=usb?.ac==null;
    $('#usbRestore').disabled=!usb?.saved;
    showMatch(data.pubg);
    if (!data.ok) logSteps(data.steps);
  } catch(e) {
    showProfiles({});
    showMatch();
    log('读取赛前设置失败：'+e.message,'warn');
  }
}
async function quickAction(prompt,task) {
  if (!confirm(prompt+'\n\n确认继续？')) return;
  setBusy(true,'正在处理并校验设置…');
  try {
    const result=await task();
    logSteps(result.steps);
    if (!result.steps?.length) log(result.message,result.ok?'ok':'err');
    await loadDashboard();
  } catch(e) {log(e.message,'err');}
  finally {setBusy(false);}
}
showProfiles(null);
$('#usbApply').onclick=()=>quickAction('需管理员权限。关闭当前方案插电时所有 USB 设备的选择性暂停，可能增加功耗。',()=>window.api.profile('usbpower','apply'));
$('#usbRestore').onclick=()=>quickAction('只还原备份电源方案的 USB 插电设置。',()=>window.api.profile('usbpower','restore'));

$('#refreshStatus').onclick=async()=>{
  setBusy(true,'正在刷新状态…');
  try {await refresh();} catch(e) {log(e.message,'err');} finally {setBusy(false);}
};
for (const b of document.querySelectorAll('[data-config]')) {
  const action=b.dataset.config;
  const prompt={
    backup:'将当前 GameUserSettings.ini 保存到本机，覆盖上一次手动备份。',
    restore:'将用手动备份覆盖 GameUserSettings.ini，可能影响画质、灵敏度及其他本地选项。当前文件会先另存，支持撤销。',
    undo:'将覆盖当前配置并回到上一次还原前。之后的设置更改会丢失。'
  }[action];
  b.onclick=()=>quickAction(prompt,()=>window.api.pubgSettings(action));
}
$('#launchPubg').onclick=async()=>{
  try {
    const result=await window.api.openFolder('pubg');
    log(result.ok?'已向 Steam 发送 PUBG 启动请求':result.message,result.ok?'info':'warn');
  } catch(e) {log('无法启动 Steam：'+e.message,'err');}
};

/* ---------------- 检测 ---------------- */
async function boot() {
  log('正在读取本机信息…', 'info');
  const d = await window.api.detect();
  DET = d;
  showIntel(d);
  void loadDashboard();
  if (!d || !d.cpuName) {
    log('硬件检测失败，请尝试以管理员身份运行', 'err');
    return;
  }

  $('#cpuName').textContent = d.cpuName.replace(/\(R\)|\(TM\)|CPU|@.*$/g, '').trim();
  $('#cpuSpec').textContent = `${d.cores} 核 ${d.threads} 线程`;
  $('#gpuName').textContent = (d.gpus || []).filter((g) => /NVIDIA|AMD|Intel/i.test(g)).slice(-1)[0] || '未识别';
  $('#ram').textContent = `${d.ramGB} GB`;

  const badge = $('#adminBadge');
  const askAdmin = async () => {
    const r = await window.api.restartAdmin();
    if (r && r.ok === false) {
      log('提权没成功：' + (r.message || '系统没有弹出管理员确认框') +
          '　→ 可以关掉软件，右键 exe 选「以管理员身份运行」', 'err');
    }
  };
  if (d.isAdmin) {
    badge.textContent = '管理员权限 · 正常';
    badge.classList.remove('bad');
  } else {
    badge.textContent = '未提权 · 点这里以管理员身份重启';
    badge.classList.add('bad');
    badge.onclick = askAdmin;
  }

  log(`识别到 ${d.cpuName}，建议绑定：${d.suggestBindDesc}`, 'ok');
  // 拓扑验证结果要让人看见：奇数编号方案依赖「超线程开着」，验不过就不绑核
  if (d.maskVerifyNote) {
    if (d.maskVerified) log('绑核拓扑校验：' + d.maskVerifyNote, 'ok');
    else log('绑核拓扑校验未通过，已改为不绑核：' + d.maskVerifyNote, 'warn');
  }
  gpuGen = detectGen(d.gpus) || '40';
  renderCpu();
  renderSys();
  renderQChips();
  tagMyGpu();
  renderGpuGuide();
  updateInstallState();
  window.api.version().then((v) => { $('#ver').textContent = 'v' + v; });
}

/* ---------------- CPU 卡片 ---------------- */
function showIntel(d) {
  const panel=$('#intelPanel'), select=$('#intelMode');
  panel.hidden=d?.vendor!=='Intel' || (!d.intelChoices && !d.maskVerifyNote);
  if (panel.hidden) return;
  const choices=d.intelChoices || [];
  const current=choices.find(c=>c.id===d.intelMode);
  const installed=d.installed ? (d.installedNumbers?.join(' ') || '掩码 '+d.installMask) : '未安装';
  const different=d.installed && d.installMask!==d.suggestMask;
  $('#intelTitle').textContent=current ? 'Intel  ·  '+d.intelLabel+'  v'+d.intelRelease : 'Intel · 绑核不可用';
  $('#intelBadge').textContent=!current?'未通过校验':different?'与本版不同':!d.installed?'待应用':d.guardRunning?'已匹配':'配置一致，守护未运行';
  $('#intelBadge').classList.toggle('changed',Boolean(different || !current));
  $('#intelCompare').textContent=current ? '当前配置：'+installed+'　｜　本版一键默认：'+current.ids.join(' ') : d.maskVerifyNote;
  if (d.gameRunning) {
    $('#intelCompare').textContent+=d.actualNumbers?.length
      ? '　｜　游戏实际：'+d.actualNumbers.join(' ')+(d.installed && d.actualMask!==d.installMask?'（与配置不同）':'')
      : '　｜　暂时无法读取游戏实际绑定';
  }
  select.replaceChildren();
  for (const c of choices) select.add(new Option((c.id===d.intelMode?'本版 · ':'')+c.label,c.id));
  select.value=d.intelMode || '';
  const preview=()=>{
    const c=choices.find(x=>x.id===select.value);
    $('#intelPreview').textContent=c ? '将勾选：'+c.ids.join(' ')+ '  ·  '+c.ids.length+' 线程'+(c.eCount?'，含 '+c.eCount+' 个小核线程':'，不含小核') : '不会覆盖旧配置，可在单独微调中恢复默认调度。';
    $('#bindOnly').disabled=!c;
    $('#releaseDefault').disabled=!c || c.id===d.intelMode;
    select.disabled=!c;
  };
  select.onchange=preview;
  $('#releaseDefault').onclick=()=>{ select.value=d.intelMode; preview(); };
  $('#bindOnly').onclick=()=>installCpu({key:d.preset},select.value);
  preview();
}
function presetMask(p) {
  if (p.key===DET?.preset) return DET.suggestMask;
  return 0;
}

function renderCpu() {
  const grid = $('#cpuGrid');
  grid.innerHTML = '';

  PRESETS.forEach((entry) => {
    let p=entry;
    const mine = DET && DET.preset === p.key;
    const recommended=DET?.intelChoices?.find(c=>c.id===DET.intelMode);
    if (p.key.startsWith('intel_')) {
      p={...p,bind:mine && recommended ? recommended.label : '按本机拓扑匹配',bindRange:mine && recommended ? recommended.ids.join(' ') : '全核'};
    }
    const installed = mine && DET.installed && DET.installMask===presetMask(p);

    const el = document.createElement('div');
    el.className = 'cpu-item' + (mine ? ' mine' : '') + (installed ? ' active' : '');
    el.innerHTML = `
      <div class="cpu-top">
        <span class="cpu-tag">${p.tag}</span>
        ${mine ? '<span class="mine-tag">你的处理器</span>' : ''}
      </div>
      <div class="cpu-name">${p.name}</div>
      <div class="cpu-sub">${p.sub}</div>
      <div class="cpu-bind">
        <span>${installed ? '<b>已安装</b>' : '绑定 <b>' + p.bind + '</b>' + (p.bindRange === '全核' ? '' : ' · ' + p.bindRange)}</span>
        <span class="cpu-go">${installed ? '重新安装 →' : '一键安装 →'}</span>
      </div>
    `;
    if (mine && DET.affinitySupported) el.onclick=()=>installCpu(p);
    else {
      el.classList.add('unavailable');
      el.querySelector('.cpu-go').textContent=mine?'不可用':'不匹配';
    }
    grid.appendChild(el);
  });
}

async function installCpu(p, mode=DET?.intelMode || p.key) {
  if (!DET || !DET.affinitySupported || p.key!==DET.preset) {log('已阻止安装：当前型号或拓扑不匹配','warn');return;}
  if (!DET.isAdmin) {
    if (confirm('仅更新绑核需要管理员权限。重启软件后重新选择方案并确认。')) {
      const result=await window.api.restartAdmin();
      if (result?.ok===false) log(result.message,'err');
    }
    return;
  }
  const pick=DET.intelChoices?.find(c=>c.id===mode);
  if (DET.vendor==='Intel' && (!pick || !DET.maskVerified)) {log('已阻止安装：拓扑校验失败','err');return;}
  const details=pick ? pick.label+'\n勾选：'+pick.ids.join(' ')+(pick.eCount?'（含小核）':'') : DET.suggestBindDesc;
  if (!confirm('仅更新 PUBG 绑核？\n\n'+details+'\n\n更新登录守护，不改电源、显卡或键鼠。下次点击一键智能优化会重新采用本版默认。')) return;
  setBusy(true,'正在复核 CPU 拓扑并更新守护…');
  try {
    const result=await window.api.cpuInstall(mode);
    logSteps(result.steps);
    log(result.ok?'已更新，下一次启动 PUBG 时应用':result.message,result.ok?'ok':'err');
    await refresh();
  } catch(e) { log(e.message,'err'); }
  finally { setBusy(false); }
}

async function restoreCpu() {
  if (!confirm('确认恢复默认调度？\n\n会删除开机自启任务并还原相关设置。')) return;
  setBusy(true, '正在恢复…');
  const r = await window.api.cpuUninstall();
  setBusy(false);
  logSteps(r.steps);
  log(r.ok ? '已恢复默认调度' : '恢复失败：' + r.message, r.ok ? 'ok' : 'err');
  if (r.ok) await refresh();
}

async function updateInstallState() {
  const el = $('#installState');
  const hint = $('#cpuFootHint');
  const on = DET && DET.installed && DET.installMask > 0;
  if (on) {
    el.textContent = `已安装 · 掩码 ${DET.installMask}`;
    el.classList.add('ok');
    if (hint) hint.textContent = `已安装：${DET.installTitle || '自定义预设'}（掩码 ${DET.installMask}），开游戏自动绑定`;
  } else {
    el.textContent = '尚未安装';
    el.classList.remove('ok');
    if (hint) hint.textContent = '换处理器、或者想撤掉，都点右边这个';
  }
}

/* ---------------- 系统优化 ---------------- */
function renderSys() {
  const box = $('#sysChecks');
  box.innerHTML = '';
  SYS_ITEMS.forEach((it) => {
    const label = document.createElement('label');
    label.className = 'check';
    const defaultOn = Object.hasOwn(profileInfo,it.id) || it.id === 'usbpower';
    label.innerHTML = `<input type="checkbox" value="${it.id}" ${defaultOn ? 'checked' : ''}><span title="${it.note}">${it.label}</span>`;
    box.appendChild(label);
  });
  renderPowerPlan();
}

async function runSysOpt() {
  const items = [...document.querySelectorAll('#sysChecks input:checked')].map((i) => i.value);
  if (!items.length) { log('没有勾选任何项目', 'warn'); return; }
  if (!confirm(`确认执行 ${items.length} 项系统优化？\n\n部分项目需要重启才彻底生效，恢复范围以有效备份为准。\n\n将执行：${SYS_ITEMS.filter(x => items.includes(x.id)).map(x => x.label).join("、")}。`)) return;

  setBusy(true, '正在优化系统…');
  log(`开始系统优化（${items.length} 项）`, 'info');
  const r = await window.api.systemOpt(items);
  setBusy(false);
  logSteps(r.steps);
  await loadDashboard();
  log(r.ok ? '系统优化完成，建议重启一次' : '优化失败：' + r.message, r.ok ? 'ok' : 'err');
}

async function runSysRestore() {
  if (!confirm('确认还原键鼠、游戏模式、后台录制、系统及电源设置？\n\n会按安装前记录的原始值恢复。')) return;
  setBusy(true, '正在还原…');
  const r = await window.api.systemRestore();
  setBusy(false);
  logSteps(r.steps);
  await loadDashboard();
  log(r.ok ? '已还原系统设置，建议重启' : '还原失败：' + r.message, r.ok ? 'ok' : 'err');
}

async function runPowerPlan() {
  const p = powerPlanInfo();
  if (!p) { log('CPU 厂商未识别，已跳过电源计划', 'warn'); return; }
  const tip = p.dual
    ? 'AMD 双 CCD：切换到「平衡」，并写入 生效的异类策略=4、短运行线程=所有处理器、线程调度=所有处理器。\n\n继续？'
    : `${p.vendor}：切换到「${p.scheme}」，并写入三项异类调度策略。\n\n继续？`;
  if (!confirm(tip)) return;

  setBusy(true, '正在设置电源计划…');
  log('第 4 步 · 电源计划', 'info');
  const r = await window.api.powerPlan();
  setBusy(false);
  logSteps(r.steps);
  log(r.ok ? '电源计划已设置并回读确认' : '电源计划失败：' + r.message, r.ok ? 'ok' : 'err');
}

/* ---------------- 画质 / DLSS 指南 ---------------- */
function gpuStr() {
  return ((DET && DET.gpus) || []).join(' ');
}

function isRtx20() {
  const s = gpuStr();
  return /RTX\s*20\d{2}/i.test(s) && !/RTX\s*(50|40|30)\d{2}/i.test(s);
}

function detectGen(gpus) {
  const s = (gpus || []).join(' ');
  const m = s.match(/RTX\s*(50|40|30)\d{2}/i);
  if (m) return m[1];
  if (/RTX\s*20\d{2}/i.test(s)) return '30'; // 20 系按 30 系那栏看
  return '';
}

function renderQChips() {
  const box = $('#qChips');
  box.innerHTML = Q_CHIPS.map((c) =>
    `<div class="q-chip${c.hi ? ' hi' : ''}" title="${c.tip}"><span>${c.k}</span><b>${c.v}</b></div>`
  ).join('');
}

function renderQuick() {
  const box = $('#quick');
  if (!box) return;
  box.innerHTML = QUICK.map((q) => `
    <div class="quick-row${q.gen === gpuGen ? ' on' : ''}" data-gen="${q.gen}">
      <span class="q-gen">${q.label}</span>
      <span class="q-pick">${q.pick.map((p) => `<b>${p[0]}</b> ${p[1]}`).join(' &nbsp;·&nbsp; ')}</span>
      <span class="q-mdl">${q.mdl}</span>
    </div>`).join('');
}

function renderGpuGuide() {
  const g = GPU_GUIDE[gpuGen];
  document.querySelectorAll('.gpu-tab').forEach((t) => {
    t.classList.toggle('on', t.dataset.gen === gpuGen);
  });
  renderQuick();

  const notes = [];
  if (gpuGen === '30' && isRtx20()) {
    notes.push('你是 20 系：Tensor 比 30 系还弱一档，2K 直接从「质量」起步，不够再退「平衡」，模型老老实实 CNN。');
  }
  if (DET && !/RTX/i.test(gpuStr())) {
    notes.push('你的显卡不是 RTX：游戏里「分辨率缩放方式」只能选 AMD FSR，照这一栏的分辨率建议换成同档位 FSR 就行。');
  }

  $('#gpuBody').innerHTML = `
    <div class="gpu-lead"><b>${g.title}</b><p>${g.lead}</p></div>
    <div class="res-grid">
      ${g.tiers.map((t) => `
        <div class="res-item">
          <div class="res-top">
            <span class="res-name">${t.res}</span>
            <span class="res-badge${t.hot ? ' hot' : ''}">${t.badge}</span>
          </div>
          <div class="res-val">${t.val}${t.alt ? `<small>${t.alt}</small>` : ''}</div>
          <p>${t.why}</p>
        </div>`).join('')}
    </div>
    <div class="model-row">
      <span class="model-k">模型</span>
      <b class="model-v">${g.model.v}</b>
      <span class="model-why">${g.model.why}</span>
    </div>
    <div class="gpu-warn"><em>※</em><span>${g.warn}</span></div>
    ${notes.map((n) => `<div class="gpu-warn"><em>※</em><span>${n}</span></div>`).join('')}`;
}

function tagMyGpu() {
  const gen = detectGen(DET && DET.gpus);
  document.querySelectorAll('.gpu-tab').forEach((t) => {
    const old = t.querySelector('.yours');
    if (old) old.remove();
    if (gen && t.dataset.gen === gen) {
      const s = document.createElement('span');
      s.className = 'yours';
      s.textContent = isRtx20() ? '20 系看这栏' : '你的显卡';
      t.appendChild(s);
    }
  });
}

/* ---------------- N 卡 ---------------- */
async function runNv(action) {
  const names = { perf: 'N 卡性能优化', gsync: '开启 G-SYNC', restore: '还原显卡配置' };
  if (!confirm(`确认执行「${names[action]}」？`)) return;
  setBusy(true, '正在写入显卡配置…');
  log(`执行：${names[action]}`, 'info');
  const r = await window.api.nvidia(action);
  setBusy(false);
  logSteps(r.steps);
  log(r.ok ? r.message : '失败：' + r.message, r.ok ? 'ok' : 'err');
}

/* ---------------- 一键智能优化 ---------------- */
let autoRunning = false;
async function runAutoOptimize() {
  if (autoRunning) return;
  if (!DET || !DET.cpuName) { log('尚未完成硬件识别，请稍后重试', 'err'); return; }
  if (!DET.isAdmin) {
    if (confirm('这一步要改系统设置，需要管理员权限。\n\n点「确定」现在就以管理员身份重启，点「取消」先只看看界面。')) {
      const r = await window.api.restartAdmin();
      if (r && r.ok === false) {
        log('提权没成功：' + (r.message || '系统没有弹出管理员确认框') +
            '　→ 可以关掉软件，右键 exe 选「以管理员身份运行」', 'err');
      }
    } else {
      log('已取消：没有管理员权限，优化项不会执行', 'err');
    }
    return;
  }
  const plan = powerPlanInfo();
  const planLine = plan
    ? `④ 电源计划：切到「${plan.scheme}」+ 三项异类策略（回读确认）`
    : '④ 电源计划：CPU 厂商未识别，自动跳过';
  if (!confirm(`将根据当前硬件自动完成：\n\n① ${DET.affinitySupported ? DET.suggestBindDesc+'（安装登录守护）' : '跳过绑核，不撤销已有守护'}\n② NVIDIA 全局性能配置（如适用，影响其他游戏）\n③ 鼠标关闭加速，指针 6/11；键盘长按重复最快；开启游戏模式并关闭后台录制。四项均可独立恢复\n${planLine}。关闭当前方案插电时 USB 选择性暂停，可能增加功耗，可单独恢复。\n\n恢复范围以有效备份为准。性能变化请在相同场景下测试。\n\n是否继续？`)) return;
  autoRunning = true;
  const btn = $('#btnAutoOptimize');
  if (btn) btn.disabled = true;
  setBusy(true, '正在识别硬件并应用专属优化…');
  log('开始 OC BRO 智能优化流程', 'info');
  try {
    const r = await window.api.autoOptimize();
    logSteps(r.steps);
    log(r.ok ? r.message : (r.message || '优化部分完成，请检查失败项目'), r.ok ? 'ok' : 'warn');
    if (r.detected) log(`策略匹配：${r.detected.vendor} / ${r.detected.ccdType || '未知拓扑'} / ${r.detected.cpuName}`, 'info');
    await refresh();
  } catch (e) {
    log('一键优化异常：' + (e.message || e), 'err');
  } finally {
    setBusy(false);
    autoRunning = false;
    if (btn) btn.disabled = false;
  }
}

async function runRestoreAll() {
  if (!confirm('恢复键鼠、游戏模式、后台录制、CPU 调度、系统、电源和 NVIDIA 设置？不会改动 PUBG 配置文件。')) return;
  setBusy(true, '正在恢复优化前设置…');
  log('开始一键恢复', 'info');
  try {
    const r = await window.api.restoreAll();
    logSteps(r.steps);
    log(r.message, r.ok ? 'ok' : 'err');
    await refresh();
  } catch (e) { log('一键恢复异常：' + (e.message || e), 'err'); }
  finally { setBusy(false); }
}

/* ---------------- 刷新 ---------------- */
async function refresh() {
  const d = await window.api.detect();
  DET = d;
  showIntel(d);
  await loadDashboard();
  if (!d?.cpuName) return;
  renderCpu();
  tagMyGpu();
  renderGpuGuide();
  updateInstallState();
}

/* ---------------- 单独微调：默认收起，要用再点开 ---------------- */
const advCard = $('#sec-adv');
const advBody = $('#advBody');
const advBadge = $('#advBadge');

function setAdv(open) {
  if (!advCard || !advBody) return;
  advBody.hidden = !open;
  advCard.classList.toggle('is-open', open);
  if (advBadge) advBadge.textContent = open ? '收起' : '点开';
}

if ($('#advToggle')) $('#advToggle').onclick = () => setAdv(advBody.hidden);

/* ---------------- 跳转导航 ---------------- */
const mainEl = $('#main');
const stepBtns = [...document.querySelectorAll('.step')];

function goSec(id) {
  if (id === 'sec-adv') setAdv(true);
  if (id === 'heroTop') {
    mainEl.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  const el = document.getElementById(id);
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function syncStep() {
  let cur = mainEl.scrollTop < 24 ? 'heroTop' : 'sec-adv';
  const top = mainEl.getBoundingClientRect().top;
  document.querySelectorAll('.col-main > .card').forEach((c) => {
    const r = c.getBoundingClientRect();
    if (mainEl.scrollTop >= 24 && r.top - top <= 100) cur = c.id;
  });
  stepBtns.forEach((s) => s.classList.toggle('on', s.dataset.go === cur));
}

stepBtns.forEach((b) => { b.onclick = () => goSec(b.dataset.go); });
mainEl.addEventListener('scroll', syncStep, { passive: true });

/* ---------------- 二维码（超频调试 · 扫码联系） ---------------- */
async function copyQr(btn, which) {
  const r = await window.api.qrCopy(which);
  if (r.ok) {
    log(which === 'anke'
      ? '安可灵敏度调试二维码已复制，去微信聊天框 Ctrl+V 直接发，或用微信「扫一扫 → 相册」识别'
      : '二维码已复制，去微信聊天框 Ctrl+V 直接发', 'ok');
    if (btn) {
      const t = btn.textContent;
      btn.textContent = '已复制 ✓';
      setTimeout(() => { btn.textContent = t; }, 1600);
    }
  } else {
    log('复制二维码失败：' + (r.message || '未知原因'), 'err');
  }
}

/* ---------------- 打赏弹层 ---------------- */
const donateModal = $('#donateModal');
const WX_ID = 'OCBRO1';

function openDonate() {
  donateModal.classList.add('on');
}

function closeDonate() {
  donateModal.classList.remove('on');
}

$('#btnDonate').onclick = openDonate;
$('#btnDonateClose').onclick = closeDonate;
donateModal.addEventListener('click', (e) => {
  if (e.target.dataset.close) closeDonate();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeDonate();
});

// 打赏图缺失时（例如自己重新打包忘了放图）优雅降级成外部打开
const donateImg = $('#donateImg');
if (donateImg) {
  donateImg.onerror = () => {
    donateImg.style.display = 'none';
    const tip = donateImg.parentElement.querySelector('.modal-tip');
    if (tip) tip.innerHTML = '赞赏码图片缺失，可点击下方按钮用图片查看器打开';
    if (!document.getElementById('btnDonateFallback')) {
      const b = document.createElement('button');
      b.id = 'btnDonateFallback';
      b.className = 'btn ghost small full';
      b.textContent = '打开赞赏码';
      b.onclick = async () => {
        const r = await window.api.donateOpen();
        if (!r.ok) log(r.message, 'warn');
      };
      donateImg.parentElement.appendChild(b);
    }
  };
}

/* ---------------- 公告弹窗（弹一个月，到期自动停） ----------------
   改公告只改 NOTICES 数组：
   id       唯一标识，换内容想让人重看就换新 id
   startAt  生效时间；endAt 到期时间（到点自动停弹，不用改代码）
   时间一律写带 +08:00 的北京时间；留空字符串 = 不限制
--------------------------------------------------------------- */
const NOTICES = [
  {
    id: 'pubg-stutter-20261206',
    badge: '重要提醒',
    date: '2026-12-06',
    title: 'PUBG 出现「三步一卡顿」时如何对比测试',
    startAt: '2026-12-06T00:00:00+08:00',
    endAt: '2027-01-06T00:00:00+08:00',
    paragraphs: [
      '近期 PUBG 更新后，不少兄弟反馈进游戏<b>走三步就卡一下</b>、帧数忽高忽低。卡顿原因因机器而异，先记录同一场景的帧时间。'
    ],
    bullets: [
      '打开软件点顶部「<b>一键智能优化</b>」，会按当前 CPU 重新匹配绑核、电源计划和系统优化项',
      '「<b>关闭快速启动</b>」为单独可选项，一键优化不会自动关闭此功能',
      '优化完<b>重启一次</b>再进游戏，用同一个场景对比平均帧和 1% low'
    ],
    tip: '一键恢复仅覆盖<b>已备份</b>的受支持设置。',
    paragraphsEnd: [],
    okText: '知道了',
    footnote: '本条提醒显示至 2027 年 1 月 6 日，到期自动隐藏入口。'
  }
];

const noticeModal = $('#noticeModal');

// 公告富文本：只放行 <b>，其余一律转义，避免公告里夹带脚本
function ntSafe(t) {
  return String(t == null ? '' : t)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/&lt;b&gt;/g, '<b>').replace(/&lt;\/b&gt;/g, '</b>');
}

function noticeLive(n, now) {
  const s = Date.parse(n.startAt || '');
  const e = Date.parse(n.endAt || '');
  if (!Number.isNaN(s) && now < s) return false;   // 还没到上线时间
  if (!Number.isNaN(e) && now >= e) return false;  // 到期，自动停弹
  return true;
}

function fillNotice(n) {
  const set = (id, text) => { const el = $(id); if (el) el.textContent = text || ''; };
  set('#ntBadge', n.badge || '重要提醒');
  set('#ntDate', n.date || '');
  set('#ntTitle', n.title || '');
  set('#ntFootnote', n.footnote || '');
  const okBtn = $('#btnNoticeOk');
  if (okBtn) okBtn.textContent = n.okText || '知道了';
  const fillParas = (id, arr) => {
    const box = $(id);
    if (!box) return;
    box.innerHTML = '';
    (arr || []).forEach((t) => {
      const p = document.createElement('p');
      p.innerHTML = ntSafe(t);
      box.appendChild(p);
    });
  };
  fillParas('#ntParas', n.paragraphs);
  fillParas('#ntParasEnd', n.paragraphsEnd);
  const ul = $('#ntBullets');
  if (ul) {
    ul.innerHTML = '';
    (n.bullets || []).forEach((t) => {
      const li = document.createElement('li');
      li.innerHTML = ntSafe(t);
      ul.appendChild(li);
    });
    ul.style.display = (n.bullets && n.bullets.length) ? '' : 'none';
  }
  // tip 里有 <b>，必须走富文本清洗，不能用 textContent（否则标签会原样显示出来）
  const tip = $('#ntTip');
  if (tip) {
    tip.innerHTML = ntSafe(n.tip || '');
    tip.style.display = n.tip ? '' : 'none';
  }
}

function closeNotice() {
  if (noticeModal) noticeModal.classList.remove('on');
}

function initNotice() {
  if (!noticeModal) return;
  const now = Date.now();
  const n = NOTICES.find((x) => x && x.id && noticeLive(x, now));
  if (!n) return;   // 全部过期：界面上零残留
  const entry = $('#noticeEntry');
  if (!entry) return;
  entry.hidden = false;
  entry.onclick = () => {
    if (!noticeLive(n, Date.now())) { entry.hidden = true; return; }
    fillNotice(n);
    noticeModal.classList.add('on');
  };
}

if (noticeModal) {
  const okBtn = $('#btnNoticeOk');
  if (okBtn) okBtn.onclick = closeNotice;
  const xBtn = $('#btnNoticeClose');
  if (xBtn) xBtn.onclick = closeNotice;
  noticeModal.addEventListener('click', (e) => {
    if (e.target.dataset.close) closeNotice();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && noticeModal.classList.contains('on')) closeNotice();
  });
}

/* ---------------- 微信号复制 ---------------- */
async function copyWx(btn) {
  const r = await window.api.copyText(WX_ID);
  if (r.ok) {
    log(`微信号 ${WX_ID} 已复制，去微信「添加朋友」里粘贴搜索`, 'ok');
    const t = btn ? btn.textContent : '';
    if (btn) {
      btn.textContent = '已复制 ✓';
      setTimeout(() => { btn.textContent = t; }, 1500);
    }
  } else {
    log('复制失败，请手动输入 ' + WX_ID, 'warn');
  }
}

$('#btnCopyWx').onclick = (e) => copyWx(e.currentTarget);
$('#wxId2').onclick = () => copyWx(null);

/* ---------------- 启动项复制 ---------------- */
const LAUNCH_RES = '-ResX=1440 -ResY=1080';
async function copyLaunch(btn) {
  const r = await window.api.copyText(LAUNCH_RES);
  if (r.ok) {
    log('启动项已复制：' + LAUNCH_RES + '　→ Steam 库右键吃鸡 → 属性 → 常规 → 启动选项里粘贴', 'ok');
    if (btn) {
      const t = btn.textContent;
      btn.textContent = '已复制 ✓';
      setTimeout(() => { btn.textContent = t; }, 1500);
    }
  } else {
    log('复制失败，请手动输入 ' + LAUNCH_RES, 'warn');
  }
}
if ($('#btnCopyRes')) $('#btnCopyRes').onclick = (e) => copyLaunch(e.currentTarget);

/* ---------------- 绑定事件 ---------------- */
$('#btnCpuRestore').onclick = restoreCpu;
$('#btnAutoOptimize').onclick = runAutoOptimize;
$('#btnRestoreAll').onclick = runRestoreAll;
$('#btnSysOpt').onclick = runSysOpt;
$('#btnSysRestore').onclick = runSysRestore;
if ($('#btnPowerPlan')) $('#btnPowerPlan').onclick = runPowerPlan;
$('#btnOpenLog').onclick = () => window.api.openFolder('log');
document.querySelectorAll('.gpu-tab').forEach((t) => {
  t.onclick = () => { gpuGen = t.dataset.gen; renderGpuGuide(); };
});
$('#quick').onclick = (e) => {
  const row = e.target.closest('.quick-row');
  if (!row) return;
  gpuGen = row.dataset.gen;
  renderGpuGuide();
  document.getElementById('gpuBody').scrollIntoView({ behavior: 'smooth', block: 'center' });
};
$('#btnPubgCfg').onclick = async () => {
  const r = await window.api.openFolder('pubgcfg');
  if (r.ok) log('已打开吃鸡配置目录', 'ok');
  else log(r.message || '打不开吃鸡配置目录', 'warn');
};
$('#btnCopyQr').onclick = (e) => copyQr(e.currentTarget);
$('#btnCopyQr2').onclick = (e) => copyQr(e.currentTarget);
$('#btnOpenQr').onclick = async () => {
  const r = await window.api.qrOpen();
  if (!r.ok) log('打开二维码失败：' + (r.message || '未知原因'), 'err');
};

// 灵敏度调试 · 抖音安可
if ($('#btnCopyAnke')) $('#btnCopyAnke').onclick = (e) => copyQr(e.currentTarget, 'anke');
if ($('#btnOpenAnke')) $('#btnOpenAnke').onclick = async () => {
  const r = await window.api.qrOpen('anke');
  if (!r.ok) log('打开二维码失败：' + (r.message || '未知原因'), 'err');
};
document.querySelectorAll('[data-nv]').forEach((b) => {
  b.onclick = () => runNv(b.dataset.nv);
});

boot();
initNotice();

/* ---------------- 软件更新 ---------------- */
const updModal = $('#updModal');
const UPD_PAGE = 'https://gitee.com/ocbro1/ocbro-gaming-optimizer/releases';
let updLatest = null;
let updBusy = false;

function openUpd() { updModal.classList.add('on'); }
function closeUpd() { if (!updBusy) updModal.classList.remove('on'); }

function setUpdMsg(text, cls) {
  const el = $('#updMsg');
  if (!el) return;
  el.textContent = text;
  el.className = 'upd-msg' + (cls ? ' ' + cls : '');
}

function showProg(on) {
  const p = $('#updProg');
  if (!p) return;
  p.classList.toggle('on', !!on);
  if (!on) { $('#updBar').style.width = '0%'; $('#updPct').textContent = '0%'; }
}

function setProg(pct) {
  const v = Math.max(0, Math.min(100, Math.round(pct || 0)));
  $('#updBar').style.width = v + '%';
  $('#updPct').textContent = v + '%';
}

async function checkUpdate(manual) {
  if (updBusy) return;
  $('#btnUpdGo').disabled = true;
  $('#updNew').textContent = '—';
  $('#updNew').classList.add('empty');
  $('#updNotes').innerHTML = '';
  $('#updNotes').style.display = 'none';
  showProg(false);
  if (manual) setUpdMsg('正在检查更新…', '');

  let r;
  try {
    r = await window.api.updateCheck();
  } catch (e) {
    setUpdMsg('检查失败：' + e.message, 'err');
    return;
  }

  if (!r || !r.ok) {
    $('#updTitle').textContent = '检查更新';
    setUpdMsg('检查失败：' + ((r && r.message) || '网络不通'), 'err');
    return;
  }

  if (r.current) $('#updCur').textContent = 'v' + r.current;

  if (!r.hasUpdate) {
    $('#updTitle').textContent = '检查更新';
    $('#updNew').textContent = '已是最新';
    setUpdMsg('当前 v' + r.current + ' 就是最新版本，不用更新', 'ok');
    return;
  }

  $('#updTitle').textContent = '发现新版本';
  updLatest = r.latest;
  $('#updNew').textContent = 'v' + r.latest.version;
  $('#updNew').classList.remove('empty');

  const ul = $('#updNotes');
  ul.innerHTML = '';
  const notes = r.latest.notes || [];
  notes.forEach((t) => {
    const li = document.createElement('li');
    li.textContent = t;
    ul.appendChild(li);
  });
  ul.style.display = notes.length ? '' : 'none';

  const mb = r.latest.size ? (r.latest.size / 1048576).toFixed(1) + ' MB · ' : '';
  setUpdMsg('新版本 v' + r.latest.version + ' 　' + mb + '点右边按钮一键升级', 'ok');
  $('#btnUpdGo').disabled = false;
}

async function startUpdate() {
  if (!updLatest || updBusy) return;
  const btn = $('#btnUpdGo');
  updBusy = true;
  btn.disabled = true;
  btn.textContent = '更新中…';
  $('#btnUpdClose').disabled = true;
  showProg(true);
  setProg(0);
  setUpdMsg('开始下载…', '');

  let r;
  try {
    r = await window.api.updateDownload(updLatest);
  } catch (e) {
    r = { ok: false, message: e.message };
  }

  if (!r || !r.ok) {
    showProg(false);
    updBusy = false;
    btn.disabled = false;
    btn.textContent = '立即更新';
    $('#btnUpdClose').disabled = false;
    setUpdMsg('下载失败：' + ((r && r.message) || '未知原因'), 'err');
    return;
  }

  setProg(100);
  setUpdMsg('下载完成，正在重启并替换文件…', 'ok');

  let a;
  try {
    a = await window.api.updateApply(r.file);
  } catch (e) {
    a = { ok: false, message: e.message };
  }

  if (!a || !a.ok) {
    showProg(false);
    updBusy = false;
    btn.disabled = false;
    btn.textContent = '立即更新';
    $('#btnUpdClose').disabled = false;
    setUpdMsg((a && a.message) || '更新失败，请到发布页手动下载', 'err');
  }
  // 成功时主进程会在 0.6 秒后退出并重启，这里不用再做事
}

window.api.onUpdateProgress((d) => {
  if (!d || updBusy === false && d.phase === 'download' && !updModal.classList.contains('on')) return;
  if (d.phase === 'download') {
    showProg(true);
    setProg(d.percent || 0);
    setUpdMsg('正在下载… ' + (d.percent || 0) + '%　' + (d.host || ''), '');
  } else if (d.phase === 'verify') {
    setUpdMsg('正在校验文件完整性…', '');
  } else if (d.phase === 'done') {
    setProg(100);
  } else if (d.phase === 'error') {
    showProg(false);
  }
});

window.api.onUpdateAvailable((latest) => {
  if (!latest || !latest.version) return;
  updLatest = latest;
  const v = $('#ver');
  if (v) {
    v.classList.add('has-upd');
    v.title = '发现新版本 v' + latest.version + '，点击查看';
  }
  log('发现新版本 v' + latest.version + '，点标题栏版本号可一键更新', 'ok');

  // 同一个版本只在首次启动时自动弹一次，之后靠徽章提示
  const key = 'ocbro-upd-shown-' + latest.version;
  let shown = '';
  try { shown = localStorage.getItem(key) || ''; } catch (e) { }
  if (!shown) {
    try { localStorage.setItem(key, '1'); } catch (e) { }
    setTimeout(() => {
      if (updModal.classList.contains('on')) return;
      // 公告弹窗开着的时候不抢戏：公告是用户必须先看到的那条
      if (noticeModal && noticeModal.classList.contains('on')) return;
      openUpd();
      checkUpdate(false);
    }, 2400);
  }
});

if ($('#ver')) {
  $('#ver').onclick = () => {
    openUpd();
    checkUpdate(true);
  };
}
if ($('#btnUpdClose')) $('#btnUpdClose').onclick = closeUpd;
if ($('#btnUpdGo')) $('#btnUpdGo').onclick = startUpdate;
if ($('#btnUpdPage')) $('#btnUpdPage').onclick = () => window.api.updateOpenPage(UPD_PAGE);
if (updModal) {
  updModal.addEventListener('click', (e) => {
    if (e.target.dataset.close) closeUpd();
  });
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && updModal && updModal.classList.contains('on')) closeUpd();
});
window.api.version().then((v) => {
  const el = $('#updCur');
  if (el) el.textContent = 'v' + v;
}).catch(() => {});

for (const id of ['qrBox','ankeQrBox']) {
  const box = document.getElementById(id);
  const img = box?.querySelector('img');
  if (!img) continue;
  const missing = () => { img.hidden = true; box.classList.add('empty'); };
  img.addEventListener('error', missing);
  if (img.complete && !img.naturalWidth) missing();
}
