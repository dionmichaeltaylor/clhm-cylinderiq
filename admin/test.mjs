// Rules of the shop list, run against real SQL and real signatures. No network.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash,createSign,generateKeyPairSync,randomBytes} from 'node:crypto';
import {createShop} from './shop.mjs';
const origin='https://shop.example.test',rpId='shop.example.test',b64=b=>Buffer.from(b).toString('base64url'),sha=b=>createHash('sha256').update(b).digest();
const sqlite=new DatabaseSync(':memory:');let clock=Date.UTC(2026,11,22);
const db={all:(q,...v)=>sqlite.prepare(q).all(...v),tx(fn){sqlite.exec('BEGIN');try{const r=fn();sqlite.exec('COMMIT');return r}catch(e){sqlite.exec('ROLLBACK');throw e}}};
let mailProblem='';const mailed=[];
const handle=createShop({db,setupCode:'a long setup code',now:()=>clock,mail:async(a,m)=>{if(mailProblem)throw Object.assign(Error(),{code:mailProblem});mailed.push([a,m])}});
const client=()=>{let cookie='';return async(name,body={},{bearer,from=origin,ok=true}={})=>{
 const r=await handle(new Request(origin+'/v1/'+name,{method:'POST',headers:{'content-type':'application/json',...(from?{origin:from}:{}),...(cookie?{cookie}:{}),...(bearer?{authorization:'Bearer '+bearer}:{})},body:JSON.stringify(body)}));
 const set=r.headers.get('set-cookie');if(set){assert.match(set,/^__Host-shop=.*; Path=\/; Secure; HttpOnly; SameSite=Strict/);cookie=set.split(';')[0]}
 const out=await r.json();assert.equal(r.ok,ok,name+': '+JSON.stringify(out));return ok?out:{status:r.status,...out}}};
/* A pretend fingerprint reader. */
function key(rsa=false){
 const {publicKey,privateKey}=rsa?generateKeyPairSync('rsa',{modulusLength:2048}):generateKeyPairSync('ec',{namedCurve:'P-256'}),id=randomBytes(16);let count=0;
 const auth=(flags,extra=Buffer.alloc(0),site=rpId)=>{const n=Buffer.alloc(4);n.writeUInt32BE(count);return Buffer.concat([sha(site),Buffer.from([flags]),n,extra])};
 const data=(type,challenge,from=origin)=>Buffer.from(JSON.stringify({type,challenge,origin:from,crossOrigin:false}));
 return {id:b64(id),bump(){count++},
  make:(o,flags=0x45)=>({ticket:o.id,id:b64(id),clientData:b64(data('webauthn.create',o.challenge)),authData:b64(auth(flags,Buffer.concat([Buffer.alloc(16),Buffer.from([0,16]),id,randomBytes(70)]))),publicKey:b64(publicKey.export({type:'spki',format:'der'})),alg:rsa?-257:-7,label:'Test laptop'}),
  sign(o,{flags=5,from,site}={}){const c=data('webauthn.get',o.challenge,from),a=auth(flags,undefined,site),s=createSign('sha256').update(Buffer.concat([a,sha(c)])).sign(privateKey);return {ticket:o.id,id:b64(id),clientData:b64(c),authData:b64(a),signature:b64(s)}}};
}
for(const [setupCode,why] of [['','missing'],['short','short']]){const r=await createShop({db,setupCode,now:()=>clock})(new Request(origin+'/v1/state',{method:'POST',headers:{'content-type':'application/json',origin},body:'{}'}));assert.equal((await r.json()).setupIssue,why)}
const dion=client(),k1=key();
assert.deepEqual(await dion('state'),{setup:true,setupReady:true,me:null});
assert.equal((await dion('state',{},{from:'https://evil.test',ok:false})).status,403);assert.equal((await dion('state',{},{from:null,ok:false})).status,403);
assert.equal((await dion('all',{},{ok:false})).status,401);
assert.equal((await dion('passkey/options',{via:'setup',code:'wrong',name:'X'},{ok:false})).status,403);
const twin=await dion('passkey/options',{via:'setup',code:'a long setup code',name:'Second Person'});
let o=await dion('passkey/options',{via:'setup',code:'a long setup code',name:' Dion  T '});
assert.equal((await dion('passkey/save',k1.make({...o,challenge:'nope'}),{ok:false})).status,400);
o=await dion('passkey/options',{via:'setup',code:'a long setup code',name:' Dion  T '});assert.equal((await dion('passkey/save',k1.make(o,0x41),{ok:false})).status,400,'a touch without a fingerprint or PIN is not enough');
o=await dion('passkey/options',{via:'setup',code:'a long setup code',name:' Dion  T '});const first=await dion('passkey/save',k1.make(o));assert.equal(first.codes.length,8);assert.equal(first.session,undefined);
// Only one first owner, even if two people started setup.
assert.equal((await client()('passkey/save',key().make(twin),{ok:false})).status,409);assert.equal((await client()('passkey/options',{via:'setup',code:'a long setup code',name:'Y'},{ok:false})).status,409);
let all=await dion('all');assert.equal(all.me.name,'Dion T');assert.equal(all.me.role,'owner');

/* Signing in: right key only, once, on this site, with the person verified. */
const again=client(),signin=async(c,k,how,ok=true)=>c('signin',k.sign(await c('signin/options'),how),{ok});
await signin(again,k1);assert.equal((await again('all')).me.name,'Dion T');
for(const how of [{flags:1},{from:'https://evil.test'},{site:'evil.test'}])assert.equal((await signin(client(),k1,how,false)).status,400);
const other=key(),forged={...other,sign:(x,y)=>({...other.sign(x,y),id:k1.id})};assert.equal((await signin(client(),forged,{},false)).status,401);
o=await again('signin/options');const used=k1.sign(o);await client()('signin',used);assert.equal((await client()('signin',used,{ok:false})).status,400,'a sign-in cannot be replayed');
o=await again('signin/options');clock+=6*60000;assert.equal((await client()('signin',k1.sign(o),{ok:false})).status,400);
await again('signout');assert.equal((await again('all',{},{ok:false})).status,401);

/* People and roles. */
const sam=(await dion('people/add',{name:'Sam',role:'technician'})).id,ray=(await dion('people/add',{name:'Ray',role:'admin'})).id;
assert.equal((await dion('people/add',{name:'sam',role:'technician'},{ok:false})).status,409);assert.equal((await dion('people/add',{name:'Z',role:'qc'},{ok:false})).status,400);
const me=all.me.id;for(const change of [{role:'technician'},{active:false}])assert.equal((await dion('people/update',{id:me,...change},{ok:false})).status,409);
assert.equal((await dion('people/invite',{id:sam,kind:'site'},{ok:false})).status,409);
const link=await dion('people/invite',{id:ray,kind:'site'}),rayC=client(),k2=key(true);
o=await rayC('passkey/options',{via:'invite',code:link.code.toLowerCase()});await rayC('passkey/save',k2.make(o));assert.equal((await client()('passkey/options',{via:'invite',code:link.code},{ok:false})).status,403);
await signin(client(),k2);
// An admin looks after the shop floor and nothing above it.
for(const [name,body] of [['people/add',{name:'Q',role:'admin'}],['people/update',{id:me,name:'Q'}],['people/update',{id:sam,role:'owner'}],['people/invite',{id:me,kind:'site'}]])assert.equal((await rayC(name,body,{ok:false})).status,403,name);
await rayC('people/update',{id:sam,name:'Sam S'});

/* iPads: scan once, check in, lock, unlock, release. */
const none=client(),app=(name,body,bearer,ok=true)=>none(name,body,{bearer,from:null,ok}),pads={device:'Shop iPad',build:'60'},own='three short words';
const starter=id=>dion('people/password',{id}),login=(email,password,ok=true,more={},bearer)=>app('app/login',{email,password,...pads,...more},bearer,ok);
// No email, no password. Nobody else can use the same one.
assert.equal((await dion('people/password',{id:sam},{ok:false})).status,409);await dion('people/update',{id:sam,email:'Sam@example.test'});assert.equal((await dion('people/update',{id:ray,email:'sam@EXAMPLE.test'},{ok:false})).status,409);
assert.equal((await dion('people/add',{name:'Copy',role:'technician',email:'sam@example.test'},{ok:false})).status,409);assert.equal((await rayC('people/password',{id:me},{ok:false})).status,403,'an admin cannot reset an owner');
assert.equal((await login('sam@example.test','x',false)).status,403);
const replaced=await starter(sam),given=await starter(sam);assert.equal(given.email,'Sam@example.test');assert.equal((await dion('all')).people.find(p=>p.id===sam).login,'starter');
const wrong=await login('sam@example.test',replaced.password,false),unknown=await login('nobody@example.test',given.password,false);assert.equal(wrong.status,403);assert.deepEqual(wrong,unknown,'a wrong password and an unknown email read the same');
let step=await login(' SAM@example.test ',given.password.toLowerCase().replace(/-/g,' '));assert.equal(step.state,'choose');assert.equal(step.token,undefined,'a starter password alone opens nothing');
for(const p of ['short','1234567890','Password123','aaaaaaaaaaaa',given.password])assert.equal((await app('app/password',{ticket:step.ticket,password:p,...pads},undefined,false)).status,400,p);
step=await login('sam@example.test',given.password);const pad=await app('app/password',{ticket:step.ticket,password:own,...pads});assert.deepEqual([pad.state,pad.person.name,pad.person.companies],['on','Sam S',['clhm']]);
assert.equal((await app('app/password',{ticket:step.ticket,password:'another good one',...pads},undefined,false)).status,400,'a ticket works once');assert.equal((await login('sam@example.test',given.password,false)).status,403);
assert(!JSON.stringify(sqlite.prepare('SELECT * FROM logins').all()).includes(own)&&!JSON.stringify(await dion('all')).includes(own));
// Five wrong tries pause that email, even all at once, and nobody else's.
await login('sam@example.test',own);assert.equal((await Promise.all(Array.from({length:12},()=>login('sam@example.test','wrong wrong wrong',false)))).filter(r=>r.status===403).length,5);
assert.equal((await login('sam@example.test',own,false)).status,429);const samBack=await starter(sam);assert.equal((await login('sam@example.test',samBack.password)).state,'choose','a manager can let them back in');
{const to=sqlite.prepare('SELECT starter FROM logins WHERE person=?').get(sam).starter;assert.equal(to-clock,7*24*60*60000);sqlite.prepare('UPDATE logins SET starter=? WHERE person=?').run(clock-1,sam);assert.match((await login('sam@example.test',samBack.password,false)).error,/run out/);sqlite.prepare('UPDATE logins SET starter=? WHERE person=?').run(to,sam)}
step=await login('sam@example.test',samBack.password);const spare=await app('app/password',{ticket:step.ticket,password:own,...pads,device:'Spare'});
// The same person on the same device keeps its place. Someone else takes the device over. A locked one stays locked.
const live=()=>sqlite.prepare("SELECT COUNT(*) AS n FROM devices WHERE state='on'").get().n,had=live(),same=await login('sam@example.test',own,true,{device:'Spare'},spare.token);assert.equal(live(),had);assert.equal((await app('app/check',{},spare.token)).state,'off');
const spareId=(await dion('all')).people.find(p=>p.id===sam).devices.find(d=>d.name==='Spare').id;await dion('devices/set',{id:spareId,state:'off'});assert.equal((await login('sam@example.test',own,false,{},same.token)).status,403);await dion('devices/set',{id:spareId,state:'released'});
// Company comes from the site. The metal works side has nothing to open yet.
assert.equal((await dion('people/update',{id:sam,companies:[]},{ok:false})).status,400);await dion('people/update',{id:sam,companies:['clmw']});assert.equal((await app('app/check',{},pad.token)).state,'off');assert.match((await login('sam@example.test',own,false)).error,/isn’t ready yet/);
await dion('people/update',{id:sam,companies:['clmw','clhm']});assert.deepEqual((await app('app/check',{},pad.token)).person.companies,['clhm','clmw']);await dion('people/update',{id:sam,companies:['clhm']});
assert.equal((await none('all',{},{bearer:pad.token,ok:false})).status,401,'an iPad key cannot open the admin site');
const check=()=>app('app/check',{build:'61'},pad.token).then(r=>r.state);assert.equal(await check(),'on');assert.equal((await app('app/check',{},'x'.repeat(43))).state,'off');assert.equal((await app('app/check',{})).state,'off');
await dion('people/update',{id:sam,active:false});assert.equal(await check(),'off');assert.equal((await dion('people/password',{id:sam},{ok:false})).status,409);assert.equal((await login('sam@example.test',own,false)).status,403);await dion('people/update',{id:sam,active:true});assert.equal((await login('sam@example.test',own,false)).status,403,'turning someone back on does not bring the old password back');assert.equal(await check(),'on');
all=await dion('all');const d=all.people.find(p=>p.id===sam).devices[0];assert.equal(d.build,'61');await dion('devices/set',{id:d.id,state:'off'});assert.equal(await check(),'off');await dion('devices/set',{id:d.id,state:'on'});assert.equal(await check(),'on');

/* Settings reach the iPads, and two people cannot overwrite each other. */
await dion('settings',{key:'recipients',value:['a@b.ca','a@b.ca '],version:0});assert.equal((await rayC('settings',{key:'recipients',value:[],version:0},{ok:false})).status,409);
await rayC('settings',{key:'limits',value:{tubeOval:'0.2',rodRa:'',other:4},version:0});await rayC('settings',{key:'watch',value:[{cyl:'Bucket',brand:'',i:4,text:'Check the rod.'}],version:0});await dion('settings',{key:'offlineDays',value:3,version:0});
const s=(await app('app/check',{},pad.token)).settings;assert.deepEqual([s.recipients,s.limits,s.watch[0].text,s.offlineDays],[['a@b.ca'],{tubeOval:'0.2'},'Check the rod.',3]);
for(const [key,value] of [['recipients',['not an email']],['limits',{rodRa:-1}],['watch',[{i:99,text:'x'}]],['offlineDays',90],['constructor',1]])assert.equal((await dion('settings',{key,value,version:1},{ok:false})).status,400,key);

/* One email sender for every iPad. Only owners change it, it is saved after a test works, and its password never goes back to the site. */
const box={address:'shop.reports@gmail.com',name:'Carol "Lake" <Inspects>',password:'abcd efgh ijkl mnop',version:0},sent=async()=>(await app('app/check',{},pad.token)).sender;
assert.equal(await sent(),null);assert.equal((await rayC('sender/save',box,{ok:false})).status,403);
for(const bad of [{password:'My normal pass1'},{password:''},{address:'x@y z.ca'},{host:'localhost'},{host:'10.0.0.1'},{version:4}])assert.ok([400,409].includes((await dion('sender/save',{...box,...bad},{ok:false})).status),JSON.stringify(bad));
mailProblem='refused';assert.equal((await dion('sender/save',box,{ok:false})).code,'refused');mailProblem='unreachable';assert.equal((await dion('sender/save',box,{ok:false})).code,'untested');assert.equal(await sent(),null,'a sender that fails its test is not saved');mailProblem='';
await dion('sender/save',box);assert.deepEqual(await sent(),{address:box.address,name:'Carol Lake Inspects',password:'abcdefghijklmnop',host:'smtp.gmail.com'});assert.equal(mailed.at(-1)[1].to,box.address);
await dion('sender/save',{...box,name:'CLHM Reports',password:'',version:1});assert.deepEqual([(await sent()).name,(await sent()).password],['CLHM Reports','abcdefghijklmnop']);
assert.equal((await dion('sender/save',{...box,address:'other@gmail.com',password:'',version:2},{ok:false})).status,400,'a new mailbox needs its own password');
await dion('sender/test');for(const c of [dion,rayC]){const page=await c('all');assert.equal(page.sender.address,box.address);assert.ok(!JSON.stringify(page).includes('abcdefghijklmnop'),'the site never shows the password')}
await dion('devices/set',{id:d.id,state:'off'});assert.equal(await sent(),undefined,'a locked iPad gets no sender');await dion('devices/set',{id:d.id,state:'on'});
assert.equal((await rayC('sender/remove',{},{ok:false})).status,403);await dion('sender/remove');assert.equal(await sent(),null);
mailProblem='unreachable';await dion('sender/save',{...box,untested:true});assert.equal((await dion('all')).sender.tested,null);mailProblem='';

/* The test email itself, against a pretend mail server. */
{const {sendMail}=await import('./mail.mjs'),{Readable,Writable}=await import('node:stream'),net=await import('node:net');let got='';
 const server=net.createServer(s=>{let buf='',data=false;s.on('error',()=>{});s.write('220 hi\r\n');s.on('data',c=>{buf+=c;for(let i;(i=buf.indexOf(data?'\r\n.\r\n':'\r\n'))>=0;){const x=buf.slice(0,i);buf=buf.slice(i+(data?5:2));if(data){got=x;data=false;s.write('250 ok\r\n')}else if(x.startsWith('EHLO'))s.write('250-a\r\n250 AUTH PLAIN\r\n');else if(x.startsWith('AUTH'))s.write(Buffer.from(x.slice(11),'base64').toString()==='\0a@b.ca\0right'?'235 ok\r\n':'535 no\r\n');else if(x==='DATA'){data=true;s.write('354 go\r\n')}else if(x==='QUIT')s.end();else s.write('250 ok\r\n')}})});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port,open=async()=>{const s=net.connect(port,'127.0.0.1');return {readable:Readable.toWeb(s),writable:Writable.toWeb(s),close:()=>s.destroy()}};
 const a={address:'a@b.ca',password:'right',host:'x',name:'Carol Lake Inspects'},m={to:'a@b.ca',subject:'Test',text:'It works. É'};
 await sendMail(a,m,open);assert.match(got,/^From: "Carol Lake Inspects" <a@b\.ca>\r\nTo: a@b\.ca\r\nSubject: Test\r\n/);assert.equal(Buffer.from(got.split('\r\n\r\n')[1],'base64').toString(),m.text);
 await assert.rejects(sendMail({...a,password:'wrong'},m,open),{code:'refused'});await assert.rejects(sendMail(a,m,async()=>{throw Error('down')}),{code:'unreachable'});
 await assert.rejects(sendMail(a,m,async()=>({readable:new ReadableStream(),writable:new WritableStream(),close(){}}),{wait:50}),{code:'unreachable'});server.close()}

/* Machines: only signed-in admins change them, units match however they are typed, and iPads get the list once per change. */
{const app=(have)=>client()('app/check',{build:'70',...(have!==undefined&&{machines:have})},{bearer:pad.token}),M=()=>dion('machines/list');
 assert.equal((await client()('machines/list',{},{ok:false})).status,401);assert.equal((await client()('machines/save',{customer:'A',unit:'1'},{ok:false})).status,401);
 assert.equal((await app()).machines,undefined,'an older build gets no list');assert.deepEqual((await app('')).machines,{version:'0',list:[]});assert.equal((await app('0')).machines,undefined);
 const {id}=await rayC('machines/save',{customer:' North  Pit ',unit:'EX-07',make:'Cat',model:'395',serial:'00123',notes:'Long\nstick',extra:[{name:'Bucket seal kit',text:'KIT-1'},{name:'',text:'x'}]});
 let list=(await M()).machines;assert.deepEqual(list,[{customer:'North Pit',unit:'EX-07',make:'Cat',model:'395',serial:'00123',notes:'Long stick',extra:[{name:'Bucket seal kit',text:'KIT-1'}],id,version:1}]);
 for(const bad of [{customer:'',unit:'1'},{customer:'A',unit:' - '},{customer:'A',unit:'1',extra:'x'}])assert.equal((await dion('machines/save',bad,{ok:false})).status,400);
 assert.equal((await dion('machines/save',{customer:'NORTH PIT',unit:'ex 07'},{ok:false})).status,409);await dion('machines/save',{customer:'South Pit',unit:'EX07',model:'=1+1'});
 const got=await app('0');assert.equal(got.machines.list.length,2);assert.equal(got.machines.list[0].id,undefined);assert.equal(got.machines.list[1].model,'1+1','never a formula');assert.equal((await app(got.machines.version)).machines,undefined);
 assert.equal((await dion('machines/save',{id,version:9,model:'x'},{ok:false})).status,409);await dion('machines/save',{id,version:1,model:'395F'});assert.equal((await M()).machines[0].serial,'00123');
 assert.deepEqual(await dion('machines/import',{rows:[{customer:'north pit',unit:'EX07',serial:'',year:2020,extra:[{name:'Rod',text:'150 mm'}]},{customer:'North Pit',unit:'8',model:'D8T'},{customer:'South Pit',unit:'EX07',model:'1+1'}]}),{added:1,changed:1,same:1});
 list=(await M()).machines;const one=list.find(m=>m.id===id);assert.equal(one.serial,'00123','a blank cell keeps what is saved');assert.equal(one.year,'2020');assert.equal(one.extra.length,2);assert.equal(one.customer+one.unit,'North PitEX-07','the spelling on the list stays');
 {const x=await dion('machines/save',{customer:'NORTH pit',unit:'77'});assert.equal((await M()).machines.find(m=>m.id===x.id).customer,'North Pit');await dion('machines/remove',{ids:[x.id]})}
 const before=(await M()).version;assert.equal((await dion('machines/import',{rows:[{customer:'North Pit',unit:'9'},{customer:'',unit:'1'}]},{ok:false})).status,400);assert.equal((await M()).version,before);assert.equal((await M()).machines.length,3,'a bad list adds nothing');
 assert.equal((await dion('machines/remove',{ids:['no']},{ok:false})).status,404);assert.deepEqual(await dion('machines/remove',{ids:list.map(m=>m.id)}),{removed:3});assert.deepEqual((await app(before)).machines.list,[])}

/* History of past jobs: imported once, joined by submitted jobs, and kept when a backup is cleared. */
{const check=have=>client()('app/check',{build:'71',...(have!==undefined&&{history:have})},{bearer:pad.token}),row={id:'gc-RESPONSE-1',job:'50001',date:'2025-03-04',ref:'00001',customer:'North Pit',unit:'EX-07',cyl:'Bucket',findings:'Bent rod\n=HIDE()',runout:34,issues:[{i:4,label:'Rod: bend'},{i:99,label:'x'}],parts:['1 seal kit','','1 new rod'],secret:'x'};
 assert.equal((await client()('history/list',{},{ok:false})).status,401);assert.equal((await check()).history,undefined,'an older build gets no history');assert.deepEqual((await check('')).history,{version:'0',list:[]});assert.equal((await check('0')).history,undefined);
 assert.deepEqual(await dion('history/import',{rows:[row]}),{added:1,changed:0,same:0});assert.deepEqual(await dion('history/import',{rows:[row]}),{added:0,changed:0,same:1},'the same file twice changes nothing');
 const got=(await check('0')).history;assert.deepEqual(got.list,[{id:'gc-RESPONSE-1',job:'50001',date:'2025-03-04',ref:'00001',customer:'North Pit',unit:'EX-07',cyl:'Bucket',findings:'Bent rod =HIDE()',runout:34,issues:[{i:4,label:'Rod: bend'}],parts:['1 seal kit','1 new rod']}]);assert.equal((await check(got.version)).history,undefined);
 for(const bad of [{...row,id:'job-12345678'},{...row,id:'x'},{...row,job:''}])assert.equal((await dion('history/import',{rows:[bad]},{ok:false})).status,400);
 const call=(n,b)=>client()(n,b,{bearer:pad.token}),{hash}=await call('app/backup/put',{data:'aGlzdA=='}),save=history=>call('app/backup/save',{id:'history-job',job:'58123-01',about:{customer:'North Pit'},state:[hash],files:[],...(history&&{history})});
 await save();assert.equal((await dion('history/list')).history.length,1,'a job in progress is not history');await save({...row,job:'99999',date:'2026-12-22'});await save({...row,job:'99999',date:'2026-12-22'});
 const list=(await dion('history/list')).history,mine=list.find(h=>h.id==='job-history-job');assert.equal(list.length,2);assert.equal(mine.job,'58123-01','the job number comes from the backup itself');
 const b=(await dion('backups/list')).backups.find(b=>b.id==='history-job');await dion('backups/remove',{id:b.id,device:b.device});assert.equal((await dion('history/list')).history.length,2,'history outlives the backup');
 for(const h of list)await dion('history/remove',{id:h.id});assert.equal((await dion('history/remove',{id:'gc-RESPONSE-1'},{ok:false})).status,404);assert.deepEqual((await check('')).history.list,[]);}
/* Job backups: every iPad keeps its own copy, shared photos are stored once, and removing one never harms another. */
{const next=await login('sam@example.test',(await starter(sam)).password),other=await app('app/password',{ticket:next.ticket,password:own,device:'Second iPad',build:'70'}),count=()=>sqlite.prepare('SELECT COUNT(*) AS n,COALESCE(SUM(size),0) AS b FROM pieces').get();
 const put=async(text,t=pad.token)=>(await app('app/backup/put',{data:Buffer.from(text).toString('base64')},t)).hash,save=(o,t=pad.token,ok=true)=>app('app/backup/save',{id:'job-id-one',job:'58001-01',about:{customer:'North Pit',unit:'EX-07',stage:'disassembly'},state:[],files:[],...o},t,ok);
 assert.equal((await app('app/backup/put',{data:'QQ=='},undefined,false)).status,401);assert.equal((await dion('app/backup/list',{},{ok:false})).status,401,'a site sign-in is not an iPad');
 const photo=await put('photo'),s1=await put('first');assert.equal(photo,sha('photo').toString('base64url'));assert.equal(await put('photo'),photo);assert.equal(count().n,2,'the same photo is stored once');
 const absent=sha('never sent').toString('base64url');assert.deepEqual((await save({state:[s1],files:[absent]})).missing,[absent]);assert.equal((await app('app/backup/list',{},pad.token)).backups.length,0,'a backup with a piece missing is not saved');
 for(const bad of [{state:[]},{state:['x']},{job:'58001',state:[s1]},{id:'x',state:[s1]},{state:[s1],files:'no'}])assert.equal((await save(bad,pad.token,false)).status,400);
 assert.ok((await save({state:[s1],files:[photo]})).at);const s2=await put('second');await save({state:[s2],files:[photo]});assert.equal(count().n,2,'the older text is cleared');
 const mine=await put('other copy',other.token);await save({state:[mine],files:[photo]},other.token);let list=(await app('app/backup/list',{},other.token)).backups;assert.equal(list.length,2,'two iPads keep two copies');
 const first=list.find(b=>b.pad==='Shop iPad'),open=await app('app/backup/open',{id:first.id,device:first.device},other.token);assert.deepEqual(open.state,[s2]);
 assert.equal(Buffer.from((await app('app/backup/get',{hash:photo},other.token)).data,'base64').toString(),'photo');assert.equal(first.customer,'North Pit');
 const site=await dion('backups/list');assert.equal(site.backups.length,2);assert.equal(site.bytes,count().b);
 await dion('backups/remove',{id:first.id,device:first.device});assert.equal((await dion('backups/remove',{id:first.id,device:first.device},{ok:false})).status,404);
 assert.equal((await app('app/backup/get',{hash:photo},pad.token)).data,Buffer.from('photo').toString('base64'),'a photo another copy uses is kept');assert.equal(count().n,2);
 await put('left over');clock+=3*86400000;await save({state:[mine],files:[photo]},other.token);assert.equal(count().n,2,'unused pieces are cleared after two days');assert.equal((await dion('state')).me,null);
 const big='x'.repeat(1000001);assert.equal((await app('app/backup/put',{data:Buffer.from(big).toString('base64')},pad.token,false)).status,413);
 sqlite.exec('UPDATE stored SET bytes=4500000000');const full=await app('app/backup/put',{data:Buffer.from('no room').toString('base64')},pad.token,false);assert.equal(full.status,507);assert.equal(full.code,'full');sqlite.exec('UPDATE stored SET bytes='+count().b);
 clock-=3*86400000;
 const od=(await dion('all')).people.find(p=>p.id===sam).devices.find(x=>x.name==='Second iPad');await dion('devices/set',{id:od.id,state:'off'});assert.equal((await app('app/backup/list',{},other.token,false)).status,401,'a locked iPad cannot read backups');await dion('devices/set',{id:od.id,state:'released'});
}

/* Losing a role or being turned off ends the admin session at once. */
await dion('people/update',{id:ray,role:'technician'});assert.equal((await rayC('all',{},{ok:false})).status,401);assert.equal((await signin(client(),k2,{},false)).status,401);
await dion('devices/set',{id:d.id,state:'released'});assert.equal(await check(),'released');assert.equal((await dion('devices/set',{id:d.id,state:'on'},{ok:false})).status,400);

/* Recovery codes work once, and guessing is limited. */
const lost=client();await lost('recover',{code:first.codes[0].toLowerCase().replaceAll('-',' ')});assert.equal((await lost('all')).recoveryLeft,7);assert.equal((await client()('recover',{code:first.codes[0]},{ok:false})).status,403);
const fresh=await lost('recovery/new');assert.equal((await client()('recover',{code:first.codes[1]},{ok:false})).status,403);await client()('recover',{code:fresh.codes[0]});
assert.equal((await lost('passkeys/remove',{id:k1.id},{ok:false})).status,409);
clock+=13*3600000;assert.equal((await dion('all',{},{ok:false})).status,401,'sessions end after 12 hours');
const dump=JSON.stringify(['people','devices','invites','recovery','sessions','log'].map(t=>db.all('SELECT * FROM '+t)));for(const x of [pad.token,fresh.codes[1].replaceAll('-','')])assert.ok(!dump.includes(x),'secrets are stored only as fingerprints');
console.log('PASS: admin sign-in, roles, iPads, settings, email sender and recovery follow the rules.');
