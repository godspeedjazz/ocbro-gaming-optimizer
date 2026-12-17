const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {pubg,inspect}=require('../pubg');

function setup(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pubg-test-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const file=path.join(root,'TslGame','Saved','Config','WindowsNoEditor','GameUserSettings.ini');
  fs.mkdirSync(path.dirname(file),{recursive:true});
  return {root,file,call:(k,running=false)=>pubg(root,k,running)};
}
test('兼容 UTF16 和 UTF8 配置，只读取已知参数',()=>{
  for(const enc of ['utf8','utf16le']) {
    const data=Buffer.from('\ufeff[section]\r\nResolutionSizeX=1920\nResolutionSizeY=1080\nbUseVSync=False\nFrameRateLimit=144.0000\nName=ignored',enc);
    assert.deepEqual(inspect(data),{resolutionsizex:'1920',resolutionsizey:'1080',busevsync:'False',frameratelimit:'144.0000'});
  }
});
test('游戏运行、未知状态、文件缺失均拒绝修改',t=>{
  const {file,call}=setup(t);
  assert.equal(call('status').available,false);
  assert.throws(()=>call('backup'));
  fs.writeFileSync(file,'abc');
  for(const k of ['restore','undo','backup']) for(const r of [true,null]) assert.throws(()=>call(k,r));
  assert.throws(()=>call('../file'));
  assert.equal(fs.readFileSync(file,'utf8'),'abc');
});
test('手动备份、还原、撤销，保留文件原始字节',t=>{
  const {file,call}=setup(t);
  const orig=Buffer.from('\ufeff[section]\r\nResolutionSizeX=1920\r\n','utf16le');
  fs.writeFileSync(file,orig);
  call('backup');
  fs.writeFileSync(file,'other');
  call('restore');
  assert.deepEqual(fs.readFileSync(file),orig);
  assert.ok(call('status').undo);
  call('undo');
  assert.equal(fs.readFileSync(file,'utf8'),'other');
  assert.equal(call('status').undo,false);
});
test('损坏备份拒绝还原',t=>{
  const {file,root,call}=setup(t);
  fs.writeFileSync(file,'original');
  call('backup');
  fs.writeFileSync(path.join(root,'OCBro','pubg','settings.json'),'{"data":"YWJj","hash":"bad"}');
  assert.throws(()=>call('restore'));
  assert.equal(fs.readFileSync(file,'utf8'),'original');
});
