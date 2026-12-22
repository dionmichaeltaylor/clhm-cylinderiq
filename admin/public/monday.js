'use strict';
/* Monday connections. Each admin has their own API token. Everyone else files reports through one admin. */
let mondayFound=null;
const MONDAY_TROUBLE={refused:'Monday stopped accepting this token. Paste a new one below.',forbidden:'This Monday account was not allowed to open or change a board. Check its access in Monday.'};
const mondayOf=id=>all.monday.find(m=>m.person===id);
function tokenForm(p,m){
 const mine=p.id===all.me.id;
 return '<details'+(m&&!m.problem?'':' open')+'><summary>'+(m?'Change the token':mine?'Connect your Monday':'Connect Monday for '+esc(p.name))+'</summary><ol class="how"><li>In Monday'+(mine?'':', signed in as '+esc(p.name))+', click the profile picture, then <b>Developers</b>.</li><li>Click <b>API token</b>, then <b>Show</b>, and copy it.</li><li>Paste it here.</li></ol>'+
  '<form data-form="mondaytoken" data-id="'+esc(p.id)+'"><div class="field"><label for="t-'+esc(p.id)+'">API token</label><input id="t-'+esc(p.id)+'" type="password" required maxlength="2000" autocomplete="off" spellcheck="false"><small>It works like a password, so don’t send it to anyone. It’s never shown again after you save.</small></div><button class="primary">Connect</button></form></details>';
}
function mondayCard(p){
 const m=mondayOf(p.id),mine=p.id===all.me.id,head='<h2>'+(mine?'Your Monday':esc(p.name)+'’s Monday')+'</h2><p class="error" role="alert"></p>';
 if(!m)return '<section class="card">'+head+'<p>Not connected yet.</p>'+tokenForm(p)+'</section>';
 const state=(m.problem?'<p class="error">'+esc(MONDAY_TROUBLE[m.problem]??'')+'</p>':'')+'<p>Connected as <b>'+esc(m.account.name)+'</b>'+(m.account.account?' at '+esc(m.account.account):'')+'. '+(m.on===1?'1 board is':m.on+' boards are')+' used. New files show this name on Monday.</p>';
 if(!m.editable)return '<section class="card">'+head+state+'</section>';
 return '<section class="card" data-monday="'+esc(m.person)+'">'+head+state+
  '<form data-form="mondayfind" data-id="'+esc(m.person)+'"><div class="field"><label for="e-'+esc(m.person)+'">Try a job number</label><input id="e-'+esc(m.person)+'" inputmode="numeric" maxlength="8" autocomplete="off" placeholder="58123" required></div><button>Find it</button></form><div data-found="'+esc(m.person)+'">'+(mondayFound?.person===m.person?mondayFound.html:'')+'</div><p></p>'+
  '<details><summary>Boards ('+m.on+' of '+m.boards.length+')</summary><p class="muted">Only boards with an <b>E2 Order#</b> column and a <b>Documents</b> column are listed. Leave out boards that list the same jobs a second time, such as a production board.</p><form data-form="mondayboards" data-id="'+esc(m.person)+'">'+m.boards.map(b=>'<label class="tick"><input type="checkbox" value="'+esc(b.id)+'"'+(b.on?' checked':'')+'> '+esc(b.name)+(b.space?' <small>'+esc(b.space)+'</small>':'')+'</label>').join('')+'<div class="row"><button class="primary">Save boards</button>'+btn('Look for new boards','mondayrefresh','',m.person)+'</div></form></details>'+
  tokenForm(p,m)+'<p></p>'+btn('Disconnect','mondayremove','link danger',m.person)+'</section>';
}
function mondayPage(){
 const admins=all.people.filter(p=>p.active&&['admin','owner'].includes(p.role)),me=admins.find(p=>p.id===all.me.id),others=admins.filter(p=>p!==me&&(all.me.role==='owner'||mondayOf(p.id))),staff=all.people.filter(p=>p.active&&!mondayOf(p.id)),names=all.monday.map(m=>[m.person,m.name]);
 const sole=names.length===1?names[0][1]:'';
 return '<div class="head"><div><h1>Monday</h1><p>A submitted report goes in the Documents column of its job, as well as by email. Files are only added, never replaced or removed.</p></div></div>'+mondayCard(me)+
  (names.length?'<section class="card"><h2>Who files through whom</h2><p class="muted">Each person’s reports go through this admin’s Monday. Admins with their own connection use their own.</p><p class="error" role="alert"></p>'+(staff.length?staff.map(p=>'<div class="watch"><label for="via-'+esc(p.id)+'">'+esc(p.name)+' <small>'+ROLES[p.role][0]+'</small></label><select id="via-'+esc(p.id)+'" data-through="'+esc(p.id)+'"'+(p.editable||p.id===all.me.id?'':' disabled')+'><option value="">'+(sole?esc(sole)+' (the only one)':'Choose an admin')+'</option>'+names.map(([id,n])=>'<option value="'+esc(id)+'"'+(p.through===id?' selected':'')+'>'+esc(n)+'</option>').join('')+(p.through&&!mondayOf(p.through)?'<option selected disabled>Admin not connected</option>':'')+'</select></div>').join(''):'<p>Everyone has their own connection.</p>')+'</section>':'')+
  others.map(mondayCard).join('');
}
const foundHTML=(job,items)=>!items.length?'<p><b>No job '+esc(job)+' on the chosen boards.</b> Check the E2 Order# on Monday.</p>':(items.length>1?'<p><b>'+items.length+' items have this number.</b> The iPad will ask which one the first time.</p>':'')+items.map(x=>'<div class="watch"><span><b>'+esc(x.name)+'</b><br><small>'+esc(['Board '+x.place,'E2 '+x.e2,x.received&&'Received '+x.received].filter(Boolean).join(' · '))+'</small></span></div>').join('');
function mondayChange(t){
 if(!t.dataset?.through)return;
 return async()=>{await call('monday/through',{id:t.dataset.through,admin:t.value});await refresh();toast('Saved')};
}
const mondayDoing={
 async mondayrefresh(id){await call('monday/refresh',{person:id});await refresh();toast('Boards are up to date')},
 mondayremove(id){openBox('<h2>Disconnect Monday?</h2><p>Reports from '+(id===all.me.id?'you':esc(personOf(id).name))+' and anyone set to this connection stop going to Monday. They’re still emailed. Files already on Monday stay there.</p><p class="error" role="alert"></p><div class="row">'+btn('Disconnect','mondayremovenow','primary',id)+btn('Cancel','closebox','link')+'</div>')},
 async mondayremovenow(id){await call('monday/remove',{person:id});closeBox();await refresh();toast('Disconnected')}
};
const mondayForms={
 async mondaytoken(f){await call('monday/connect',{person:f.dataset.id,token:f.querySelector('input').value});mondayFound=null;await refresh();toast('Connected')},
 async mondayboards(f){const list=[...f.querySelectorAll('input')],ids=on=>list.filter(b=>b.checked===on).map(b=>b.value);await call('monday/boards',{person:f.dataset.id,on:ids(true),off:ids(false),version:mondayOf(f.dataset.id).version});await refresh();toast('Saved')},
 async mondayfind(f){const person=f.dataset.id,job=f.querySelector('input').value.trim(),r=await call('monday/find',{person,job});mondayFound={person,html:foundHTML(job,r.items)};document.querySelector('[data-found="'+person+'"]').innerHTML=mondayFound.html}
};
