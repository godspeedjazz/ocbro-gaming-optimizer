'use strict';
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const test=require('node:test');
const assert=require('node:assert/strict');
function flow(extra={}) {
  const handlers={},calls=[];
  const hardware={cpuName:'test',vendor:'Intel',isAdmin:true,gameRunning:false,isNvidia:true,affinitySupported:true,suggestMask:2730,maskVerified:true,intelRelease:'1.10.0',intelMode:'odd',intelChoices:[{id:'odd',mask:2730,label:'odd'},{id:'range',mask:4094,label:'range'}],...extra};
  const context={
    __dirname:path.join(__dirname,'..'),process:{env:{},argv:[],on(){}},
    require(name) {
      if(name==='electron')return {app:{getVersion:()=>'1.10.0',requestSingleInstanceLock:()=>true,on(){},whenReady:()=>new Promise(()=>{})},ipcMain:{handle:(key,h)=>{handlers[key]=h;}}};
      if(name==='fs')return {existsSync:()=>false,mkdirSync(){},appendFileSync(){}};
      if(name==='./updater'||name==='./pubg')return {};
      return require(name);
    },
    mock:async(script,args)=>{
      calls.push([script,Array.from(args)]);
      return script==='detect.ps1'?hardware:{ok:true,steps:[{ok:true,text:script}]};
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'..','main.js'),'utf8')+
    '\nrunPS=mock; win={isDestroyed:()=>false,webContents:{mainFrame:{}}};this.event={sender:win.webContents,senderFrame:win.webContents.mainFrame};',context);
  return {calls,invoke:(name,payload)=>handlers[name](context.event,payload)};
}
test('实际主进程路由先优化键鼠和游戏，再切换电源并处理插电 USB',async()=>{
  const h=flow();
  assert.ok((await h.invoke('auto-optimize')).ok);
  assert.deepEqual(h.calls.map(c=>c[0]),['detect.ps1','cpu_install.ps1','nvidia.ps1','profile_action.ps1','power_plan.ps1','profile_action.ps1']);
  assert.deepEqual(h.calls[3][1],['-Action','apply','-Items','mouse,keyboard,gamemode,gamebar']);
  assert.deepEqual(h.calls[5][1],['-Action','apply','-Items','usbpower']);
});
test('游戏运行时或未提权时一键优化不写入',async()=>{
  for (const data of [{gameRunning:true},{isAdmin:false}]) {
    const h=flow(data);
    assert.equal((await h.invoke('auto-optimize')).ok,false);
    assert.equal(h.calls.length,1);
  }
});
test('单项恢复隔离及非法项目拦截',async()=>{
  const h=flow();
  for (const key of ['keyboard','mouse','usbpower','gamebar','gamemode']) {
    assert.ok((await h.invoke('profile',{key,action:'restore'})).ok);
    assert.deepEqual(h.calls.pop(),['profile_action.ps1',['-Action','restore','-Items',key]]);
  }
  assert.equal((await h.invoke('profile',{key:'mouse,keyboard',action:'apply'})).ok,false);
  assert.equal(h.calls.length,0);
});
test('全部恢复包含五项，即使没有旧版系统备份',async()=>{
  const h=flow();
  assert.ok((await h.invoke('restore-all')).ok);
  assert.deepEqual(h.calls[1],['profile_action.ps1',['-Action','restore','-Items','mouse,keyboard,gamemode,gamebar,usbpower']]);
});

test('仅更新绑核只运行检测和 CPU 安装，拒绝非白名单方案',async()=>{
  const h=flow();
  assert.ok((await h.invoke('cpu-install',{mode:'range',mask:1})).ok);
  assert.deepEqual(h.calls.map(c=>c[0]),['detect.ps1','cpu_install.ps1']);
  assert.equal(h.calls[1][1][1],'4094');
  assert.equal((await h.invoke('cpu-install',{mode:'other'})).ok,false);
  assert.equal(h.calls.length,3);
});
test('换版后一键跟随新的默认方案',async()=>{
  const h=flow({intelMode:'range',suggestMask:4094,installed:true,installMask:2730});
  await h.invoke('auto-optimize');
  assert.equal(h.calls[1][1][1],'4094');
});
