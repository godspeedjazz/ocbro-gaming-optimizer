const {test}=require('node:test');
const assert=require('node:assert/strict');
const {plan,manifest}=require('../tools/release');
const previous={version:'1.10.0'};
test('按机型独立换版、下月切回，拒绝旧版与无效模式',()=>{
  const a=plan(previous,'1.10.1','PUBG A',['range','odd','even']);
  assert.deepEqual(Object.values(a.groups),['range','odd','even']);
  const b=plan(a,'1.11.0','PUBG B',['odd']);
  assert.deepEqual(Object.values(b.groups),['odd','odd','odd']);
  for(const v of ['1.10.0','1.9.9','x','01.11.0'])assert.throws(()=>plan(previous,v,'test',['odd']));
  assert.throws(()=>plan(previous,'1.11.0','test',['invalid']));
  assert.throws(()=>manifest(b,'other.exe'));
});
