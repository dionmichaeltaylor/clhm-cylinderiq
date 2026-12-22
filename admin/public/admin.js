'use strict';
const $=s=>document.querySelector(s),esc=x=>String(x??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const b64=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,''),unb64=t=>Uint8Array.from(atob(t.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
const ROLES={technician:['Technician','Uses the app: inspections, assembly, QC sign-off and reports.'],admin:['Admin','Everything above, plus this site: adding techs and changing shop settings.'],owner:['Owner','Everything, including adding admins and other owners.']};
const DUTIES={open:['Coordinator','Opens jobs. They go to the receiver by themselves'],receiving:['Receiver','Photos, ports and what they notice, then on to a tech'],disassembly:['Tech','Disassembly and assembly'],bore:['Machinist','Gets the bores a tech asks to have measured'],qc:['QC','Looks over a disassembly before it can be submitted'],support:['Shop support','Paint and the shipping check']};
// Shop support covers both paint and shipping.
const jobRoles=list=>[...new Set(list.map(k=>k==='paint'||k==='shipping'?'support':k))].filter(k=>DUTIES[k]);
const SECTIONS=['Job & equipment (start of job)','Receiving','Wash & prep','Disassembly','Rod inspection','Tube inspection','Head / gland','Piston inspection','Critical dimensions','Parts & repairs'];
const COMPANIES={clhm:['Carol Lake Hydraulics & Machining','Cylinders'],clmw:['Carol Lake Metal Works','Buckets and blades. There’s nothing to open here yet']},SHORT={clhm:'CLHM',clmw:'CLMW'};
const LIMITS=[['eyeOval','Rod-eye and tube-eye bore, X to Y difference','mm'],['bearingOval','Bearing ID, X to Y difference','mm'],['tubeOval','Tube bore, X to Y difference','mm'],['headOval','Gland rod bore, X to Y difference','mm'],['pistonOval','Piston OD, X to Y difference','mm'],['rodGap','Rod to gland clearance','mm'],['pistonGap','Piston to tube clearance','mm'],['rodRa','Rod surface roughness','µm'],['tubeRa','Tube surface roughness','µm'],['torque','Torque difference from specified','%']];
let all=null,tab='people',busy=false;
let invite=location.hash.slice(1);

async function call(name,body={}){
 let r;try{r=await fetch('/v1/'+name,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})}catch{throw Error('No connection. Check your internet and try again.')}
 const out=await r.json().catch(()=>({error:'Something went wrong. Try again.'}));
 if(!r.ok){if(r.status===401&&all){all=null;closeBox();entry(out.error)}throw Object.assign(Error(out.error),{code:out.code})}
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
function setup(ready,issue){
 $('#app').innerHTML=shell(ready?'<h1>First-time setup</h1><p>You’ll be the owner. This device’s fingerprint, face or PIN becomes your key.</p><p class="error" role="alert"></p><form data-form="setup"><div class="field"><label for="su-name">Your name</label><input id="su-name" required maxlength="60" autocomplete="name"></div><div class="field"><label for="su-code">Setup code</label><input id="su-code" type="password" required autocomplete="off"><small>The one you typed in at the hosting company.</small></div><button class="primary">Create my sign-in</button></form>':
  '<h1>Almost there</h1><p>'+(issue==='short'?'Your <b>SETUP_CODE</b> arrived, but it’s too short. Change it to at least 12 characters in Cloudflare, then refresh this page.':'This site can’t see a <b>SETUP_CODE</b> yet. In Cloudflare, add it as a secret under <b>Settings</b>, <b>Variables and Secrets</b>. Don’t use the list inside the Build section. Then refresh this page.')+'</p>');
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
const btn=(text,act,cls='',arg='')=>'<button type="button" class="'+cls+'" data-do="'+act+'" data-id="'+esc(arg)+'">'+text+'</button>';
function draw(){
 if(!all)return;
 const tabs={people:'People',machines:'Machines',history:'History',jobs:'Job backups',monday:'Monday',settings:'Shop settings',log:'Activity',mine:'My sign-in'};
 $('#app').innerHTML='<div class="top"><img src="/logo.jpg" alt=""><b>Carol Lake Inspects · Admin</b><span class="who">'+esc(all.me.name)+' · '+ROLES[all.me.role][0]+btn('Sign out','signout','link')+'</span></div><nav aria-label="Pages">'+Object.entries(tabs).map(([k,t])=>'<button data-do="tab" data-id="'+k+'"'+(tab===k?' aria-current="page"':'')+'>'+t+'</button>').join('')+'</nav><main>'+
  (all.owners<2&&all.me.role==='owner'?'<div class="note"><b>Add a second owner.</b> If you lose your device and your codes, they can let you back in. '+btn('Add an owner','add','link','owner')+'</div>':'')+pages[tab]()+'</main>';
}
const pages={
 machines:()=>machinesPage(),
 jobs:()=>jobsPage(),
 history:()=>historyPage(),
 monday:()=>mondayPage(),
 people(){
  const row=p=>'<div class="person'+(p.active?'':' off')+'"><div><h3>'+esc(p.name)+(p.id===all.me.id?' <small>(you)</small>':'')+'</h3><span class="role">'+ROLES[p.role][0]+(p.active?'':' · turned off')+'</span>'+(p.active?'<small class="does">'+esc(jobRoles(p.duties).map(k=>DUTIES[k][0]).join(' · ')||'No jobs chosen')+'<br>'+p.companies.map(k=>SHORT[k]).join(' and ')+(p.email?' · '+esc(p.email):'')+(p.login==='set'?'':'<br>'+(p.login==='starter'?'Hasn’t used the starter password yet':p.login==='late'?'The starter password ran out':'No password yet'))+'</small>':'')+'</div><div>'+
   (!p.active?'<small>Every iPad they used is locked. Saved jobs stay on it.</small>':(p.devices.length?p.devices.map(d=>'<div class="pad"><span>'+esc(d.name)+'<small>'+(d.state==='off'?'Turned off':'Last seen '+ago(d.seen)+(d.build?' · build '+esc(d.build):''))+'</small></span>'+(p.editable||p.id===all.me.id?btn('Change','device','link',d.id):'')+'</div>').join(''):'<small>Not signed in on any device.</small>'))+'</div><div class="row">'+
   (p.active&&(p.editable||p.id===all.me.id)?(p.email?btn(p.login==='none'?'Give a password':p.login==='set'?'Reset password':'New starter password','password',p.login==='none'?'primary':'',p.id):btn('Add work email','edit','primary',p.id)):'')+(p.editable?btn('Edit','edit','',p.id):'')+'</div></div>';
  const on=all.people.filter(p=>p.active),off=all.people.filter(p=>!p.active);
  const qc=on.filter(p=>p.duties.includes('qc'));
  return '<div class="head"><div><h1>People</h1><p>Who can use the app, and what they do in it.</p></div>'+btn('Add person','add','primary')+'</div><p class="muted">'+(qc.length?'A disassembly can’t be submitted until '+esc(qc.map(p=>p.name).join(' or '))+' does the QC check. Nobody checks their own'+(all.settings.testing?', except admins and owners while handoff testing is on':'')+'.':'No one does QC checks yet, so a disassembly goes straight out when the tech submits it. To turn checks on, edit a person and tick QC.')+'</p><section class="card testing"><h2>Handoff testing is '+(all.settings.testing?'on':'off')+'</h2><p class="muted">'+(all.settings.testing?'Admins and owners can do their own QC check, so one person can run a whole job. Turn it off before the shop starts using the app.':'Turn this on to run a whole job by yourself. It lets admins and owners do their own QC check.')+'</p>'+btn(all.settings.testing?'Turn off':'Turn on','testing',all.settings.testing?'primary':'')+'</section><section class="card">'+on.map(row).join('')+'</section>'+(off.length?'<details><summary>'+off.length+' turned off</summary><section class="card">'+off.map(row).join('')+'</section></details>':'');
 },
 settings(){
  const s=all.settings,l=s.limits??{};
  return '<div class="head"><div><h1>Shop settings</h1><p>Connected iPads pick these up the next time they’re online.</p></div></div>'+senderCard()+
  '<form class="card" data-form="recipients"><h2>Who gets the reports</h2><p class="muted">Each submitted report goes to these people. Leave it empty to let each iPad use its own list.</p><div class="field"><label for="rcp">One email per line</label><textarea id="rcp" spellcheck="false">'+esc((s.recipients??[]).join('\n'))+'</textarea></div><button class="primary">Save emails</button></form>'+
  '<form class="card" data-form="limits"><h2>Shop limits</h2><p class="muted">The app points out anything over these. Leave a box empty to skip that check. The 15 thou bent-rod rule is always on.</p><div class="grid">'+LIMITS.map(([k,t,u])=>'<div class="field"><label for="l-'+k+'">'+t+' ('+u+')</label><input id="l-'+k+'" data-limit="'+k+'" data-unit="'+u+'" type="number" min="0" step="any" value="'+esc(l[k])+'"><small id="in-'+k+'">'+inches(l[k],u)+'</small></div>').join('')+'</div><button class="primary">Save limits</button></form>'+
  '<section class="card"><h2>Watch-for notes</h2><p class="muted">Techs see these when the cylinder type and brand match.</p>'+(s.watch??[]).map(n=>'<div class="watch"><span>'+esc(n.text)+'<br><small>'+esc([n.brand,n.cyl].filter(Boolean).join(' · ')||'Every cylinder')+' · '+esc(SECTIONS[n.i])+'</small></span>'+btn('Remove','unwatch','link danger',n.id)+'</div>').join('')+
  '<form data-form="watch"><p></p><div class="grid"><div class="field"><label for="w-cyl">Cylinder type</label><input id="w-cyl" maxlength="60" placeholder="Leave empty for all"></div><div class="field"><label for="w-brand">Brand / model</label><input id="w-brand" maxlength="60" placeholder="Leave empty for all"></div><div class="field"><label for="w-i">Show it on</label><select id="w-i">'+SECTIONS.map((x,i)=>i===8?'':'<option value="'+i+'">'+esc(x)+'</option>').join('')+'</select></div></div><div class="field"><label for="w-text">What to watch for</label><input id="w-text" maxlength="300" required></div><button>Add note</button></form></section>'+
  '<section class="card"><h2>Paint colours</h2><p class="muted">The painter is told which colour to use. A black cylinder is always Gloss black. If the report says another colour, that is used.</p>'+(s.paint??[]).map(x=>'<div class="watch"><span>'+esc(x.brand)+'<br><small>'+esc(x.colour)+'</small></span>'+btn('Remove','unpaint','link danger',x.brand)+'</div>').join('')+'<form data-form="paint"><p></p><div class="grid"><div class="field"><label for="pt-brand">Brand</label><input id="pt-brand" maxlength="60" required></div><div class="field"><label for="pt-colour">Colour, as on the can</label><input id="pt-colour" maxlength="60" required></div></div><button>Add colour</button></form></section>'+
  '<form class="card" data-form="offlineDays"><h2>Time without internet</h2><p class="muted">An iPad keeps working offline. After this many days it asks to connect once, so someone you turned off can’t stay offline forever.</p><div class="row"><select id="off-days" aria-label="Days without internet">'+[1,3,7,14,30].map(n=>'<option value="'+n+'"'+(s.offlineDays===n?' selected':'')+'>'+n+(n===1?' day':' days')+'</option>').join('')+'</select><button class="primary">Save</button></div></form>';
 },
 log(){return '<div class="head"><div><h1>Activity</h1><p>Who changed what.</p></div></div><section class="card"><dl class="log">'+all.log.map(x=>'<dt>'+when(x.at)+'</dt><dd><b>'+esc(x.who)+'</b> '+esc(x.what)+'</dd>').join('')+'</dl></section>'},
 mine(){
  return '<div class="head"><div><h1>My sign-in</h1><p>The devices that can open this site as you.</p></div>'+btn('Add this device','addkey','primary')+'</div><section class="card">'+all.passkeys.map(k=>'<div class="watch"><span>'+esc(k.label)+'<br><small>Added '+when(k.created)+(k.used?' · last used '+ago(k.used):'')+'</small></span>'+(all.passkeys.length>1?btn('Remove','dropkey','link danger',k.id):'')+'</div>').join('')+'</section><section class="card"><h2>Recovery codes</h2><p>'+all.recoveryLeft+' of 8 left. Making new ones cancels the old ones.</p>'+btn('Make new codes','newcodes')+'</section>'+
  '<section class="card"><h2>Another device</h2><p>To sign in on your phone or another laptop, make a one-time link and open it there.</p>'+btn('Make a link','sitelink','',all.me.id)+'</section>';
 }
};
function senderCard(){
 const s=all.sender,owner=all.me.role==='owner',state=s?'<p>Every connected iPad sends reports from <b>'+esc(s.address)+'</b>. '+(s.tested?'Last tested '+when(s.tested)+'.':'<b>Not tested yet.</b>')+'</p>':'<p>Not set up yet. Until it is, each iPad uses its own sender.</p>';
 if(!owner)return '<section class="card"><h2>Email sender</h2>'+state+'<p class="muted">Only an owner can change this.</p></section>';
 return '<form class="card" data-form="sender"><h2>Email sender</h2>'+state+'<p class="error" role="alert"></p>'+
  '<details'+(s?'':' open')+'><summary>'+(s?'Change the sender':'Set it up once for every iPad')+'</summary><ol class="how"><li>Use a Gmail account kept only for this app.</li><li>In that account, turn on <a href="https://myaccount.google.com/signinoptions/twosv" target="_blank" rel="noopener">2-Step Verification</a>.</li><li>Make an <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener">app password</a> and enter it here.</li></ol>'+
  '<div class="grid"><div class="field"><label for="s-address">Sender email</label><input id="s-address" type="email" required maxlength="254" autocomplete="off" value="'+esc(s?.address)+'"></div><div class="field"><label for="s-name">Name people see</label><input id="s-name" maxlength="60" autocomplete="off" value="'+esc(s?.name??'Carol Lake Inspects')+'"></div><div class="field"><label for="s-password">App password</label><input id="s-password" type="password" maxlength="200" autocomplete="new-password"'+(s?' placeholder="Saved. Leave empty to keep it."':' required')+'><small>16 letters from Google. It’s never shown again after you save.</small></div><div class="field"><label for="s-host">Mail server</label><input id="s-host" maxlength="200" autocomplete="off" spellcheck="false" placeholder="Leave empty for Gmail" value="'+esc(s&&s.host!=='smtp.gmail.com'?s.host:'')+'"></div></div>'+
  '<div class="row"><button class="primary">Save and send a test</button><button type="button" id="s-anyway" data-do="senderanyway" hidden>Save without a test</button></div></details>'+
  (s?'<p></p><div class="row"><button type="button" data-do="sendertest">Send a test email</button><button type="button" class="link danger" data-do="senderremove">Remove</button></div>':'')+'</form>';
}
const saveSender=async untested=>{
 const v=id=>$('#s-'+id).value,to=v('address').trim();
 try{await call('sender/save',{address:to,name:v('name'),password:v('password'),host:v('host'),version:all.sender?.version??0,...(untested&&{untested:true})})}
 catch(e){const b=$('#s-anyway');if(b)b.hidden=e.code!=='untested';throw e}
 await refresh();toast(untested?'Saved. Send a report from an iPad to check it.':'Test sent to '+to);
};
const inches=(v,u)=>u==='mm'&&Number(v)>0?'= '+Number((v/25.4).toFixed(4))+' in':'';
const personOf=id=>all.people.find(p=>p.id===id);
const rolePicker=chosen=>'<div class="roles" role="group" aria-label="What they can do">'+Object.entries(ROLES).filter(([k])=>all.me.role==='owner'||!['admin','owner'].includes(k)).map(([k,[n,t]])=>'<button type="button" data-do="role" data-id="'+k+'" aria-pressed="'+(k===chosen)+'"><b>'+n+'</b><small>'+t+'</small></button>').join('')+'</div>';
const dutyPicker=on=>'<fieldset class="duties"><legend>Their job in the shop</legend><p class="muted">Tick as many as you like. '+btn('Tick them all','allduties','link')+'</p>'+Object.entries(DUTIES).map(([k,[n,t]])=>'<label><input type="checkbox" data-duty="'+k+'"'+(jobRoles(on).includes(k)?' checked':'')+'><span><b>'+n+'</b><small>'+t+'</small></span></label>').join('')+'</fieldset>';
const companyPicker=on=>'<fieldset class="duties"><legend>Company</legend>'+Object.entries(COMPANIES).map(([k,[n,t]])=>'<label><input type="checkbox" data-company="'+k+'"'+(on.includes(k)?' checked':'')+'><span><b>'+esc(n)+'</b><small>'+t+'</small></span></label>').join('')+'</fieldset>';
const companiesChosen=()=>[...box.querySelectorAll('[data-company]:checked')].map(x=>x.dataset.company);
const emailBox=(email='')=>'<div class="field"><label for="p-email">Work email</label><input id="p-email" type="email" maxlength="254" value="'+esc(email)+'" autocomplete="off" autocapitalize="none"><small>'+(all.sender?'They sign in to the app with it, and get an email the moment work is waiting for them.':'They sign in to the app with it. Alerts start once you set the sending email under Shop settings.')+'</small></div>';
const dutiesChosen=()=>[...box.querySelectorAll('[data-duty]:checked')].flatMap(x=>x.dataset.duty==='support'?['paint','shipping']:[x.dataset.duty]);
const roleChosen=()=>box.querySelector('[data-do=role][aria-pressed=true]')?.dataset.id;
const saveSetting=async(key,value)=>{await call('settings',{key,value,version:all.versions[key]});await refresh();toast('Saved')};

const doing={
 async signin(){await signIn();await refresh()},
 async invited(){const r=await register({via:'invite',code:invite});invite='';history.replaceState(null,'','/');await refresh();if(r.codes)showCodes(r.codes)},
 async signout(){await call('signout');all=null;entry()},
 async tab(id){if(id==='machines')await loadMachines();if(id==='jobs')await loadJobs();if(id==='history'){oldFile=null;await loadPast()}if(id==='log'||id==='monday')all=await call('all');tab=id;draw();scrollTo(0,0)},
 ...machineDoing,
 ...jobDoing,
 ...pastDoing,
 ...mondayDoing,
 closebox(){closeBox()},
 async testing(){await saveSetting('testing',!all.settings.testing)},
 allduties(){for(const x of box.querySelectorAll('[data-duty]'))x.checked=true},
 copycodes(){navigator.clipboard.writeText(showCodes.text).then(()=>toast('Copied'),()=>toast('Couldn’t copy. Use Download.'))},
 savecodes(){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([showCodes.text],{type:'text/plain'}));a.download='carol-lake-recovery-codes.txt';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)},
 role(id,el){for(const b of box.querySelectorAll('[data-do=role]'))b.setAttribute('aria-pressed',b===el)},
 add(role){openBox('<h2>Add person</h2><form data-form="add"><p class="error" role="alert"></p><div class="field"><label for="p-name">Name</label><input id="p-name" required maxlength="60" autocomplete="off"></div>'+emailBox()+companyPicker(['clhm'])+rolePicker(role||'technician')+dutyPicker(['receiving','disassembly'])+'<div class="row"><button class="primary">Add</button>'+btn('Cancel','closebox','link')+'</div></form>');$('#p-name').focus()},
 edit(id){const p=personOf(id),me=id===all.me.id;openBox('<h2>'+esc(p.name)+'</h2><form data-form="edit" data-id="'+esc(id)+'"><p class="error" role="alert"></p><div class="field"><label for="p-name">Name</label><input id="p-name" required maxlength="60" value="'+esc(p.name)+'" autocomplete="off"></div>'+(p.active?emailBox(p.email)+companyPicker(p.companies):'')+(p.active&&!me?rolePicker(p.role):'')+(p.active?dutyPicker(p.duties):'')+'<div class="row"><button class="primary">Save</button>'+btn('Cancel','closebox','link')+'</div></form><p></p><div class="row">'+
  (p.active&&['admin','owner'].includes(p.role)&&!me?btn('Link to this site','sitelink','',id):'')+(me?'':p.active?btn('Turn off access','turnoff','danger',id):btn('Turn access back on','turnon','',id))+'</div>')},
 turnoff(id){const p=personOf(id);openBox('<h2>Turn off '+esc(p.name)+'?</h2><p>They’re signed out of the app. Each device locks the next time it’s online, or after '+all.settings.offlineDays+' days without internet. Jobs saved on it are kept. If you turn them back on, give them a new starter password.</p><p class="error" role="alert"></p><div class="row"><button class="primary" data-do="turnoffnow" data-id="'+esc(id)+'">Turn off</button>'+btn('Cancel','closebox','link')+'</div>')},
 async turnoffnow(id){await call('people/update',{id,active:false});closeBox();await refresh();toast('Access turned off')},
 async turnon(id){await call('people/update',{id,active:true});closeBox();await refresh();toast('Access turned on')},
 password(id){
  const p=personOf(id);if(p.login!=='set')return doing.passwordnow(id);
  openBox('<h2>Reset '+(id===all.me.id?'your':esc(p.name)+'’s')+' password?</h2><p>The old one stops working right away. Devices already signed in stay signed in.</p><p class="error" role="alert"></p><div class="row"><button class="primary" data-do="passwordnow" data-id="'+esc(id)+'">Reset it</button>'+btn('Cancel','closebox','link')+'</div>');
 },
 async passwordnow(id){
  const r=await call('people/password',{id}),p=personOf(id);
  openBox('<h2>Sign-in for '+esc(p.name)+'</h2><p>'+(id===all.me.id?'Use these in the app. You’ll choose':'Give these to '+esc(p.name)+' only. They’ll choose')+' a new password the first time.</p><div class="linkbox"><small>Work email</small><b id="login-email">'+esc(r.email)+'</b><small>Starter password</small><b id="starter">'+esc(r.password)+'</b></div><p class="muted">It works for 7 days and won’t be shown again.</p><div class="row"><button class="primary" data-do="copylink" data-id="'+esc('Carol Lake Inspects\nWork email: '+r.email+'\nStarter password: '+r.password)+'">Copy both</button>'+btn('Done','closebox','link')+'</div>');
  box.then=()=>refresh().catch(()=>{});
 },
 async sitelink(id){const r=await call('people/invite',{id}),link=location.origin+'/#'+r.code;openBox('<h2>One-time link</h2><p>'+(id===all.me.id?'Open this on your other device.':'Send this to '+esc(personOf(id).name)+' only. It lets them set up their own sign-in.')+' It works once, for 24 hours.</p><div class="linkbox">'+esc(link)+'</div><div class="row"><button class="primary" data-do="copylink" data-id="'+esc(link)+'">Copy link</button>'+btn('Done','closebox','link')+'</div>')},
 copylink(link){navigator.clipboard.writeText(link).then(()=>toast('Copied'),()=>toast('Couldn’t copy. Select it instead.'))},
 device(id){const p=all.people.find(p=>p.devices.some(d=>d.id===id)),d=p.devices.find(d=>d.id===id);openBox('<h2>'+esc(p.name)+'’s '+esc(d.name)+'</h2><p class="error" role="alert"></p>'+(d.state==='off'?'<p>This iPad is locked.</p>'+btn('Turn it back on','devon','primary',id):'<p><b>Lost or stolen?</b> Lock it. Saved jobs stay on it.</p>'+btn('Lock this iPad','devoff','primary',id))+'<p></p><p><b>Done with it?</b> Removing it signs them out there. Saved jobs stay on it.</p><div class="row">'+btn('Remove from the list','devgone','',id)+btn('Cancel','closebox','link')+'</div>')},
 async devoff(id){await call('devices/set',{id,state:'off'});closeBox();await refresh();toast('iPad locked')},
 async devon(id){await call('devices/set',{id,state:'on'});closeBox();await refresh();toast('iPad turned on')},
 async devgone(id){await call('devices/set',{id,state:'released'});closeBox();await refresh();toast('iPad removed')},
 async unpaint(brand){await saveSetting('paint',all.settings.paint.filter(x=>x.brand!==brand))},
 async unwatch(id){await saveSetting('watch',all.settings.watch.filter(n=>n.id!==id))},
 async senderanyway(){await saveSender(true)},
 async sendertest(){await call('sender/test');const to=all.sender.address;await refresh();toast('Test sent to '+to)},
 senderremove(){openBox('<h2>Remove the email sender?</h2><p>Connected iPads stop sending from it at their next check. Reports are still saved on each iPad.</p><p class="error" role="alert"></p><div class="row"><button class="primary" data-do="senderremovenow">Remove</button>'+btn('Cancel','closebox','link')+'</div>')},
 async senderremovenow(){await call('sender/remove');closeBox();await refresh();toast('Sender removed')},
 async addkey(){await register({via:'self'});await refresh();toast('This device can sign in now')},
 async dropkey(id){await call('passkeys/remove',{id});await refresh();toast('Removed')},
 async newcodes(){const r=await call('recovery/new');showCodes(r.codes,()=>refresh())}
};
const forms={
 ...machineForms,
 ...pastForms,
 ...mondayForms,
 async sender(){await saveSender(false)},
 async setup(){const r=await register({via:'setup',code:$('#su-code').value,name:$('#su-name').value});await refresh();if(r.codes)showCodes(r.codes)},
 async recover(){await call('recover',{code:$('#rec').value});tab='mine';await refresh();toast('Signed in. Add this device so you don’t need a code next time.')},
 async add(){const role=roleChosen(),r=await call('people/add',{name:$('#p-name').value,role,duties:dutiesChosen(),companies:companiesChosen(),email:$('#p-email').value});closeBox();await refresh();if(personOf(r.id).email)await doing.passwordnow(r.id)},
 async edit(f){const role=roleChosen();await call('people/update',{id:f.dataset.id,name:$('#p-name').value,...(role?{role}:{}),...(personOf(f.dataset.id).active&&{duties:dutiesChosen(),companies:companiesChosen(),email:$('#p-email').value})});closeBox();await refresh();toast('Saved')},
 async recipients(){await saveSetting('recipients',$('#rcp').value.split(/[\s,;]+/).filter(Boolean))},
 async limits(){await saveSetting('limits',Object.fromEntries([...document.querySelectorAll('[data-limit]')].map(e=>[e.dataset.limit,e.value])))},
 async paint(){await saveSetting('paint',[...(all.settings.paint??[]),{brand:$('#pt-brand').value,colour:$('#pt-colour').value}])},
 async watch(){await saveSetting('watch',[...(all.settings.watch??[]),{cyl:$('#w-cyl').value,brand:$('#w-brand').value,i:Number($('#w-i').value),text:$('#w-text').value}])},
 async offlineDays(){await saveSetting('offlineDays',Number($('#off-days').value))}
};
async function run(fn,near){
 if(busy)return;busy=true;const shown=near?.closest('.card')?.querySelector('.error');if(shown)shown.textContent='';const old=near?.disabled;if(near)near.disabled=true;
 try{await fn()}catch(e){const text=friendly(e),spot=(box.open?box:near?.closest('.card')??$('#app')).querySelector('.error');if(spot)spot.textContent=text;else toast(text)}
 finally{busy=false;if(near?.isConnected)near.disabled=old}
}
document.addEventListener('click',e=>{const b=e.target.closest('[data-do]');if(b)run(()=>doing[b.dataset.do](b.dataset.id,b),b)});
document.addEventListener('submit',e=>{e.preventDefault();const f=e.target;run(()=>forms[f.dataset.form](f),f.querySelector('button:not([type=button]):not([data-do])'))});
document.addEventListener('change',e=>{const f=machineChange(e.target)??pastChange(e.target)??mondayChange(e.target);if(f)run(f,e.target)});
document.addEventListener('input',e=>{if(e.target.id==='m-find'){findMachine(e.target.value);return}if(e.target.id==='h-find'){findPastJob(e.target.value);return}if(e.target.id==='j-find'){findJob(e.target.value);return}const k=e.target.dataset.limit;if(k)$('#in-'+k).textContent=inches(e.target.value,e.target.dataset.unit)});

(async()=>{
 try{const s=await call('state');if(invite)entry();else if(s.setup)setup(s.setupReady,s.setupIssue);else if(s.me)await refresh();else entry()}catch(e){entry(e.message)}
})();
