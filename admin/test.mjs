// Rules of the shop list, run against real SQL and real signatures. No network.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash,createSign,generateKeyPairSync,randomBytes} from 'node:crypto';
import {createShop} from './shop.mjs';
const origin='https://shop.example.test',rpId='shop.example.test',b64=b=>Buffer.from(b).toString('base64url'),sha=b=>createHash('sha256').update(b).digest();
const sqlite=new DatabaseSync(':memory:');let clock=Date.UTC(2026,11,22);
const db={all:(q,...v)=>sqlite.prepare(q).all(...v),tx(fn){sqlite.exec('BEGIN');try{const r=fn();sqlite.exec('COMMIT');return r}catch(e){sqlite.exec('ROLLBACK');throw e}}};
const handle=createShop({db,setupCode:'a long setup code',now:()=>clock});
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
const sam=(await dion('people/add',{name:'Sam',role:'technician'})).id,kris=(await dion('people/add',{name:'Kris',role:'qc'})).id,ray=(await dion('people/add',{name:'Ray',role:'admin'})).id;
assert.equal((await dion('people/add',{name:'sam',role:'technician'},{ok:false})).status,409);assert.equal((await dion('people/add',{name:'Z',role:'boss'},{ok:false})).status,400);
const me=all.me.id;for(const change of [{role:'technician'},{active:false}])assert.equal((await dion('people/update',{id:me,...change},{ok:false})).status,409);
assert.equal((await dion('people/invite',{id:sam,kind:'site'},{ok:false})).status,409);
const link=await dion('people/invite',{id:ray,kind:'site'}),rayC=client(),k2=key(true);
o=await rayC('passkey/options',{via:'invite',code:link.code.toLowerCase()});await rayC('passkey/save',k2.make(o));assert.equal((await client()('passkey/options',{via:'invite',code:link.code},{ok:false})).status,403);
await signin(client(),k2);
// An admin looks after the shop floor and nothing above it.
for(const [name,body] of [['people/add',{name:'Q',role:'admin'}],['people/update',{id:me,name:'Q'}],['people/update',{id:sam,role:'owner'}],['people/invite',{id:me,kind:'site'}],['people/pin',{id:me}]])assert.equal((await rayC(name,body,{ok:false})).status,403,name);
await rayC('people/update',{id:sam,name:'Sam S'});

/* iPads: scan once, check in, lock, unlock, release. */
const none=client(),app=(name,body,bearer,ok=true)=>none(name,body,{bearer,from:null,ok}),join=async(id,ok=true)=>app('app/join',{code:(await dion('people/invite',{id,kind:'device'})).code,device:'Shop iPad',build:'60'},undefined,ok);
const late=await dion('people/invite',{id:sam,kind:'device'});clock+=16*60000;assert.equal((await app('app/join',{code:late.code},undefined,false)).status,403);
const replaced=await dion('people/invite',{id:sam,kind:'device'}),pad=await join(sam);assert.equal((await app('app/join',{code:replaced.code},undefined,false)).status,403);
assert.deepEqual([pad.state,pad.person.name,pad.can.qc,pad.settings.recipients],['on','Sam S',false,null]);
assert.equal((await app('app/join',{code:link.code},undefined,false)).status,403);assert.equal((await none('all',{},{bearer:pad.token,ok:false})).status,401,'an iPad key cannot open the admin site');
const check=()=>app('app/check',{build:'61'},pad.token).then(r=>r.state);assert.equal(await check(),'on');assert.equal((await app('app/check',{},'x'.repeat(43))).state,'off');assert.equal((await app('app/check',{})).state,'off');
await dion('people/update',{id:sam,active:false});assert.equal(await check(),'off');assert.equal((await dion('people/invite',{id:sam,kind:'device'},{ok:false})).status,409);await dion('people/update',{id:sam,active:true});assert.equal(await check(),'on');
all=await dion('all');const d=all.people.find(p=>p.id===sam).devices[0];assert.equal(d.build,'61');await dion('devices/set',{id:d.id,state:'off'});assert.equal(await check(),'off');await dion('devices/set',{id:d.id,state:'on'});assert.equal(await check(),'on');

/* QC: the reviewer's own PIN, with a limit on guessing. */
assert.equal((await dion('people/pin',{id:sam},{ok:false})).status,409);const {pin}=await dion('people/pin',{id:kris});assert.match(pin,/^\d{6}$/);
assert.deepEqual((await app('app/check',{},pad.token)).approvers.map(p=>p.name),['Kris']);assert.deepEqual(await app('app/qc',{person:kris,pin},pad.token),{id:kris,name:'Kris'});
assert.equal((await app('app/qc',{person:sam,pin},pad.token,false)).status,403);assert.equal((await app('app/qc',{person:kris,pin},undefined,false)).status,403);
const wrong=pin==='000000'?'000001':'000000';for(let i=0;i<5;i++)assert.equal((await app('app/qc',{person:kris,pin:wrong},pad.token,false)).status,403);
assert.equal((await app('app/qc',{person:kris,pin},pad.token,false)).status,429);clock+=16*60000;await app('app/qc',{person:kris,pin},pad.token);
await dion('people/update',{id:kris,role:'technician'});await dion('people/update',{id:kris,role:'qc'});assert.equal((await app('app/qc',{person:kris,pin},pad.token,false)).status,403,'losing the role loses the PIN');

/* Settings reach the iPads, and two people cannot overwrite each other. */
await dion('settings',{key:'recipients',value:['a@b.ca','a@b.ca '],version:0});assert.equal((await rayC('settings',{key:'recipients',value:[],version:0},{ok:false})).status,409);
await rayC('settings',{key:'limits',value:{tubeOval:'0.2',rodRa:'',other:4},version:0});await rayC('settings',{key:'watch',value:[{cyl:'Bucket',brand:'',i:4,text:'Check the rod.'}],version:0});await dion('settings',{key:'offlineDays',value:3,version:0});
const s=(await app('app/check',{},pad.token)).settings;assert.deepEqual([s.recipients,s.limits,s.watch[0].text,s.offlineDays],[['a@b.ca'],{tubeOval:'0.2'},'Check the rod.',3]);
for(const [key,value] of [['recipients',['not an email']],['limits',{rodRa:-1}],['watch',[{i:99,text:'x'}]],['offlineDays',90],['constructor',1]])assert.equal((await dion('settings',{key,value,version:1},{ok:false})).status,400,key);

/* Losing a role or being turned off ends the admin session at once. */
await dion('people/update',{id:ray,role:'technician'});assert.equal((await rayC('all',{},{ok:false})).status,401);assert.equal((await signin(client(),k2,{},false)).status,401);
await dion('devices/set',{id:d.id,state:'released'});assert.equal(await check(),'released');assert.equal((await dion('devices/set',{id:d.id,state:'on'},{ok:false})).status,400);

/* Recovery codes work once, and guessing is limited. */
const lost=client();await lost('recover',{code:first.codes[0].toLowerCase().replaceAll('-',' ')});assert.equal((await lost('all')).recoveryLeft,7);assert.equal((await client()('recover',{code:first.codes[0]},{ok:false})).status,403);
const fresh=await lost('recovery/new');assert.equal((await client()('recover',{code:first.codes[1]},{ok:false})).status,403);await client()('recover',{code:fresh.codes[0]});
assert.equal((await lost('passkeys/remove',{id:k1.id},{ok:false})).status,409);
clock+=13*3600000;assert.equal((await dion('all',{},{ok:false})).status,401,'sessions end after 12 hours');
const dump=JSON.stringify(['people','devices','invites','recovery','sessions','log'].map(t=>db.all('SELECT * FROM '+t)));for(const x of [pad.token,pin,fresh.codes[1].replaceAll('-','')])assert.ok(!dump.includes(x),'secrets are stored only as fingerprints');
console.log('PASS: admin sign-in, roles, iPads, QC PINs, settings and recovery follow the rules.');
