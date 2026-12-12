const $=id=>document.getElementById(id);
const make=(tag,txt,cls='')=>{const el=document.createElement(tag);el.textContent=txt;el.className=cls;return el};
const names={total:'All',flagged:'Flagged',review:'Review',pending:'Pending',matched:'Matched'};
const titles={RENEWAL_AFTER_END:'Paid renewal after promise',STILL_ACTIVE:'Subscription still active',SCHEDULED:'Future end scheduled',ENDED_ON_TIME:'Ended on time',WRONG_SCHEDULE:'Wrong scheduled date',REVERSAL:'Later instruction',NO_SNAPSHOT:'Missing billing record',STALE_SNAPSHOT:'Stale billing record',DUPLICATE_SNAPSHOT:'Conflicting records',SETTLING:'Within grace period',MISSING_SCHEDULE:'No scheduled end'};
const exampleQuotes=['Your subscription ends on 10 December. You won’t be billed for another period.','Your cancellation is effective immediately.','Your plan ends on 31 December.','Your plan ends on 31 December.','I’ve cancelled your plan with immediate effect.','Your subscription ends on 11 December.','I have cancelled your plan now.','Your subscription ends on 9 December at 08:00 UTC.'];
const pad=n=>String(n).padStart(2,'0');
const label=r=>titles[r.code]||r.code[0]+r.code.slice(1).replaceAll('_',' ').toLowerCase();
let report=null, filter='total', selected=1, page=0, generation=0, size=10;
function invalidate(){
  generation++;report=null;$('audit').hidden=true;$('error').hidden=true;
  for(const id of ['rows','summary','detail','ribbon','paper','count','cutoff','scope','origin'])$(id).replaceChildren();
  $('run').disabled=false;
}
function reset(){
  invalidate();
  for(const id of ['promises','billing','expected','asof'])$(id).value='';
}
function details(r){
  selected=r.row;
  document.querySelectorAll('.row').forEach(el=>el.setAttribute('aria-pressed',String(+el.dataset.row===selected)));
  const d=$('detail');
  d.replaceChildren(make('div','ROW '+pad(r.row)+'   /   '+names[r.status].toUpperCase(),'eyebrow '+r.status),make('h3',label(r)),make('p',r.reason));
  if(report.source!=='local'){
    const q=make('div','','support');
    q.append(make('h4','Fictional confirmation'),make('p','“'+exampleQuotes[r.row-1]+'”'));
    d.append(q);
  }
  d.append(make('h4','What to check next'),make('p',r.next));
}
function drawList(){
  const all=filter==='total'?report.rows:report.rows.filter(r=>r.status===filter);
  const view=all.slice(page*size,(page+1)*size);
  $('rows').replaceChildren();$('detail').replaceChildren();
  $('count').textContent=all.length?'Showing '+(page*size+1)+'–'+(page*size+view.length)+' of '+all.length+' · '+names[filter]:'No rows · '+names[filter];
  if(!view.length){
    $('rows').append(make('p','No cases in this group.','empty'));
    $('detail').append(make('p','Select another result to see its evidence.'));
  }
  for(const r of view){
    const row=make('button','','row');row.dataset.row=r.row;
    row.append(make('span',pad(r.row)),make('span',names[r.status],r.status),make('span',label(r)));
    row.onclick=()=>details(r);$('rows').append(row);
  }
  if(all.length>size){
    const nav=make('div','','pager');
    for(const move of [-1,1]){
      const btn=make('button',move<0?'Previous':'Next');
      btn.disabled=move<0?page===0:(page+1)*size>=all.length;
      btn.onclick=()=>{page+=move;drawList();$('rows').querySelector('button').focus()};nav.append(btn);
    }
    $('rows').append(nav);
  }
  if(view.length)details(view.find(r=>r.row===selected)||view[0]);
  for(const k of Object.keys(names))$('f-'+k).setAttribute('aria-pressed',String(k===filter));
}
function show(data,opts,source){
  filter='total';page=0;selected=(data.rows.find(r=>r.status==='flagged')||data.rows.find(r=>r.status==='review')||data.rows[0]).row;
  report={version:'1.0',source,asOf:opts.asOf,expected:opts.expected,...data};
  $('audit').hidden=false;$('versions').hidden=source==='local';
  $('before').setAttribute('aria-pressed',String(source==='synthetic-original'));
  $('after').setAttribute('aria-pressed',String(source==='synthetic-alternative'));
  $('origin').textContent=source==='local'?'LOCAL FILES · UNVERIFIED INPUTS':source==='synthetic-original'?'SYNTHETIC EXAMPLE · ORIGINAL':'SYNTHETIC EXAMPLE · ALTERNATIVE';
  const s=data.summary;
  $('summary').replaceChildren();$('ribbon').replaceChildren();
  for(const [k,v] of Object.entries(names)){
    const b=make('button','');b.id='f-'+k;
    const lab=make('span',v,'label');
    if(k!=='total'){
      lab.prepend(make('i','','dot '+k));
      if(s[k]){const mark=make('span','',k);mark.style.flex=String(s[k]);$('ribbon').append(mark)}
    }
    b.append(lab,make('strong',s[k]));b.onclick=()=>{filter=k;page=0;drawList()};$('summary').append(b);
  }
  $('cutoff').textContent=report.asOf.replace('T',' ').replace('Z',' UTC');
  $('scope').textContent=(source==='synthetic-alternative'?'This hypothetical alternative replaces three billing records. It cannot undo a real renewal. ':'')+
    s.unlinked+' unlinked billing rows. Findings reflect supplied evidence only. Confirm each discrepancy before acting. JSON includes all rows. Printing is limited to 250 rows. No subscription has been changed.';
  drawList();
}
function example(alt){
  reset();$('files').hidden=true;$('sample').hidden=true;$('open').hidden=false;
  const opts={asOf:'2026-12-12T10:00:00Z',expected:8};
  show(AuditEngine.audit(samples.promises,alt?samples.alternative:samples.billing,opts),opts,alt?'synthetic-alternative':'synthetic-original');
}
function download(name,data,type){
  const href=URL.createObjectURL(new Blob([data],{type})),a=make('a','');a.href=href;a.download=name;
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(href),30000);
}
function fail(msg){$('error').textContent=msg;$('error').hidden=false;$('run').disabled=false}
$('before').onclick=$('sample').onclick=()=>example(false);
$('after').onclick=()=>example(true);
$('open').onclick=()=>{reset();$('files').hidden=false;$('sample').hidden=false;$('open').hidden=true;$('promises').focus()};
$('clear').onclick=reset;
$('templateP').onclick=()=>download('example-promises.csv',samples.promises,'text/csv');
$('templateB').onclick=()=>download('example-billing.csv',samples.billing,'text/csv');
for(const id of ['promises','billing','expected','asof']){
  $(id).oninput=invalidate;$(id).onchange=invalidate;
}
$('run').onclick=async()=>{
  invalidate();const ticket=generation;
  const files=[$('promises').files[0],$('billing').files[0]];
  if(!files.every(Boolean))return fail('Choose both CSV files first.');
  if(files.some(f=>f.size>5242880))return fail('Each file must be 5 MiB or smaller.');
  const opts={expected:Number($('expected').value),asOf:$('asof').value.trim()};
  $('run').disabled=true;let csv;
  try{csv=await Promise.all(files.map(f=>f.text()))}
  catch{if(ticket===generation)fail('The browser could not read both files. Choose local CSVs and retry.');return}
  if(ticket!==generation)return;
  $('run').disabled=false;
  try{
    const result=AuditEngine.audit(csv[0],csv[1],opts);
    const norm=s=>s.replace(/^\uFEFF/,'').replaceAll('\r','').replaceAll('"','').trim();
    const isExample=norm(csv[0])===norm(samples.promises);
    const source=isExample&&norm(csv[1])===norm(samples.billing)?'synthetic-original':isExample&&norm(csv[1])===norm(samples.alternative)?'synthetic-alternative':'local';
    show(result,opts,source);
    if(source!=='local') $('versions').hidden=true;
  }catch(e){fail(e.message)}
};
$('save').onclick=()=>{if(report)download('audit-'+report.source+'.json',JSON.stringify(report,null,2)+'\n','application/json')};
$('share').onclick=()=>{
  if(!report)return;
  const data=['Adam Labs | cancellation audit v1.0',report.source,'Counts only. No defect or savings claim.',...Object.entries(report.summary).map(([k,v])=>k+' '+v)];
  download('counts-'+report.source+'.txt',data.join('\n')+'\n','text/plain')
};
function paper(){
  if(!report)return;
  $('paper').replaceChildren(make('p','Cohort of '+report.rows.length+' promises · '+report.source));
  for(const r of report.rows.slice(0,250)){
    const item=make('article','');
    item.append(make('h3',pad(r.row)+' · '+names[r.status]+' · '+label(r)),make('p',r.reason+' '+r.next));
    $('paper').append(item);
  }
  if(report.rows.length>250)$('paper').prepend(make('p','Print preview limited to the first 250 rows. Use the complete JSON report for all findings.'));
}
window.addEventListener('beforeprint',paper);
window.addEventListener('afterprint',()=>$('paper').replaceChildren());
$('print').onclick=()=>{if(report){paper();window.print()}};
example(false);
