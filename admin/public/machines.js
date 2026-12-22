// The Machines page: find, add and edit machines, and bring in a spreadsheet after a look at what will change.
'use strict';
const FIELDS={customer:'Customer',unit:'Unit number',alt:'Other unit number',make:'Make',model:'Model',serial:'Serial number',year:'Year',type:'Type of machine',place:'Location',notes:'Notes'};
const SHOWN=60;
let machines=[],query='',only='',limit=SHOWN,sheet=null;
const keyOf=m=>[m.customer,m.unit].map(x=>String(x??'').normalize('NFD').replace(/[^\p{L}\p{N}]/gu,'').toUpperCase()).join('|');
const customers=()=>[...new Set(machines.map(m=>m.customer))].sort((a,b)=>a.localeCompare(b));
const loadMachines=async()=>{machines=(await call('machines/list')).machines};
const named=m=>[m.make,m.model].filter(Boolean).join(' ')||m.type||'';
const plural=(n,one='machine')=>n.toLocaleString()+' '+one+(n===1?'':'s');

function found(){
 const q=Sheet.plain(query);
 return machines.filter(m=>(!only||m.customer===only)&&(!q||Sheet.plain([m.unit,m.alt,m.customer,m.make,m.model,m.serial,m.type,m.place,m.notes,...(m.extra??[]).map(x=>x.text)].join(' ')).includes(q)));
}
function machineRows(){
 const list=found();
 if(!list.length)return '<p class="muted">'+(machines.length?'Nothing matches. Check the spelling, or add the machine.':'No machines yet. Import a spreadsheet, or add one by hand.')+'</p>';
 return '<p class="muted">'+plural(list.length)+'</p>'+list.slice(0,limit).map(m=>'<button type="button" class="machine" data-do="machine" data-id="'+esc(m.id)+'"><span><b>'+esc(m.unit)+'</b>'+(m.alt?'<br><small>'+esc(m.alt)+'</small>':'')+'</span><span>'+esc(named(m))+'</span><span>'+(m.serial?esc(m.serial):'<span class="none">No serial yet</span>')+'</span><small>'+esc(m.customer)+'</small></button>').join('')+
  (list.length>limit?'<p></p>'+btn('Show more','moremachines'):'')+(only&&!query?'<p></p>'+btn('Remove all '+esc(only)+' machines','clearcustomer','link danger'):'');
}
function machinesPage(){
 if(sheet)return sheetPage();
 return '<div class="head"><div><h1>Machines</h1><p>When a tech types a unit number, the app fills in the rest from this list.</p></div><div class="row">'+btn('Import a spreadsheet','importsheet')+btn('Add machine','machine','primary')+'</div></div>'+
  '<section class="card"><div class="find"><input id="m-find" type="search" aria-label="Find a machine" placeholder="Unit, serial, model or customer" autocomplete="off" value="'+esc(query)+'"><select id="m-only" aria-label="Customer"><option value="">Every customer</option>'+customers().map(c=>'<option'+(c===only?' selected':'')+'>'+esc(c)+'</option>').join('')+'</select></div><div id="m-rows">'+machineRows()+'</div></section>'+
  (machines.length?'<p class="muted">Changes reach connected iPads the next time they’re online. '+btn('Download the list for Excel','savelist','link')+'</p>':'');
}
const showRows=()=>{$('#m-rows').innerHTML=machineRows()};
const findMachine=text=>{query=text;limit=SHOWN;showRows()};
const extraRow=(x={})=>'<div class="extra"><input data-extra="name" aria-label="What it is" maxlength="60" placeholder="Bucket cylinder seal kit" value="'+esc(x.name)+'"><input data-extra="text" aria-label="Detail" maxlength="200" placeholder="Part number or detail" value="'+esc(x.text)+'"></div>';

/* Import, step by step: file, columns, then a look at every change before it is saved. */
const useSheet=i=>{
 const {head,map}=Sheet.columns(sheet.pages[i].rows),labels=new Set(machines.flatMap(m=>(m.extra??[]).map(x=>Sheet.plain(x.name))));
 const top=sheet.pages[i].rows[Math.max(head,0)],width=Math.max(...sheet.pages[i].rows.map(r=>r.length));
 Object.assign(sheet,{page:i,head,preview:null,map:Array.from({length:width},(_,c)=>map[c]||(head>=0&&labels.has(Sheet.plain(top[c]))?'extra':''))});
};
function sheetRows(){
 const {pages,page,head,map,customer}=sheet,rows=pages[page].rows,titles=map.map((_,c)=>rows[head]?.[c]??''),out=new Map(),left=[],clash=[];let bare=0;
 for(const r of rows.slice(head+1)){
  const m={},extra=[];map.forEach((k,c)=>{const v=r[c]??'';if(!k||!v||/^(-|n\/?a)$/i.test(v))return;if(k==='extra')extra.push({name:titles[c].replace(/^extra:\s*/i,'')||'Detail',text:v});else m[k]??=v});
  m.customer??=customer;if(extra.length)m.extra=extra;
  const others=Object.keys(m).filter(k=>!['customer','unit'].includes(k)).length;
  if(!keyOf(m).split('|')[1]||!keyOf(m).split('|')[0]){if(others)left.push(r.filter(Boolean).slice(0,5).join(' · '));continue}
  if(Sheet.isWord(m.unit)&&(!others||Sheet.isWord(m.model)||Sheet.isWord(m.serial)))continue;
  if(!others){bare++;continue}
  const k=keyOf(m),was=out.get(k);
  if(!was){out.set(k,m);continue}
  if(was.serial&&m.serial&&Sheet.plain(was.serial)!==Sheet.plain(m.serial))clash.push(m.unit+': '+was.serial+' or '+m.serial+'. The first one is used.');
  out.set(k,{...m,...was});
 }
 return {rows:[...out.values()],left,clash,bare};
}
function lookOver(){
 const {rows,left,clash,bare}=sheetRows(),known=new Map(machines.map(m=>[keyOf(m),m])),added=[],changed=[];let same=0;
 for(const row of rows){
  const old=known.get(keyOf(row));if(!old){added.push(row);continue}
  const diff=Object.keys(FIELDS).filter(k=>!['customer','unit'].includes(k)&&row[k]&&row[k]!==old[k]).map(k=>[FIELDS[k],old[k],row[k]]);
  for(const x of row.extra??[]){const o=old.extra?.find(y=>y.name.toLowerCase()===x.name.toLowerCase());if(o?.text!==x.text)diff.push([x.name,o?.text,x.text])}
  if(diff.length)changed.push({row,diff});else same++;
 }
 sheet.preview={added,changed,same,left,clash,bare};
}
const few=(list,show,n=8)=>list.slice(0,n).map(show).join('')+(list.length>n?'<details><summary>'+(list.length-n)+' more</summary>'+list.slice(n).map(show).join('')+'</details>':'');
function sheetPage(){
 const back=btn('Cancel','stopimport','link'),p=sheet.preview;
 if(!sheet.pages)return '<div class="head"><div><h1>Import a spreadsheet</h1><p>You’ll see every change before anything is saved.</p></div></div><section class="card"><p class="error" role="alert"></p><div class="field"><label for="m-file">Excel or CSV file</label><input id="m-file" type="file" accept=".xlsx,.xlsm,.csv,.txt"></div>'+back+'</section>';
 if(p){
  const total=p.added.length+p.changed.length;
  return '<div class="head"><div><h1>Check it over</h1><p>'+esc(sheet.name)+'</p></div></div><form data-form="sheetsave"><section class="card"><p class="error" role="alert"></p><p>'+[p.added.length+' new',p.changed.length+' with changes',p.same+' already the same'].join(' · ')+'</p><p class="muted">Nothing is ever removed, and blank cells are ignored.'+(p.bare?' '+plural(p.bare,'row')+' had a unit number and nothing else, so '+(p.bare===1?'it was':'they were')+' left out.':'')+'</p><div class="row">'+(total?'<button class="primary">Save to the list</button>':'')+btn('Back','backtocolumns')+back+'</div></section>'+
   (p.clash.length?'<section class="card"><h2>Same unit listed twice with different serials</h2>'+few(p.clash,t=>'<p>'+esc(t)+'</p>')+'</section>':'')+
   (p.changed.length?'<section class="card"><h2>Changes</h2><p class="muted">Untick anything that should stay as it is.</p>'+few(p.changed,({row,diff})=>'<label class="change"><input type="checkbox" checked data-change="'+esc(keyOf(row))+'"><span><b>'+esc(row.unit)+'</b> <small>'+esc(row.customer)+'</small><br>'+diff.map(([k,a,b])=>esc(k)+': '+(a?'<s>'+esc(a)+'</s> → ':'')+esc(b)).join('<br>')+'</span></label>',20)+'</section>':'')+
   (p.added.length?'<section class="card"><h2>New</h2>'+few(p.added,m=>'<div class="watch"><span><b>'+esc(m.unit)+'</b> '+esc(named(m))+'<br><small>'+esc(m.customer)+(m.serial?' · '+esc(m.serial):' · no serial')+'</small></span></div>')+'</section>':'')+
   (p.left.length?'<section class="card"><h2>Left out: no '+(sheet.map.includes('customer')?'customer or ':'')+'unit number</h2>'+few(p.left,t=>'<p>'+esc(t)+'</p>')+'</section>':'')+'</form>';
 }
 const {pages,page,head,map}=sheet,rows=pages[page].rows,top=head<0?[]:rows[head],hasCustomer=map.includes('customer');
 const sample=c=>rows.slice(head+1).map(r=>r[c]).filter(v=>v&&!Sheet.isWord(v)).slice(0,2).join(', ');
 return '<div class="head"><div><h1>Match the columns</h1><p>'+esc(sheet.name)+'</p></div></div><form class="card" data-form="sheetlook"><p class="error" role="alert"></p>'+
  (pages.length>1?'<div class="field"><label for="m-page">Which sheet?</label><select id="m-page">'+pages.map((s,i)=>'<option value="'+i+'"'+(i===page?' selected':'')+'>'+esc(s.name)+' ('+plural(s.rows.length,'row')+')</option>').join('')+'</select></div>':'')+
  '<div class="field"><label for="m-customer">'+(hasCustomer?'Customer, for rows that don’t name one':'Whose machines are these?')+'</label><input id="m-customer" list="m-customers" maxlength="60" autocomplete="off"'+(hasCustomer?'':' required')+' value="'+esc(sheet.customer)+'"><datalist id="m-customers">'+customers().map(c=>'<option value="'+esc(c)+'">').join('')+'</datalist></div>'+
  '<p class="muted">Check that each column goes to the right place.</p><div class="cols">'+map.map((k,c)=>!top[c]&&!sample(c)?'':'<span>'+(top[c]?'<b>'+esc(top[c])+'</b>':'<b>Column '+(c+1)+'</b>')+'<small>'+esc(sample(c))+'</small></span><select data-column="'+c+'" aria-label="'+esc(top[c]||'Column '+(c+1))+'"><option value="">Leave out</option>'+Object.entries({...FIELDS,extra:'Extra detail'}).map(([v,t])=>'<option value="'+v+'"'+(v===k?' selected':'')+'>'+t+'</option>').join('')+'</select>').join('')+'</div>'+
  '<div class="row"><button class="primary">Next</button>'+back+'</div></form>';
}
const keepCustomer=()=>{const e=$('#m-customer');if(e)sheet.customer=e.value.trim()};
function machineChange(t){
 if(t.id==='m-only')return async()=>{only=t.value;limit=SHOWN;showRows()};
 if(t.id==='m-file')return async()=>{
  const f=t.files[0];if(!f)return;if(f.size>15e6)throw Error('That file is too big. Save just the machine list on its own.');
  const pages=await Sheet.read(new Uint8Array(await f.arrayBuffer()));if(!pages.length)throw Error('That file is empty.');
  sheet={name:f.name,pages,customer:''};let best=0,score=-1;pages.forEach((p,i)=>{const n=Sheet.columns(p.rows).map.filter(Boolean).length*1e5+p.rows.length;if(n>score){score=n;best=i}});useSheet(best);draw();
 };
 if(t.id==='m-page')return async()=>{keepCustomer();useSheet(+t.value);draw()};
 if(t.dataset.column!==undefined)return async()=>{keepCustomer();const c=+t.dataset.column,v=t.value;if(v&&v!=='extra')sheet.map=sheet.map.map(k=>k===v?'':k);sheet.map[c]=v;draw();document.querySelector('[data-column="'+c+'"]')?.focus()};
}
const machineDoing={
 async machine(id){
  const m=machines.find(m=>m.id===id)??{customer:only};
  openBox('<h2>'+(m.id?'Unit '+esc(m.unit):'Add machine')+'</h2><form data-form="machine" data-id="'+esc(m.id)+'" data-version="'+(m.version??'')+'"><p class="error" role="alert"></p><div class="grid">'+
   Object.entries(FIELDS).filter(([k])=>k!=='notes').map(([k,t])=>'<div class="field"><label for="mf-'+k+'">'+t+'</label><input id="mf-'+k+'" data-machine="'+k+'" maxlength="60" autocomplete="off"'+(k==='customer'?' list="mf-customers"':'')+(['customer','unit'].includes(k)?' required':'')+' value="'+esc(m[k])+'"></div>').join('')+'<datalist id="mf-customers">'+customers().map(c=>'<option value="'+esc(c)+'">').join('')+'</datalist></div>'+
   '<div class="field"><label for="mf-notes">Notes the tech sees</label><textarea id="mf-notes" data-machine="notes" maxlength="500">'+esc(m.notes)+'</textarea></div>'+
   '<h2>Anything else worth keeping</h2><p class="muted">Seal kits, part numbers, cylinder sizes. The tech sees these too.</p><div id="mf-extra">'+(m.extra??[]).map(extraRow).join('')+extraRow()+'</div>'+btn('Add another','moreextra','link')+
   '<p></p><div class="row"><button class="primary">Save</button>'+btn('Cancel','closebox','link')+(m.id?btn('Remove','dropmachine','link danger',m.id):'')+'</div></form>');
  box.classList.add('wide');box.then=()=>box.classList.remove('wide');
 },
 moreextra(){$('#mf-extra').insertAdjacentHTML('beforeend',extraRow());$('#mf-extra').lastElementChild.firstElementChild.focus()},
 dropmachine(id){const m=machines.find(m=>m.id===id);openBox('<h2>Remove unit '+esc(m.unit)+'?</h2><p>'+esc(m.customer)+' · '+esc(named(m))+'</p><p>Jobs already done on it aren’t touched.</p><p class="error" role="alert"></p><div class="row">'+btn('Remove','dropmachinenow','primary',id)+btn('Cancel','closebox','link')+'</div>')},
 async dropmachinenow(id){await call('machines/remove',{ids:[id]});await loadMachines();closeBox();draw();toast('Removed')},
 clearcustomer(){openBox('<h2>Remove all '+esc(only)+' machines?</h2><p>'+plural(machines.filter(m=>m.customer===only).length)+' will be removed. Download the list first if you might want them back.</p><p class="error" role="alert"></p><div class="row">'+btn('Remove them all','clearcustomernow','primary')+btn('Cancel','closebox','link')+'</div>')},
 async clearcustomernow(){const r=await call('machines/remove',{ids:machines.filter(m=>m.customer===only).map(m=>m.id)});only='';await loadMachines();closeBox();draw();toast('Removed '+plural(r.removed))},
 moremachines(){limit+=300;showRows()},
 importsheet(){sheet={};draw();scrollTo(0,0)},
 stopimport(){sheet=null;draw()},
 backtocolumns(){sheet.preview=null;draw()},
 savelist(){
  const names=[...new Map(machines.flatMap(m=>m.extra??[]).map(x=>[x.name.toLowerCase(),x.name])).values()],keys=Object.keys(FIELDS);
  const file=Sheet.write([[...Object.values(FIELDS),...names.map(n=>'Extra: '+n)],...machines.map(m=>[...keys.map(k=>m[k]),...names.map(n=>m.extra?.find(x=>x.name.toLowerCase()===n.toLowerCase())?.text)])]);
  const a=document.createElement('a');a.href=URL.createObjectURL(file);a.download='carol-lake-machines.xlsx';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
 }
};
const machineForms={
 async machine(f){
  const m=Object.fromEntries([...f.querySelectorAll('[data-machine]')].map(e=>[e.dataset.machine,e.value]));
  m.extra=[...f.querySelectorAll('.extra')].map(r=>({name:r.children[0].value,text:r.children[1].value}));
  const half=m.extra.find(x=>!x.name.trim()!==!x.text.trim());if(half)throw Error('Fill in both boxes for “'+(half.name||half.text).trim()+'”, or clear it.');
  await call('machines/save',{...m,...(f.dataset.id&&{id:f.dataset.id,version:Number(f.dataset.version)})});await loadMachines();closeBox();draw();toast('Saved');
 },
 async sheetlook(){keepCustomer();if(!sheet.map.includes('unit'))throw Error('Choose which column has the unit number.');await loadMachines();lookOver();draw();scrollTo(0,0)},
 async sheetsave(){
  const skip=new Set([...document.querySelectorAll('[data-change]:not(:checked)')].map(e=>e.dataset.change)),p=sheet.preview,rows=[...p.added,...p.changed.map(c=>c.row)].filter(m=>!skip.has(keyOf(m)));
  if(!rows.length)throw Error('Nothing is ticked to save.');
  const r=await call('machines/import',{rows});sheet=null;query=only='';await loadMachines();draw();scrollTo(0,0);toast(r.added+' added, '+r.changed+' changed');
 }
};
