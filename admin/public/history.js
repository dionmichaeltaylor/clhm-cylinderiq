'use strict';
/* Past jobs: what the shop found and did each time a machine came in. New shop jobs join on their own. Old GoCanvas reports are imported here. */
let past=[],pastFind='',pastLimit=40,oldFile=null;
const plainOf=x=>String(x??'').toLowerCase().replace(/[^a-z0-9]/g,'');
const known=x=>{const t=plainOf(x);return /^(na|none|unknown|unk|notrecorded|notprovided|notspecified|x+|0+)$/.test(t)?'':t};
const sameCustomer=(a,b)=>{const [x,y]=[known(a),known(b)].sort((p,q)=>p.length-q.length);return x.length>2?y.startsWith(x):x===y};
const sameMachine=(a,b)=>{const s=known(a.serial),u=known(a.unit);return s.length>3&&s===known(b.serial)||!!u&&u===known(b.unit)&&sameCustomer(a.customer,b.customer)};
async function loadPast(){past=(await call('history/list')).history.sort((a,b)=>String(b.date??'').localeCompare(String(a.date??'')))}
const niceDay=t=>t?new Date(t+'T12:00:00').toLocaleDateString('en-CA',{day:'numeric',month:'short',year:'numeric'}):'No date';
function pastSets(){
 const words=pastFind.toLowerCase().split(/\s+/).filter(Boolean),flat=plainOf(pastFind),sets=[];
 for(const h of past){
  const t=[h.job,h.customer,h.unit,h.serial,h.brand,h.cyl].join(' ').toLowerCase();
  if(words.length&&!words.every(w=>t.includes(w))&&!(flat.length>2&&[h.unit,h.serial,h.job].some(x=>plainOf(x).includes(flat))))continue;
  const g=known(h.unit)||known(h.serial).length>3?sets.find(g=>sameMachine(g[0],h)):null;if(g)g.push(h);else sets.push([h]);
 }
 return sets;
}
const pastJob=h=>'<details class="pastjob"><summary><b>'+esc(niceDay(h.date))+'</b> · E2 '+esc(h.job)+' · '+esc(h.cyl||'Cylinder type not recorded')+'</summary>'+(h.findings?'<p>'+esc(h.findings)+'</p>':'')+
 (h.issues.length||h.runout>=15?'<p><small>Found</small><br>'+esc([...h.issues.map(x=>x.label),...(h.runout>=15?['Runout '+Math.round(h.runout*10)/10+' thou']:[])].join(' · '))+'</p>':'')+
 (h.parts.length?'<p><small>Parts and work</small><br>'+esc(h.parts.join(' · '))+'</p>':'')+'<p class="muted">'+(h.ref?'GoCanvas report '+esc(h.ref):'From the app')+' '+btn('Remove','pastremove','link danger',h.id)+'</p></details>';
function pastList(){
 const sets=pastSets();if(!sets.length)return '<p class="muted">'+(past.length?'Nothing matches. Try just the unit number or the job number.':'No past jobs yet. Import your GoCanvas reports to get started.')+'</p>';
 return sets.slice(0,pastLimit).map(g=>{const h=g[0];return '<div class="pastset"><h3>'+esc(known(h.unit)?'Unit '+h.unit:h.brand||'Unit not recorded')+(g.length>1?' <small>'+g.length+' jobs</small>':'')+'</h3><p class="muted">'+esc([h.customer,known(h.unit)?h.brand:'',known(h.serial)?'Serial '+h.serial:''].filter(Boolean).join(' · '))+'</p>'+g.map(pastJob).join('')+'</div>'}).join('')+(sets.length>pastLimit?'<p></p>'+btn('Show more','pastmore'):'');
}
function historyPage(){
 if(oldFile)return oldPage();
 return '<div class="head"><div><h1>History</h1><p>When a machine comes back, the tech sees what was found last time. Submitted jobs are added on their own.</p></div>'+btn('Import GoCanvas reports','pastimport','primary')+'</div>'+
  '<section class="card"><div class="field"><label for="h-find">Find a machine or job'+(past.length?' <small>('+past.length.toLocaleString()+' jobs)</small>':'')+'</label><input id="h-find" type="search" autocomplete="off" placeholder="Unit, job, serial, model or customer" value="'+esc(pastFind)+'"></div><div id="h-rows">'+pastList()+'</div></section>';
}
const findPastJob=text=>{pastFind=text;pastLimit=40;$('#h-rows').innerHTML=pastList()};

/* One GoCanvas report takes several rows, one for each part. Some headings are used more than once, so the order matters too. */
function readReports(rows){
 const head=rows[0].map(t=>t.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()),at=(start,n=0)=>head.map((t,i)=>t.startsWith(start)?i:-1).filter(i=>i>=0)[n]??-1;
 const cols={id:at('response id'),ref:at('submission number'),made:at('device date'),job:at('e2 work order'),customer:at('customer name'),got:at('recieved date')<0?at('received date'):at('recieved date'),unit:at('unit number'),brand:at('brand'),model:at('model'),serial:at('serial number'),cyl:at('cylinder type'),
  runout:at('rod run out'),chrome:at('rod chrome surface condition'),rod:at('rod recommendation'),rodThread:at('thread condition',0),rodEnd:at('rod end bearing bushing'),ndt1:at('ndt testing rod thread'),ndt2:at('ndt testing rod eye'),
  tubeOut:at('tube od visual'),tubeIn:at('tube id visual'),tube:at('tube repair'),tubeThread:at('thread condition',1),tubeEnd:at('tube end bearing bushing visual'),ndt3:at('ndt testing head flange weld'),ndt4:at('ndt testing eye flange weld'),
  glandThread:at('thread condition',2),groove:at('groove condition'),item:at('line items'),qty:at('qty'),part:at('description'),why:at('mode of failure')};
 if(cols.id<0||cols.job<0||cols.part<0)throw Error('That isn’t a GoCanvas inspection export. Export the submissions as CSV and try again.');
 const jobs=new Map(),left=[];
 for(const r of rows.slice(1)){
  const g=k=>r[cols[k]]??'',id=g('id').replace(/[^\w-]/g,'');if(id.length<8)continue;
  let j=jobs.get(id);if(!j)jobs.set(id,j={first:r,parts:new Map()});
  const add=t=>{t=t.trim();if(t&&/[a-z]/i.test(t)&&!/^(n\/?a|none)\.?$/i.test(t))j.parts.set(t.toLowerCase(),t)};
  add(g('part'));const item=g('item');if(/[a-z]/i.test(item))add((/^\d+$/.test(g('qty'))?g('qty')+' ':'')+item);
 }
 const out=[];
 const notes=head.map((t,i)=>/technician notes$/.test(t)?i:-1).filter(i=>i>=0);
 for(const [id,{first,parts}] of jobs){
  const g=k=>first[cols[k]]??'',job=/\d{4,6}(-\d{1,2})?/.exec(g('job'))?.[0];
  if(!job){left.push(['Report '+g('ref'),g('customer'),g('cyl')].filter(Boolean).join(' · '));continue}
  // Received is day/month/year, and the device's own date is month/day/year. A received date far from it was mistyped.
  const a=/^(\d\d?)\/(\d\d?)\/(\d{4})/.exec(g('got')),b=/^(\d\d?)\/(\d\d?)\/(\d{4})/.exec(g('made')),iso=(y,m,d)=>{const t=y+'-'+m.padStart(2,'0')+'-'+d.padStart(2,'0');return isNaN(new Date(t))?'':t};
  const got=a?iso(a[3],a[2],a[1]):'',made=b?iso(b[3],b[1],b[2]):'',date=got&&(!made||Math.abs(new Date(got)-new Date(made))<120*864e5)?got:made;
  const list=[...parts.values()],named=list.join(' | ').toLowerCase(),issues=[],see=(i,label,when)=>{if(when&&!issues.some(x=>x.label===label))issues.push({i,label})},is=(k,re)=>re.test(g(k));
  const typed=parseFloat(g('runout').replace(/[^\d.]/g,'')),runout=Number.isFinite(typed)?Math.round(typed*(typed<1?1000:1)*10)/10:undefined;
  const newRod=is('chrome',/^(replace|new) rod|snapped/i)||is('rod',/^replace/i)||/\bnew rod\b/.test(named);
  see(4,'Rod: bend',runout>=15);see(4,'Rod: needed replacing',newRod);see(4,'Rod: needed rechrome',!newRod&&(is('chrome',/re-? ?chrome|damage/i)||is('rod',/re-? ?chrome/i)||/re-? ?chrom/.test(named)));
  see(4,'Rod: damaged threads',is('rodThread',/not reus|re-? ?thread|replace/i));see(4,'Rod: worn bearing or bushing',is('rodEnd',/replace|unusable|worn/i));see(4,'Rod: crack',is('ndt1',/^cracks? found/i)||is('ndt2',/^cracks? found/i));
  see(5,'Tube: damage',is('tubeOut',/damage/i));const newTube=is('tubeIn',/replac|retube/i)||is('tube',/re-? ?tub|replac/i);see(5,'Tube: needed replacing',newTube);see(5,'Tube: needed honing',!newTube&&(is('tubeIn',/hon/i)||is('tube',/hon/i)));
  see(5,'Tube: damaged threads',is('tubeThread',/re-? ?fab|not reus|re-? ?thread/i));see(5,'Tube: worn or missing bearing',is('tubeEnd',/replace|missing|worn/i));see(5,'Tube: crack',is('ndt3',/^cracks? found/i)||is('ndt4',/^cracks? found/i));
  see(6,'Gland: damaged threads',is('glandThread',/not reus|re-? ?thread/i));see(6,'Gland: groove damage',is('groove',/rework|not reus/i));see(6,'Gland: worn bushing',/\b(gland|head) bush/.test(named));
  see(7,'Piston: needed replacing',/\bnew pistons?\b(?! (nut|bolt|seal|ring))/.test(named));
  const brand=g('brand'),model=g('model').replace(/^\W+$/,''),word=x=>known(x)?x:'';
  out.push({id:'gc-'+id,ref:g('ref'),job,date,customer:word(g('customer')),unit:word(g('unit')),serial:word(g('serial')),brand:brand&&!plainOf(model).includes(plainOf(brand))?[word(brand),word(model)].filter(Boolean).join(' '):word(model),cyl:word(g('cyl')),
   findings:[...new Set([g('why'),...notes.map(i=>first[i]??'')].map(t=>t.trim()).filter(t=>/[a-z]{3}/i.test(t)&&known(t)))].map(t=>/[.!?]$/.test(t)?t:t+'.').join(' ').slice(0,500),...(runout!==undefined&&{runout}),issues,parts:list});
 }
 return {jobs:out,left};
}
function oldPage(){
 const back=btn('Cancel','paststop','link');
 if(!oldFile.jobs)return '<div class="head"><div><h1>Import GoCanvas reports</h1><p>You’ll see what was found before anything is saved.</p></div></div><section class="card"><p class="error" role="alert"></p><div class="field"><label for="h-file">GoCanvas CSV files. You can pick more than one.</label><input id="h-file" type="file" accept=".csv,.xlsx" multiple></div>'+back+'</section>';
 const {jobs,left}=oldFile,had=new Set(past.map(h=>h.id)),fresh=jobs.filter(j=>!had.has(j.id)),named=jobs.filter(j=>known(j.unit)||known(j.serial).length>3).length;
 return '<div class="head"><div><h1>Check it over</h1></div></div><form data-form="pastsave"><section class="card"><p class="error" role="alert"></p><p><b>'+jobs.length.toLocaleString()+' jobs</b> found. '+(fresh.length===jobs.length?'All are new.':fresh.length?fresh.length.toLocaleString()+' are new.':'They are all in the history already.')+'</p><p class="muted">'+named.toLocaleString()+' have a unit or serial number, so they show up when that machine comes back. The rest can be found by job number or customer.</p><div class="row"><button class="primary">Save to the history</button>'+back+'</div></section></form>'+
  '<section class="card"><h2>A few of them</h2>'+(fresh.length?fresh:jobs).filter(j=>known(j.unit)).slice(0,6).map(j=>'<div class="watch"><span><b>'+esc(j.job)+'</b> · '+esc([j.customer,'Unit '+j.unit,j.cyl].filter(Boolean).join(' · '))+'<br><small>'+esc(niceDay(j.date))+' · '+esc(j.issues.map(x=>x.label).join(' · ')||'Nothing beyond routine')+'</small></span></div>').join('')+'</section>'+
  (left.length?'<section class="card"><h2>Left out: no job number</h2>'+left.slice(0,20).map(t=>'<p>'+esc(t)+'</p>').join('')+'</section>':'');
}
function pastChange(t){
 if(t.id!=='h-file')return;
 return async()=>{
  const all=new Map(),left=[];
  for(const f of t.files){
   if(f.size>25e6)throw Error(f.name+' is too big.');
   const pages=await Sheet.read(new Uint8Array(await f.arrayBuffer()));if(!pages.length)throw Error(f.name+' is empty.');
   let got;try{got=readReports(pages[0].rows)}catch(e){throw Error(f.name+': '+e.message)}
   for(const j of got.jobs)all.set(j.id,j);left.push(...got.left);
  }
  if(!all.size)throw Error('No jobs were found in that file.');oldFile={jobs:[...all.values()],left};draw();scrollTo(0,0);
 };
}
const pastDoing={
 pastimport(){oldFile={};draw();scrollTo(0,0)},
 paststop(){oldFile=null;draw()},
 pastmore(){pastLimit+=100;$('#h-rows').innerHTML=pastList()},
 pastremove(id){const h=past.find(h=>h.id===id);openBox('<h2>Remove job '+esc(h.job)+' from the history?</h2><p>'+esc([h.customer,h.unit,h.cyl].filter(Boolean).join(' · '))+'</p><p>Techs won’t see it any more. Saved reports aren’t touched.</p><p class="error" role="alert"></p><div class="row">'+btn('Remove','pastremovenow','primary',id)+btn('Cancel','closebox','link')+'</div>')},
 async pastremovenow(id){await call('history/remove',{id});await loadPast();closeBox();draw();toast('Removed')}
};
const pastForms={async pastsave(){const r=await call('history/import',{rows:oldFile.jobs});oldFile=null;pastFind='';await loadPast();draw();scrollTo(0,0);toast(r.added+' added, '+r.changed+' changed')}};
