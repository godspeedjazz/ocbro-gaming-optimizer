'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { EventEmitter } = require('node:events');
const vm = require('node:vm');
const bytes = Buffer.from('test package');
const release = {
  version:'1.8.1', size:bytes.length, urls:['https://abu520.fun/dl/test.exe'],
  sha256:crypto.createHash('sha256').update(bytes).digest('hex')
};

function harness(t, manifest = release, body = bytes) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ocbro-test-'));
  t.after(() => fs.rmSync(root, {recursive:true,force:true}));
  const handlers = {}, requests = [];
  const electron = {
    app:{isPackaged:true, getVersion:()=>'1.8.0', getPath:()=>root},
    BrowserWindow:{getAllWindows:()=>[]}, shell:{openPath:async()=>{}}
  };
  const https = {get(url, opts, cb) {
    requests.push(url.href);
    const data = url.pathname.endsWith('.json') ? JSON.stringify(typeof manifest==='function'?manifest(url):manifest) : body;
    const res = Readable.from([Buffer.from(data)]);
    res.headers = {};
    res.statusCode = 200;
    if (body === 'redirect' && !url.pathname.endsWith('.json')) {
      res.statusCode = 302;
      res.headers.location = 'http://example.invalid';
    }
    queueMicrotask(()=>cb(res));
    return new EventEmitter();
  }};
  const module = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../updater.js'),'utf8'), {
    module, URL, structuredClone, process:{env:{OCBRO_MANIFEST:'https://example.invalid/latest.json'}},
    require:name=>({electron, https, child_process:{spawn(){throw Error('unexpected spawn')}}}[name] || require(name))
  });
  module.exports.register(()=>{},(k,f)=>{handlers[k]=f});
  return {requests, check:handlers['update-check'], download:(m=release)=>handlers['update-download']({},m),
    apply:file=>handlers['update-apply']({},{file}),root};
}

test('拒绝无校验、错误大小、异常版本和未知下载站点',async t=>{
  for(const patch of [{sha256:''},{size:0},{version:'../test'},{urls:['https://example.invalid/app']}]) {
    const h=harness(t,{...release,...patch});
    assert.equal((await h.check()).ok,false);
    assert.equal((await h.download()).ok,false);
  }
});
test('只使用主进程清单，拒绝任意路径，正式版忽略环境变量',async t=>{
  const h=harness(t);
  assert.equal((await h.download()).ok,false);
  assert.equal((await h.check()).hasUpdate,true);
  const d=await h.download({...release,urls:['https://example.invalid/']});
  assert.equal(d.ok,true,d.message);
  assert.deepEqual(h.requests,['https://abu520.fun/data/latest.json','https://gitee.com/ocbro1/ocbro-gaming-optimizer/raw/master/latest.json',release.urls[0]]);
  assert.equal((await h.apply('other.exe')).ok,false);
});
test('缓存重新校验，应用前复查，绿色版手动更新',async t=>{
  const h=harness(t);
  await h.check();
  const d=await h.download();
  assert.equal((await h.download()).cached,true);
  fs.writeFileSync(d.file, Buffer.alloc(bytes.length));
  assert.equal((await h.apply(d.file)).ok,false);
  assert.equal((await h.download()).cached,false);
  assert.equal((await h.apply(d.file)).manual,true);
});
for (const [label,body] of [['截断','x'],['超长',Buffer.alloc(100)],['哈希错误',Buffer.alloc(bytes.length)],['降级跳转','redirect']]) {
  test('拒绝'+label+'并清理临时文件', async t=>{
    const h=harness(t,release,body);
    await h.check();
    assert.equal((await h.download()).ok,false);
    assert.deepEqual(fs.readdirSync(path.join(h.root,'updates')),[]);
  });
}

test('首站清单过旧时自动选择更新的发布版本',async t=>{
  const h=harness(t,u=>u.hostname==='gitee.com'?release:{...release,version:'1.7.2'});
  const result=await h.check();
  assert.equal(result.latest.version,release.version);
  assert.ok(result.hasUpdate);
});
