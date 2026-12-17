'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const max = 4 * 1024 * 1024;

function readFile(file, limit = max) {
  const st = fs.lstatSync(file);
  if (!st.isFile() || st.size > limit || !st.size) throw Error('配置文件为空、过大或类型异常');
  return fs.readFileSync(file);
}
function replace(file, bytes) {
  const temp = file + '.' + crypto.randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temp, bytes, {flag:'wx',flush:true});
    if (!fs.readFileSync(temp).equals(bytes)) throw Error('临时文件校验失败');
    fs.renameSync(temp,file);
  } finally { try { fs.unlinkSync(temp); } catch {} }
}
function unpack(file) {
  const record = JSON.parse(readFile(file,max*2).toString('utf8'));
  const bytes = Buffer.from(record.data,'base64');
  if (!bytes.length || bytes.length>max || hash(bytes)!==record.hash || !Number.isFinite(record.time)) throw Error('PUBG 配置备份校验失败');
  return {...record,bytes};
}
function inspect(bytes) {
  const text = bytes.toString(bytes[0]===255 && bytes[1]===254?'utf16le':'utf8');
  const result = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(ResolutionSizeX|ResolutionSizeY|FrameRateLimit|bUseVSync|FullscreenMode)\s*=\s*(True|False|\d{1,6}(?:\.\d+)?)\s*$/i.exec(line);
    if (match) result[match[1].toLowerCase()] = match[2];
  }
  return result;
}
function pubg(local, action, running) {
  if (!local || !path.isAbsolute(local)) throw Error('未找到当前用户目录');
  const dir = path.join(local,'OCBro','pubg');
  const config = path.join(local,'TslGame','Saved','Config','WindowsNoEditor','GameUserSettings.ini');
  const snapshot = path.join(dir,'settings.json');
  const undo = path.join(dir,'before-restore.json');
  const available = fs.existsSync(config);
  if (action==='status') {
    const result = {available, saved:false, undo:false};
    try { if (available) result.settings = inspect(readFile(config)); } catch(e) { result.error=e.message; }
    for (const [name,file] of [['saved',snapshot],['undo',undo]]) {
      if (fs.existsSync(file)) {
        try { result[name]=unpack(file).time; } catch { result.error='配置备份损坏，无法还原'; }
      }
    }
    return result;
  }
  if (!['backup','restore','undo'].includes(action)) throw Error('未知操作');
  if (running!==false) throw Error('请完全退出 PUBG 后重试');
  if (!available) throw Error('尚未生成 GameUserSettings.ini');
  // Do not follow directory junctions for writes from an elevated process.
  for (const folder of [path.dirname(config),dir]) {
    let current=local;
    for (const part of path.relative(local,folder).split(path.sep)) {
      current=path.join(current,part);
      if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink()) throw Error('配置路径包含链接，未修改');
    }
  }
  fs.mkdirSync(dir,{recursive:true});
  const current=readFile(config);
  const record=Buffer.from(JSON.stringify({time:Date.now(),hash:hash(current),data:current.toString('base64')}));
  if (action==='backup') {
    replace(snapshot,record);
    unpack(snapshot);
    return '已备份 PUBG 本地设置';
  }
  const target=unpack(action==='restore'?snapshot:undo);
  if (target.bytes.equals(current)) return '配置已一致，未改动';
  if (action==='restore') {
    replace(undo,record);
    unpack(undo);
  }
  if (!readFile(config).equals(current)) throw Error('检测到配置变化，已停止');
  replace(config,target.bytes);
  if (!readFile(config).equals(target.bytes)) throw Error('配置回读失败，请检查本地文件');
  if (action==='undo') fs.unlinkSync(undo);
  return action==='restore'?'已还原 PUBG 本地设置，可撤销此次还原':'已撤销配置还原';
}
module.exports={pubg,inspect};
