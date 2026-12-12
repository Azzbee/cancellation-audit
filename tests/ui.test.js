'use strict';
// Development only. Runtime has no dependencies.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM,VirtualConsole}=require('jsdom');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const readCSV=k=>read('demo/'+k+'.csv');
function boot(t){
  const files=[],logs=[],vc=new VirtualConsole();
  vc.on('jsdomError',e=>logs.push(e));
  const {window:w}=new JSDOM(read('Adam-Labs-Audit.html'),{runScripts:'dangerously',virtualConsole:vc,beforeParse(w){
    w.URL.createObjectURL=b=>{files.push(b);return 'blob:dummy'};
    w.URL.revokeObjectURL=()=>{};w.HTMLAnchorElement.prototype.click=()=>{};
    w.print=()=>{};w.fetch=()=>{logs.push('network')};
  }});
  t.after(()=>{w.close();assert.deepEqual(logs,[])});
  const $=s=>w.document.getElementById(s);
  function put(id,s){Object.defineProperty($(id),'files',{configurable:true,value:[typeof s==='string'?{size:s.length,text:async()=>s}:s]});$(id).dispatchEvent(new w.Event('change'))}
  function load(p=readCSV('promises'),b=readCSV('billing')){
    $('open').click();put('promises',p);put('billing',b);$('expected').value='8';$('asof').value='2026-12-12T10:00:00Z';
  }
  async function last(){
    const file=files.at(-1),reader=new w.FileReader();
    return new Promise((ok,fail)=>{reader.onload=()=>ok(reader.result);reader.onerror=fail;reader.readAsText(file)})
  }
  return {$,w,put,load,files,last};
}
test('example is computed, filter works, fixes do not suggest all clear',t=>{
  const {$}=boot(t);assert.equal($('f-flagged').textContent,'Flagged3');
  $('f-review').click();assert.equal($('rows').children.length,2);
  $('rows').children[1].click();assert.match($('detail').textContent,/Missing billing record/);
  $('after').click();assert.equal($('f-flagged').textContent,'Flagged0');
  assert.equal($('f-pending').textContent,'Pending2');$('f-flagged').click();assert.match($('rows').textContent,/No cases/);
  $('before').click();assert.equal($('rows').children.length,8);
});
test('local report exports all rows, not identifiers or example quotes',async t=>{
  const {$,load,last}=boot(t);const token='deadbeef12345678';
  load(...['promises','billing'].map(k=>readCSV(k).replace('1000000000000001',token)));
  await $('run').onclick();assert.equal($('audit').hidden,false);assert.doesNotMatch($('detail').textContent,/Fictional/);
  $('f-flagged').click();$('save').click();const content=await last();
  assert.ok(!content.includes(token));const r=JSON.parse(content);assert.equal(r.rows.length,8);assert.equal(r.source,'local');
  $('share').click();const counts=await last();assert.match(counts,/flagged 3/);assert.doesNotMatch(counts,/2026|RENEWAL|deadbeef/);
  $('print').click();assert.equal($('paper').children.length,9);$('clear').click();
  assert.equal($('rows').textContent,'');assert.equal($('paper').textContent,'');assert.equal($('asof').value,'');
});
test('changed data invalidates old results, wrong denominator fails, no stale export',async t=>{
  const {$,load,w,files}=boot(t);load();await $('run').onclick();assert.match($('origin').textContent,/SYNTHETIC/);
  $('expected').value='7';$('expected').dispatchEvent(new w.Event('input'));assert.equal($('audit').hidden,true);
  await $('run').onclick();assert.match($('error').textContent,/count/);$('save').click();assert.equal(files.length,0);
});
test('large, missing, unreadable and malformed files fail without exposing contents',async t=>{
  const {$,put}=boot(t);$('open').click();await $('run').onclick();assert.match($('error').textContent,/Choose/);
  put('billing',{size:6000000});put('promises',readCSV('promises'));await $('run').onclick();assert.match($('error').textContent,/5 MiB/);
  put('billing',{size:4,text:async()=>{throw Error('secret')}});await $('run').onclick();assert.match($('error').textContent,/could not/);
  $('asof').value='2026-12-12T10:00:00Z';$('expected').value='8';put('billing','<script>secret');await $('run').onclick();
  assert.doesNotMatch($('error').textContent,/secret/);assert.equal($('audit').hidden,true);
});
test('switching screens mid-read cancels stale load',async t=>{
  const {$,load}=boot(t);let finish;
  load(readCSV('promises'),{size:50,text:()=>new Promise(ok=>{finish=ok})});
  const task=$('run').onclick();$('sample').click();finish('invalid');await task;
  assert.equal($('error').hidden,true);assert.match($('origin').textContent,/SYNTHETIC/);
});
test('pagination, printable cap and complete machine report',async t=>{
  const {$,load,last}=boot(t);
  const p=Array.from({length:251},(_,i)=>i.toString(16).padStart(16,'0')+',2026-12-01T10:00:00Z,immediate,2026-12-01T10:00:00Z');
  load(readCSV('promises').split('\n')[0]+'\n'+p.join('\n'),readCSV('billing').split('\n')[0]);$('expected').value='251';await $('run').onclick();
  $('rows').lastChild.lastChild.click();assert.match($('count').textContent,/11–20/);
  $('print').click();assert.match($('paper').textContent,/limited/);$('save').click();assert.equal(JSON.parse(await last()).rows.length,251);
});
test('no remote dependencies and download files match source',async t=>{
  const {$,w,last}=boot(t);assert.equal(w.document.querySelectorAll('script[src],iframe,img,form,link').length,0);
  assert.match(w.document.querySelector('[http-equiv]').content,/connect-src 'none'/);
  $('open').click();$('templateP').click();assert.equal(await last(),readCSV('promises'));$('templateB').click();assert.equal(await last(),readCSV('billing'));
});
