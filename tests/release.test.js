const {test}=require('node:test');
const assert=require('node:assert/strict');
const {plan,manifest}=require('../tools/release');
const previous={version:'1.10.0'};
test('打包只需要新版号和更新说明',()=>{
  const b=plan(previous,'1.11.0','电源调度');
  assert.deepEqual(b,{version:'1.11.0',label:'电源调度'});
  for(const v of ['1.10.0','1.9.9','x','01.11.0'])assert.throws(()=>plan(previous,v,'test'));
  assert.throws(()=>plan(previous,'1.11.0',''));
  assert.throws(()=>manifest(b,'other.exe'));
});
