'use strict';
const $=s=>document.querySelector(s),esc=x=>String(x??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const b64=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,''),unb64=t=>Uint8Array.from(atob(t.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
const ROLES={technician:['Technician','Does inspections and assembly. Can’t sign off QC without a QC reviewer’s PIN.'],qc:['QC reviewer','Everything a technician does, plus QC sign-off.'],admin:['Admin','Everything above, plus this site: adding techs and changing shop settings.'],owner:['Owner','Everything, including adding admins and other owners.']};
const SECTIONS=['Job & equipment (start of job)','Receiving','Wash & prep','Disassembly','Rod inspection','Tube inspection','Head / gland','Piston inspection','Critical dimensions','Parts & repairs'];
const LIMITS=[['eyeOval','Rod-eye and tube-eye bore, X to Y difference','mm'],['bearingOval','Bearing ID, X to Y difference','mm'],['tubeOval','Tube bore, X to Y difference','mm'],['headOval','Gland rod bore, X to Y difference','mm'],['pistonOval','Piston OD, X to Y difference','mm'],['rodGap','Rod to gland clearance','mm'],['pistonGap','Piston to tube clearance','mm'],['rodRa','Rod surface roughness','µm'],['tubeRa','Tube surface roughness','µm'],['torque','Torque difference from specified','%']];
let all=null,tab='people',busy=false;
let invite=/^\/join/.test(location.pathname)?'':location.hash.slice(1);

async function call(name,body={}){
 let r;try{r=await fetch('/v1/'+name,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})}catch{throw Error('No connection. Check your internet and try again.')}
 const out=await r.json().catch(()=>({error:'Something went wrong. Try again.'}));
 if(!r.ok){if(r.status===401&&all){all=null;closeBox();entry(out.error)}throw Error(out.error)}
 return out;
}
const toast=t=>{const e=$('#toast');e.textContent=t;e.classList.add('show');clearTimeout(toast.t);toast.t=setTimeout(()=>e.classList.remove('show'),3200)};
const ago=t=>{const m=Math.round((Date.now()-t)/6e4);return m<2?'just now':m<60?m+' min ago':m<1440?Math.round(m/60)+' h ago':m<2880?'yesterday':Math.round(m/1440)+' days ago'};
const when=t=>new Date(t).toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const thisDevice=()=>/iPhone/.test(navigator.userAgent)?'iPhone':/iPad/.test(navigator.userAgent)?'iPad':/Mac/.test(navigator.userAgent)?'Mac':/Windows/.test(navigator.userAgent)?'Windows laptop':/Android/.test(navigator.userAgent)?'Android phone':'This device';

/* Sign-in with the device's own fingerprint, face or PIN. No passwords. */
const friendly=e=>e.name==='NotAllowedError'?'Sign-in was cancelled or timed out. Try again.':e.name==='InvalidStateError'?'This device is already set up. Sign in instead.':e.message;
async function register(how){
 if(!window.PublicKeyCredential)throw Error('This browser can’t sign in here. Use an up-to-date Chrome, Edge or Safari.');
 const o=await call('passkey/options',how);
 const c=await navigator.credentials.create({publicKey:{challenge:unb64(o.challenge),rp:o.rp,user:{...o.user,id:unb64(o.user.id)},pubKeyCredParams:[{type:'public-key',alg:-7},{type:'public-key',alg:-257}],excludeCredentials:o.exclude.map(x=>({type:'public-key',id:unb64(x.id)})),authenticatorSelection:{residentKey:'required',userVerification:'required'},timeout:240000,attestation:'none'}});
 const r=c.response;return call('passkey/save',{ticket:o.id,id:b64(c.rawId),clientData:b64(r.clientDataJSON),authData:b64(r.getAuthenticatorData()),publicKey:b64(r.getPublicKey()),alg:r.getPublicKeyAlgorithm(),label:thisDevice()});
}
async function signIn(){
 if(!window.PublicKeyCredential)throw Error('This browser can’t sign in here. Use an up-to-date Chrome, Edge or Safari.');
 const o=await call('signin/options'),c=await navigator.credentials.get({publicKey:{challenge:unb64(o.challenge),rpId:o.rpId,userVerification:'required',timeout:240000}}),r=c.response;
 await call('signin',{ticket:o.id,id:b64(c.rawId),clientData:b64(r.clientDataJSON),authData:b64(r.authenticatorData),signature:b64(r.signature)});
}
const shell=inner=>'<div class="entry"><div class="logo"><img src="/logo.jpg" alt="Carol Lake Hydraulics &amp; Machining"></div><div class="card">'+inner+'</div></div>';
function entry(error=''){
 const bad='<p class="error" role="alert">'+esc(error)+'</p>';
 if(invite){$('#app').innerHTML=shell('<h1>Set up your sign-in</h1><p>This device’s fingerprint, face or PIN will be your key. There is no password to remember.</p>'+bad+'<button class="primary" data-do="invited">Set up on this device</button>');return}
 $('#app').innerHTML=shell('<h1>Shop admin</h1><p>Use your fingerprint, face or device PIN.</p>'+bad+'<button class="primary" data-do="signin">Sign in</button><details><summary>Lost your device?</summary><form data-form="recover" class="field"><label for="rec">Recovery code</label><input id="rec" autocomplete="off" required><p></p><button>Use code</button></form></details>');
}
function setup(ready){
 $('#app').innerHTML=shell(ready?'<h1>First-time setup</h1><p>You’ll be the owner. This device’s fingerprint, face or PIN becomes your key.</p><p class="error" role="alert"></p><form data-form="setup"><div class="field"><label for="su-name">Your name</label><input id="su-name" required maxlength="60" autocomplete="name"></div><div class="field"><label for="su-code">Setup code</label><input id="su-code" type="password" required autocomplete="off"><small>The one you typed in at the hosting company.</small></div><button class="primary">Create my sign-in</button></form>':
  '<h1>Almost there</h1><p>Add a secret named <b>SETUP_CODE</b>, at least 12 characters long, at the hosting company. Then refresh this page.</p>');
}
function showCodes(codes,then){
 openBox('<h2>Save your recovery codes</h2><p>If you lose this device, one of these gets you back in. Each works once. Print them and keep them somewhere safe. They won’t be shown again.</p><div class="codes">'+codes.map(c=>'<div>'+c+'</div>').join('')+'</div><div class="row"><button data-do="copycodes">Copy</button><button data-do="savecodes">Download</button><button class="primary" data-do="closebox">I’ve saved them</button></div>');
 showCodes.text='Carol Lake Inspects admin recovery codes\n'+location.origin+'\n\n'+codes.join('\n')+'\n';box.dataset.keep='1';box.then=then;
}

/* Pages */
const box=$('#box');
const openBox=html=>{delete box.dataset.keep;box.then=null;box.innerHTML=html;if(!box.open)box.showModal()};
const closeBox=()=>{if(box.open)box.close()};
box.addEventListener('close',()=>{const then=box.then;box.then=null;then?.()});
box.addEventListener('cancel',e=>{if(box.dataset.keep)e.preventDefault()});
async function refresh(){all=await call('all');draw()}
const btn=(text,act,cls='',arg='')=>'<button class="'+cls+'" data-do="'+act+'" data-id="'+esc(arg)+'">'+text+'</button>';
function draw(){
 if(!all)return;
 const tabs={people:'People',settings:'Shop settings',log:'Activity',mine:'My sign-in'};
 $('#app').innerHTML='<div class="top"><img src="/logo.jpg" alt=""><b>Carol Lake Inspects · Admin</b><span class="who">'+esc(all.me.name)+' · '+ROLES[all.me.role][0]+btn('Sign out','signout','link')+'</span></div><nav aria-label="Pages">'+Object.entries(tabs).map(([k,t])=>'<button data-do="tab" data-id="'+k+'"'+(tab===k?' aria-current="page"':'')+'>'+t+'</button>').join('')+'</nav><main>'+
  (all.owners<2&&all.me.role==='owner'?'<div class="note"><b>Add a second owner.</b> If you lose your device and your codes, they can let you back in. '+btn('Add an owner','add','link','owner')+'</div>':'')+pages[tab]()+'</main>';
}
const pages={
 people(){
  const row=p=>'<div class="person'+(p.active?'':' off')+'"><div><h3>'+esc(p.name)+(p.id===all.me.id?' <small>(you)</small>':'')+'</h3><span class="role">'+ROLES[p.role][0]+(p.active?'':' · turned off')+'</span>'+(p.active&&p.role==='qc'&&!p.pin?'<br><small>No QC PIN yet. Tap Edit to make one.</small>':'')+'</div><div>'+
   (!p.active?'<small>Every iPad they used is locked. Saved jobs stay on it.</small>':(p.devices.length?p.devices.map(d=>'<div class="pad"><span>'+esc(d.name)+'<small>'+(d.state==='off'?'Turned off':'Last seen '+ago(d.seen)+(d.build?' · build '+esc(d.build):''))+'</small></span>'+(p.editable||p.id===all.me.id?btn('Change','device','link',d.id):'')+'</div>').join(''):'<small>No iPad connected yet.</small>'))+'</div><div class="row">'+
   (p.active&&(p.editable||p.id===all.me.id)?btn('Connect iPad','qr',p.devices.length?'':'primary',p.id):'')+(p.editable?btn('Edit','edit','',p.id):'')+'</div></div>';
  const on=all.people.filter(p=>p.active),off=all.people.filter(p=>!p.active);
  return '<div class="head"><div><h1>People</h1><p>Who can use the app, and what they can do.</p></div>'+btn('Add person','add','primary')+'</div><section class="card">'+on.map(row).join('')+'</section>'+(off.length?'<details><summary>'+off.length+' turned off</summary><section class="card">'+off.map(row).join('')+'</section></details>':'');
 },
 settings(){
  const s=all.settings,l=s.limits??{};
  return '<div class="head"><div><h1>Shop settings</h1><p>Connected iPads pick these up the next time they’re online.</p></div></div>'+
  '<form class="card" data-form="recipients"><h2>Report emails</h2><p class="muted">Each submitted report goes to these people. Leave it empty to let each iPad use its own list.</p><div class="field"><label for="rcp">One email per line</label><textarea id="rcp" spellcheck="false">'+esc((s.recipients??[]).join('\n'))+'</textarea></div><button class="primary">Save emails</button></form>'+
  '<form class="card" data-form="limits"><h2>Shop limits</h2><p class="muted">The app points out anything over these. Leave a box empty to skip that check. The 15 thou bent-rod rule is always on.</p><div class="grid">'+LIMITS.map(([k,t,u])=>'<div class="field"><label for="l-'+k+'">'+t+' ('+u+')</label><input id="l-'+k+'" data-limit="'+k+'" data-unit="'+u+'" type="number" min="0" step="any" value="'+esc(l[k])+'"><small id="in-'+k+'">'+inches(l[k],u)+'</small></div>').join('')+'</div><button class="primary">Save limits</button></form>'+
  '<section class="card"><h2>Watch-for notes</h2><p class="muted">Techs see these when the cylinder type and brand match.</p>'+(s.watch??[]).map(n=>'<div class="watch"><span>'+esc(n.text)+'<br><small>'+esc([n.brand,n.cyl].filter(Boolean).join(' · ')||'Every cylinder')+' · '+esc(SECTIONS[n.i])+'</small></span>'+btn('Remove','unwatch','link danger',n.id)+'</div>').join('')+
  '<form data-form="watch"><p></p><div class="grid"><div class="field"><label for="w-cyl">Cylinder type</label><input id="w-cyl" maxlength="60" placeholder="Leave empty for all"></div><div class="field"><label for="w-brand">Brand / model</label><input id="w-brand" maxlength="60" placeholder="Leave empty for all"></div><div class="field"><label for="w-i">Show it on</label><select id="w-i">'+SECTIONS.map((x,i)=>'<option value="'+i+'">'+esc(x)+'</option>').join('')+'</select></div></div><div class="field"><label for="w-text">What to watch for</label><input id="w-text" maxlength="300" required></div><button>Add note</button></form></section>'+
  '<form class="card" data-form="offlineDays"><h2>Time without internet</h2><p class="muted">An iPad keeps working offline. After this many days it asks to connect once, so someone you turned off can’t stay offline forever.</p><div class="row"><select id="off-days" aria-label="Days without internet">'+[1,3,7,14,30].map(n=>'<option value="'+n+'"'+(s.offlineDays===n?' selected':'')+'>'+n+(n===1?' day':' days')+'</option>').join('')+'</select><button class="primary">Save</button></div></form>';
 },
 log(){return '<div class="head"><div><h1>Activity</h1><p>Who changed what.</p></div></div><section class="card"><dl class="log">'+all.log.map(x=>'<dt>'+when(x.at)+'</dt><dd><b>'+esc(x.who)+'</b> '+esc(x.what)+'</dd>').join('')+'</dl></section>'},
 mine(){
  return '<div class="head"><div><h1>My sign-in</h1><p>The devices that can open this site as you.</p></div>'+btn('Add this device','addkey','primary')+'</div><section class="card">'+all.passkeys.map(k=>'<div class="watch"><span>'+esc(k.label)+'<br><small>Added '+when(k.created)+(k.used?' · last used '+ago(k.used):'')+'</small></span>'+(all.passkeys.length>1?btn('Remove','dropkey','link danger',k.id):'')+'</div>').join('')+'</section><section class="card"><h2>Recovery codes</h2><p>'+all.recoveryLeft+' of 8 left. Making new ones cancels the old ones.</p>'+btn('Make new codes','newcodes')+'</section>'+
  '<section class="card"><h2>Another device</h2><p>To sign in on your phone or another laptop, make a one-time link and open it there.</p>'+btn('Make a link','sitelink','',all.me.id)+'</section>';
 }
};
const inches=(v,u)=>u==='mm'&&Number(v)>0?'= '+Number((v/25.4).toFixed(4))+' in':'';
const personOf=id=>all.people.find(p=>p.id===id);
const rolePicker=chosen=>'<div class="roles" role="group" aria-label="What they can do">'+Object.entries(ROLES).filter(([k])=>all.me.role==='owner'||!['admin','owner'].includes(k)).map(([k,[n,t]])=>'<button type="button" data-do="role" data-id="'+k+'" aria-pressed="'+(k===chosen)+'"><b>'+n+'</b><small>'+t+'</small></button>').join('')+'</div>';
const roleChosen=()=>box.querySelector('[data-do=role][aria-pressed=true]')?.dataset.id;
const saveSetting=async(key,value)=>{await call('settings',{key,value,version:all.versions[key]});await refresh();toast('Saved')};

const doing={
 async signin(){await signIn();await refresh()},
 async invited(){const r=await register({via:'invite',code:invite});invite='';history.replaceState(null,'','/');await refresh();if(r.codes)showCodes(r.codes)},
 async signout(){await call('signout');all=null;entry()},
 tab(id){tab=id;draw();scrollTo(0,0)},
 closebox(){closeBox()},
 copycodes(){navigator.clipboard.writeText(showCodes.text).then(()=>toast('Copied'),()=>toast('Couldn’t copy. Use Download.'))},
 savecodes(){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([showCodes.text],{type:'text/plain'}));a.download='carol-lake-recovery-codes.txt';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)},
 role(id,el){for(const b of box.querySelectorAll('[data-do=role]'))b.setAttribute('aria-pressed',b===el)},
 add(role){openBox('<h2>Add person</h2><form data-form="add"><p class="error" role="alert"></p><div class="field"><label for="p-name">Name</label><input id="p-name" required maxlength="60" autocomplete="off"></div>'+rolePicker(role||'technician')+'<div class="row"><button class="primary">Add</button>'+btn('Cancel','closebox','link')+'</div></form>');$('#p-name').focus()},
 edit(id){const p=personOf(id),me=id===all.me.id;openBox('<h2>'+esc(p.name)+'</h2><form data-form="edit" data-id="'+esc(id)+'"><p class="error" role="alert"></p><div class="field"><label for="p-name">Name</label><input id="p-name" required maxlength="60" value="'+esc(p.name)+'" autocomplete="off"></div>'+(p.active&&!me?rolePicker(p.role):'')+'<div class="row"><button class="primary">Save</button>'+btn('Cancel','closebox','link')+'</div></form><p></p><div class="row">'+
  (p.active&&p.role!=='technician'?btn(p.pin?'New QC PIN':'Make a QC PIN','pin','',id):'')+(p.active&&['admin','owner'].includes(p.role)&&!me?btn('Link to this site','sitelink','',id):'')+(me?'':p.active?btn('Turn off access','turnoff','danger',id):btn('Turn access back on','turnon','',id))+'</div>')},
 turnoff(id){const p=personOf(id);openBox('<h2>Turn off '+esc(p.name)+'?</h2><p>Their iPad locks the next time it’s online, or after '+all.settings.offlineDays+' days without internet. Jobs saved on it are kept. You can turn them back on any time.</p><p class="error" role="alert"></p><div class="row"><button class="primary" data-do="turnoffnow" data-id="'+esc(id)+'">Turn off</button>'+btn('Cancel','closebox','link')+'</div>')},
 async turnoffnow(id){await call('people/update',{id,active:false});closeBox();await refresh();toast('Access turned off')},
 async turnon(id){await call('people/update',{id,active:true});closeBox();await refresh();toast('Access turned on')},
 async pin(id){const r=await call('people/pin',{id});openBox('<h2>QC PIN for '+esc(personOf(id).name)+'</h2><p class="big">'+r.pin+'</p><p>Give it to them privately. They type it on a technician’s iPad to sign off QC. It won’t be shown again.</p><button class="primary" data-do="closebox">Done</button>');await refresh()},
 async qr(id){
  const r=await call('people/invite',{id,kind:'device'}),p=personOf(id),link=location.origin+'/join#'+r.code,q=qrcode(0,'M');q.addData(link);q.make();
  openBox('<h2>Connect '+esc(p.name)+'’s iPad</h2><p>In the app, tap <b>Connect this iPad</b> and point the camera here.</p><canvas class="qr" role="img" aria-label="Connection code for '+esc(p.name)+'"></canvas><p class="muted">Works once, for 15 minutes. No camera? Copy the link and paste it in the app.</p><div class="linkbox">'+esc(link)+'</div><button class="primary" data-do="closebox">Done</button>');
  const c=box.querySelector('canvas'),n=q.getModuleCount(),k=8,m=4;c.width=c.height=(n+2*m)*k;const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);g.fillStyle='#000';for(let y=0;y<n;y++)for(let x=0;x<n;x++)if(q.isDark(y,x))g.fillRect((x+m)*k,(y+m)*k,k,k);
  box.then=()=>refresh().catch(()=>{});
 },
 async sitelink(id){const r=await call('people/invite',{id,kind:'site'}),link=location.origin+'/#'+r.code;openBox('<h2>One-time link</h2><p>'+(id===all.me.id?'Open this on your other device.':'Send this to '+esc(personOf(id).name)+' only. It lets them set up their own sign-in.')+' It works once, for 24 hours.</p><div class="linkbox">'+esc(link)+'</div><div class="row"><button class="primary" data-do="copylink" data-id="'+esc(link)+'">Copy link</button>'+btn('Done','closebox','link')+'</div>')},
 copylink(link){navigator.clipboard.writeText(link).then(()=>toast('Copied'),()=>toast('Couldn’t copy. Select the link instead.'))},
 device(id){const p=all.people.find(p=>p.devices.some(d=>d.id===id)),d=p.devices.find(d=>d.id===id);openBox('<h2>'+esc(p.name)+'’s '+esc(d.name)+'</h2><p class="error" role="alert"></p>'+(d.state==='off'?'<p>This iPad is locked.</p>'+btn('Turn it back on','devon','primary',id):'<p><b>Lost or stolen?</b> Lock it. Saved jobs stay on it.</p>'+btn('Lock this iPad','devoff','primary',id))+'<p></p><p><b>Done with it?</b> Removing it lets the app open without a sign-in again, for practice.</p><div class="row">'+btn('Remove from the list','devgone','',id)+btn('Cancel','closebox','link')+'</div>')},
 async devoff(id){await call('devices/set',{id,state:'off'});closeBox();await refresh();toast('iPad locked')},
 async devon(id){await call('devices/set',{id,state:'on'});closeBox();await refresh();toast('iPad turned on')},
 async devgone(id){await call('devices/set',{id,state:'released'});closeBox();await refresh();toast('iPad removed')},
 async unwatch(id){await saveSetting('watch',all.settings.watch.filter(n=>n.id!==id))},
 async addkey(){await register({via:'self'});await refresh();toast('This device can sign in now')},
 async dropkey(id){await call('passkeys/remove',{id});await refresh();toast('Removed')},
 async newcodes(){const r=await call('recovery/new');showCodes(r.codes,()=>refresh())}
};
const forms={
 async setup(){const r=await register({via:'setup',code:$('#su-code').value,name:$('#su-name').value});await refresh();if(r.codes)showCodes(r.codes)},
 async recover(){await call('recover',{code:$('#rec').value});tab='mine';await refresh();toast('Signed in. Add this device so you don’t need a code next time.')},
 async add(){const role=roleChosen(),r=await call('people/add',{name:$('#p-name').value,role});closeBox();await refresh();await doing.qr(r.id)},
 async edit(f){const role=roleChosen();await call('people/update',{id:f.dataset.id,name:$('#p-name').value,...(role?{role}:{})});closeBox();await refresh();toast('Saved')},
 async recipients(){await saveSetting('recipients',$('#rcp').value.split(/[\s,;]+/).filter(Boolean))},
 async limits(){await saveSetting('limits',Object.fromEntries([...document.querySelectorAll('[data-limit]')].map(e=>[e.dataset.limit,e.value])))},
 async watch(){await saveSetting('watch',[...(all.settings.watch??[]),{cyl:$('#w-cyl').value,brand:$('#w-brand').value,i:Number($('#w-i').value),text:$('#w-text').value}])},
 async offlineDays(){await saveSetting('offlineDays',Number($('#off-days').value))}
};
async function run(fn,near){
 if(busy)return;busy=true;const old=near?.disabled;if(near)near.disabled=true;
 try{await fn()}catch(e){const text=friendly(e),spot=(box.open?box:$('#app')).querySelector('.error');if(spot)spot.textContent=text;else toast(text)}
 finally{busy=false;if(near?.isConnected)near.disabled=old}
}
document.addEventListener('click',e=>{const b=e.target.closest('[data-do]');if(b)run(()=>doing[b.dataset.do](b.dataset.id,b),b)});
document.addEventListener('submit',e=>{e.preventDefault();const f=e.target;run(()=>forms[f.dataset.form](f),f.querySelector('button:not([type=button]):not([data-do])'))});
document.addEventListener('input',e=>{const k=e.target.dataset.limit;if(k)$('#in-'+k).textContent=inches(e.target.value,e.target.dataset.unit)});

(async()=>{
 if(/^\/join/.test(location.pathname)){$('#app').innerHTML=shell('<h1>One more step</h1><p>This code is for the Carol Lake Inspects app. Open the app, tap <b>Connect this iPad</b>, and scan the code there.</p>');return}
 try{const s=await call('state');if(invite)entry();else if(s.setup)setup(s.setupReady);else if(s.me)await refresh();else entry()}catch(e){entry(e.message)}
})();
