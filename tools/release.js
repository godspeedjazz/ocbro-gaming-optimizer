'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {createInterface}=require('node:readline/promises');
const root=path.join(__dirname,'..');
const read=file=>JSON.parse(fs.readFileSync(path.join(root,file),'utf8'));
const save=(file,obj)=>fs.writeFileSync(path.join(root,file),JSON.stringify(obj,null,2)+'\n');
const groups=['intel_6p_odd','intel_12_8p_odd','intel_8p_odd'];
const names=['i5 13600 / 14600','12 代 i7 / i9','13、14 代 i7 / i9'];
const labels={odd:'仅 P 核奇数',range:'P 核 1 到最后一号，排除 0',even:'仅 P 核偶数',excludeOdd:'全部取消 P 核奇数，保留小核'};
function plan(previous,version,label,modes) {
  if(!/^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/.test(version) || version.split('.').some(n=>+n>65535)) throw Error('版本号格式应为 x.y.z');
  const a=previous.version.split('.').map(Number),b=version.split('.').map(Number);
  const i=b.findIndex((x,j)=>x!==a[j]);
  if(i<0 || b[i]<a[i]) throw Error('新版本号必须大于 '+previous.version);
  if(typeof label!=='string'||!label.trim()||label.length>50||/[\r\n]/.test(label)) throw Error('请填写 1 至 50 字的游戏更新标识');
  if(![1,3].includes(modes.length)||modes.some(m=>!Object.hasOwn(labels,m))) throw Error('请输入一个全局模式，或三个机型各自的模式');
  return {version,label:label.trim(),groups:Object.fromEntries(groups.map((g,j)=>[g,modes[j]||modes[0]]))};
}
function manifest(config,file) {
  const version=config.version;
  const base='https://gitee.com/ocbro1/ocbro-gaming-optimizer/releases';
  const filename='OCBro-Gaming-Optimizer-v'+version+'.exe';
  if(path.basename(file)!==filename) throw Error('文件名与发行版不一致');
  const bytes=fs.readFileSync(file);
  if(bytes.length<1024 || bytes.toString('ascii',0,2)!=='MZ') throw Error('EXE 无效');
  return {version,date:new Date().toISOString().slice(0,10),
    notes:[config.label,...groups.map((g,i)=>names[i]+' · '+labels[config.groups[g]]),'退出 PUBG，升级后点击「仅更新绑核」并确认。无需重做其他设置。'],
    size:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex').toUpperCase(),
    urls:[base+'/download/v'+version+'/'+filename,'https://abu520.fun/dl/'+filename],page:base+'/tag/v'+version};
}
function run(command,args) {
  const r=spawnSync(command,args,{cwd:root,stdio:'inherit'});
  if(r.error || r.status!==0) throw r.error || Error('构建或测试失败，未生成新清单');
}
async function main(args) {
  const previous=read('core/intel-release.json');
  const pkg=read('package.json'),lock=read('package-lock.json');
  if(!args.length) {
    const rl=createInterface({input:process.stdin,output:process.stdout});
    try {
      console.log('本机生成新版，不会上传。当前版本 '+pkg.version);
      const version=(await rl.question('新版本号（例如 1.10.1）> ')).trim();
      const label=await rl.question('PUBG 更新标识（例如 38.2 热修复）> ');
      const ids=Object.keys(labels);
      ids.forEach((id,i)=>console.log((i+1)+'  '+labels[id]));
      const modes=[];
      for(let i=0;i<groups.length;i++) {
        const v=(await rl.question(names[i]+' 输入编号，回车沿用 '+labels[previous.groups[groups[i]]]+' > ')).trim();
        modes.push(v?ids[Number(v)-1]:previous.groups[groups[i]]);
      }
      args=[version,label,...modes];
    } finally {rl.close();}
  }
  const config=plan(previous,args[0],args[1],args.slice(2));
  if(!fs.existsSync(path.join(root,'node_modules/electron-builder'))) throw Error('请先 npm ci');
  const files=['core/intel-release.json','package.json','package-lock.json'];
  const originals=files.map(f=>fs.readFileSync(path.join(root,f)));
  pkg.version=lock.version=lock.packages[''].version=config.version;
  const dest='dist/OCBro-Gaming-Optimizer-v'+config.version+'.exe';
  try {
    [config,pkg,lock].forEach((data,i)=>save(files[i],data));
    run(process.execPath,['tests/policy-static.test.js']);
    run(process.execPath,['--test',...fs.readdirSync(path.join(root,'tests')).filter(f=>f.endsWith('.test.js')&&!f.startsWith('policy-static')).map(f=>'tests/'+f)]);
    if(process.platform==='win32') {
      for(const file of ['backup','profiles','intel']) run('powershell.exe',['-NoProfile','-File','tests/'+file+'.test.ps1']);
    }
    run(process.execPath,[require.resolve('electron-builder/cli.js'),'--win','portable','--x64']);
    save('dist/latest.json',manifest(config,path.join(root,dest)));
    console.log('生成完成：'+dest+' 和 dist/latest.json。尚未上传。');
  } catch(error) {
    files.forEach((f,i)=>fs.writeFileSync(path.join(root,f),originals[i]));
    throw error;
  }
}
if(require.main===module) main(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={manifest,plan};
