// People, iPads and shop settings for Carol Lake Inspects.
// Customer machines are kept here too, so a tech can fill in a job from a unit number, and so are backup copies of shop jobs
// and a short history of every past job.
// An admin's own Monday connection finds the shop's jobs there and adds reports to them.
// `db` is synchronous SQL: all(query, ...values) and tx(fn).
import {addFile,fileLink,findItems,findUnit,jobParts,readAccount,readBoards,readFiles,readItem,readName,tidyName} from './monday.mjs';
import {createWork} from './work.mjs';
const enc=new TextEncoder(),dec=new TextDecoder();
const MIN=60_000,HOUR=60*MIN,DAY=24*HOUR;
export const ROLES={technician:'Technician',admin:'Admin',owner:'Owner'};
export const LIMITS=['eyeOval','bearingOval','tubeOval','headOval','pistonOval','rodGap','pistonGap','rodRa','tubeRa','torque'];
const SECTIONS=11,SITE=['admin','owner'];
const fail=(status,message,code)=>Object.assign(new Error(message),{status,code});
const need=(ok,status,message,code)=>{if(!ok)throw fail(status,message,code)};

const b64=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const unb64=(text,max=4096)=>{
 need(typeof text==='string'&&text.length<=max*2&&/^[\w-]*$/.test(text),400,'That sign-in could not be read. Try again.');
 return Uint8Array.from(atob(text.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
};
const secret=(bytes=32)=>b64(crypto.getRandomValues(new Uint8Array(bytes)));
const hash=async text=>b64(await crypto.subtle.digest('SHA-256',enc.encode(text)));
const same=(a,b)=>{let d=a.length^b.length;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i%b.length);return d===0};
const same8=(a,b)=>same(b64(a),b64(b));
// Codes people may have to type leave out letters that look alike.
const LETTERS='ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const wordy=n=>{let s='';while(s.length<n)for(const x of crypto.getRandomValues(new Uint8Array(n*2)))if(x<LETTERS.length*8&&s.length<n)s+=LETTERS[x%LETTERS.length];return s};
const groups=s=>s.match(/.{1,5}/g).join('-');
const plainCode=s=>typeof s==='string'?s.toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,60):'';
/* Passwords are stored only as a slow, salted scramble. The host allows 100,000 rounds at a time, so it runs six times over. */
async function scramble(text,salt){
 let bytes=enc.encode(text.normalize('NFKC'));
 for(let i=0;i<6;i++)bytes=new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:enc.encode(salt+':'+i),iterations:100_000},await crypto.subtle.importKey('raw',bytes,'PBKDF2',false,['deriveBits']),256));
 return b64(bytes);
}
const goodPassword=(v,email)=>{
 const s=typeof v==='string'?v:'';need(s.length>=10,400,'Use at least 10 characters. A few words in a row works well.');need(s.length<=200,400,'That password is too long.');
 const plain=s.toLowerCase();need(plain!==email&&!/^(.)\1+$/.test(s)&&!/^(password|qwerty|carol ?lake|letmein|welcome|clhm|clmw)?[\d\W_]*$/.test(plain),400,'That one is too easy to guess. Try a few words in a row.');return s;
};
export const COMPANIES={clhm:'Carol Lake Hydraulics & Machining',clmw:'Carol Lake Metal Works'};
const cleanName=v=>{const s=typeof v==='string'?v.normalize('NFC').replace(/[\p{C}]/gu,'').replace(/\s+/g,' ').trim():'';need(s&&s.length<=60,400,'Enter a name of up to 60 letters.');return s};
const short=(v,n=60)=>typeof v==='string'?v.replace(/[\p{C}]/gu,'').trim().slice(0,n):'';

const EMAIL=/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/,HOST=/^(?=.{4,200}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;
const usualHost=address=>/@yahoo\.(com|ca)$/i.test(address)?'smtp.mail.yahoo.com':'smtp.gmail.com';
const MAIL_PROBLEMS={
 refused:[400,'That email or app password was not accepted. Check both. Your normal password won’t work here.'],
 rejected:[400,'The mail server signed in but would not send the test. Check that mailbox, then try again.'],
 unreachable:[502,'The mail server could not be reached from here, so the test was not sent.']
};
const MONDAY_PROBLEMS={
 refused:[409,'Monday did not accept the API token. An admin needs to put in a new one on the admin website.'],
 forbidden:[409,'That Monday account is not allowed to do this. Check its access to the board.'],
 daily:[503,'Monday has had all the requests it allows for today. It works again tomorrow.'],
 busy:[503,'Monday is busy. Try again in a minute.'],
 changed:[502,'A Monday board has changed. An admin can check the boards on the admin website.'],
 unreachable:[502,'Monday could not be reached. Try again in a minute.']
};

const SCHEMA=[
 `CREATE TABLE IF NOT EXISTS sender(id INTEGER PRIMARY KEY CHECK(id=1),address TEXT NOT NULL,name TEXT NOT NULL,password TEXT NOT NULL,host TEXT NOT NULL,version INTEGER NOT NULL,tested INTEGER)`,
 `CREATE TABLE IF NOT EXISTS people(id TEXT PRIMARY KEY,name TEXT NOT NULL,role TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1,created INTEGER NOT NULL)`,
 `CREATE TABLE IF NOT EXISTS passkeys(id TEXT PRIMARY KEY,person TEXT NOT NULL,spki TEXT NOT NULL,alg INTEGER NOT NULL,counter INTEGER NOT NULL,label TEXT NOT NULL,created INTEGER NOT NULL,used INTEGER)`,
 `CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,person TEXT NOT NULL,expires INTEGER NOT NULL)`,
 `CREATE TABLE IF NOT EXISTS challenges(id TEXT PRIMARY KEY,kind TEXT NOT NULL,challenge TEXT NOT NULL,data TEXT NOT NULL,expires INTEGER NOT NULL)`,
 `CREATE TABLE IF NOT EXISTS invites(hash TEXT PRIMARY KEY,person TEXT NOT NULL,kind TEXT NOT NULL,by TEXT NOT NULL,expires INTEGER NOT NULL)`,
 `CREATE TABLE IF NOT EXISTS recovery(hash TEXT PRIMARY KEY,person TEXT NOT NULL)`,
 `CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY,person TEXT NOT NULL,hash TEXT NOT NULL UNIQUE,name TEXT NOT NULL,build TEXT NOT NULL,state TEXT NOT NULL,created INTEGER NOT NULL,seen INTEGER NOT NULL)`,
 `CREATE TABLE IF NOT EXISTS logins(person TEXT PRIMARY KEY,salt TEXT NOT NULL,hash TEXT NOT NULL,starter INTEGER)`,
 `CREATE TABLE IF NOT EXISTS companies(person TEXT PRIMARY KEY,list TEXT NOT NULL)`,
 `CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL,version INTEGER NOT NULL)`,
 `CREATE TABLE IF NOT EXISTS tries(key TEXT PRIMARY KEY,count INTEGER NOT NULL,until INTEGER NOT NULL)`,
 `CREATE TABLE IF NOT EXISTS machines(id TEXT PRIMARY KEY,key TEXT NOT NULL UNIQUE,customer TEXT NOT NULL,unit TEXT NOT NULL,data TEXT NOT NULL,version INTEGER NOT NULL)`,
 `CREATE TABLE IF NOT EXISTS machinelist(id INTEGER PRIMARY KEY CHECK(id=1),version TEXT NOT NULL)`,
 // A backup is a list of pieces. Each piece is stored once, however many jobs and iPads use it. `loose` lists pieces no backup uses yet.
 `CREATE TABLE IF NOT EXISTS pieces(hash TEXT PRIMARY KEY,size INTEGER NOT NULL,data BLOB NOT NULL)`,
 `CREATE TABLE IF NOT EXISTS loose(hash TEXT PRIMARY KEY,created INTEGER NOT NULL)`,
 `CREATE TABLE IF NOT EXISTS backups(id TEXT NOT NULL,device TEXT NOT NULL,person TEXT NOT NULL,job TEXT NOT NULL,about TEXT NOT NULL,state TEXT NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(id,device))`,
 `CREATE TABLE IF NOT EXISTS used(hash TEXT NOT NULL,backup TEXT NOT NULL,PRIMARY KEY(hash,backup))`,
 `CREATE INDEX IF NOT EXISTS used_backup ON used(backup)`,
 `CREATE TABLE IF NOT EXISTS history(id TEXT PRIMARY KEY,job TEXT NOT NULL,data TEXT NOT NULL)`,
 `CREATE TABLE IF NOT EXISTS historylist(id INTEGER PRIMARY KEY CHECK(id=1),version TEXT NOT NULL)`,
 `CREATE TABLE IF NOT EXISTS stored(id INTEGER PRIMARY KEY CHECK(id=1),bytes INTEGER NOT NULL)`,
 // Each admin has their own Monday connection. Everyone else files through the admin they are set to.
 `CREATE TABLE IF NOT EXISTS monday(person TEXT PRIMARY KEY,token TEXT NOT NULL,account TEXT NOT NULL,boards TEXT NOT NULL,version INTEGER NOT NULL,checked INTEGER NOT NULL,problem TEXT)`,
 `CREATE TABLE IF NOT EXISTS files_through(person TEXT PRIMARY KEY,admin TEXT NOT NULL)`,
 `CREATE TABLE IF NOT EXISTS mondayjobs(job TEXT NOT NULL,admin TEXT NOT NULL,item TEXT NOT NULL,PRIMARY KEY(job,admin))`,
 `CREATE TABLE IF NOT EXISTS filed(id TEXT PRIMARY KEY,job TEXT NOT NULL,item TEXT NOT NULL,name TEXT NOT NULL,place TEXT NOT NULL,at INTEGER NOT NULL)`,
 `CREATE TABLE IF NOT EXISTS log(id INTEGER PRIMARY KEY AUTOINCREMENT,at INTEGER NOT NULL,who TEXT NOT NULL,what TEXT NOT NULL)`
];

const SETTINGS={
 recipients(v){
  need(Array.isArray(v)&&v.length<=20,400,'Use up to 20 report emails.');
  const out=[...new Set(v.map(x=>String(x).trim()).filter(Boolean))];
  for(const x of out)need(x.length<=254&&/^[^\s@,;<>"()]+@[^\s@,;<>"()]+\.[^\s@,;<>"()]+$/.test(x),400,'Check this email address: '+x.slice(0,80));
  return out;
 },
 limits(v){
  need(v&&typeof v==='object'&&!Array.isArray(v),400,'Check the shop limits.');const out={};
  for(const k of LIMITS){if(v[k]===undefined||v[k]===null||String(v[k]).trim()==='')continue;const n=Number(v[k]);need(Number.isFinite(n)&&n>0&&n<=1000,400,'Shop limits must be numbers above 0.');out[k]=String(n)}
  return out;
 },
 watch(v){
  need(Array.isArray(v)&&v.length<=200,400,'Use up to 200 notes.');
  return v.map(n=>{const text=short(n?.text,300),i=Number(n?.i);need(text&&Number.isInteger(i)&&i>=0&&i<SECTIONS,400,'Each note needs some text and a section.');return {id:/^[\w-]{1,40}$/.test(n.id??'')?n.id:secret(9),cyl:short(n.cyl),brand:short(n.brand),i,text}});
 },
 testing(v){need(typeof v==='boolean',400,'Choose on or off.');return v},
 paint(v){
  need(Array.isArray(v)&&v.length<=60,400,'Use up to 60 paint colours.');
  const out=v.map(x=>({brand:short(x?.brand,60),colour:short(x?.colour,60)}));need(out.every(x=>x.brand&&x.colour),400,'Each colour needs a brand and the name on the can.');
  need(new Set(out.map(x=>x.brand.toLowerCase())).size===out.length,409,'That brand already has a colour. Remove it first.');return out;
 },
 offlineDays(v){const n=Number(v);need(Number.isInteger(n)&&n>=1&&n<=30,400,'Choose from 1 to 30 days.');return n}
};
/* Customer machines. A customer's unit number names one machine, however the dashes and spaces are typed. */
export const MACHINE_FIELDS={customer:60,unit:40,alt:40,make:40,model:60,serial:60,year:10,type:80,place:60,notes:500};
const MACHINES=10_000,plainKey=x=>x.normalize('NFD').replace(/[^\p{L}\p{N}]/gu,'').toUpperCase();
// A cell that starts with = + or @ would run as a formula when the list is opened in Excel.
const cell=(v,n)=>['string','number'].includes(typeof v)?short(String(v).normalize('NFC').replace(/\s+/g,' '),n).replace(/^[=+@\s]+/,''):'';
function readMachine(b,old){
 need(b&&typeof b==='object',400,'Check that machine.');const m={};
 for(const [k,n] of Object.entries(MACHINE_FIELDS)){const v=b[k]===undefined?old?.[k]??'':cell(b[k],n);if(v)m[k]=v}
 need(m.customer&&plainKey(m.customer),400,'Enter the customer.');need(m.unit&&plainKey(m.unit),400,'Enter the unit number.');
 const extra=b.extra===undefined?old?.extra??[]:b.extra;need(Array.isArray(extra)&&extra.length<=30,400,'Use up to 30 extra details.');
 const kept=new Map();for(const x of extra){const name=cell(x?.name,60),text=cell(x?.text,200);if(name&&text)kept.set(name.toLowerCase(),{name,text})}
 if(kept.size)m.extra=[...kept.values()];
 return m;
}
/* One short row for each past job: what came in, what was found and what it needed. No photos and no names of people. */
const HISTORY=10_000,PAST_ID=/^(gc|job)-[\w-]{8,64}$/;
function readPast(b){
 need(b&&typeof b==='object',400,'Check that job.');const h={};
 for(const [k,n] of Object.entries({job:12,date:10,ref:20,customer:60,unit:40,serial:60,brand:80,cyl:60,findings:500})){const v=cell(b[k],n);if(v)h[k]=v}
 need(h.job,400,'A job number is missing.');if(!/^\d{4}-\d{2}-\d{2}$/.test(h.date??''))delete h.date;
 const runout=Number(b.runout);if(b.runout!=null&&Number.isFinite(runout)&&runout>=0&&runout<10000)h.runout=runout;
 h.issues=(Array.isArray(b.issues)?b.issues:[]).slice(0,30).map(x=>({i:Number(x?.i),label:cell(x?.label,80)})).filter(x=>x.label&&Number.isInteger(x.i)&&x.i>=0&&x.i<SECTIONS);
 h.parts=(Array.isArray(b.parts)?b.parts:[]).slice(0,40).map(x=>cell(x,120)).filter(Boolean);
 return h;
}
// The free hosting plan stops at 5 GB. Room is left for everything else kept here.
export const BACKUP_ROOM=4_500_000_000;
const PIECE=1_000_000,HASH=/^[\w-]{43}$/,BACKUP_ID=/^[\w-]{8,64}$/,JOB=/^\d{5}-\d{2}$/;
const machineKey=m=>plainKey(m.customer)+'|'+plainKey(m.unit);
const SETTING_NAMES={recipients:'the report emails',limits:'the shop limits',watch:'the watch-for notes',paint:'the paint colours',testing:'handoff testing',offlineDays:'how long an iPad can stay offline'};

/* One passkey check for both registering and signing in. The person must prove it is them with a fingerprint, face or PIN. */
async function readAuthenticator({clientData,authData,challenge,type,origin,rpId}){
 let c;try{c=JSON.parse(dec.decode(clientData))}catch{throw fail(400,'That sign-in could not be read. Try again.')}
 need(c.type===type&&typeof c.challenge==='string'&&same(c.challenge,challenge)&&c.origin===origin&&!c.crossOrigin,400,'That sign-in did not match this page. Try again.');
 need(authData.length>=37&&same8(authData.slice(0,32),await crypto.subtle.digest('SHA-256',enc.encode(rpId))),400,'That sign-in was for another site.');
 need((authData[32]&5)===5,400,'Confirm it’s you with your fingerprint, face or PIN.');
 return new DataView(authData.buffer,authData.byteOffset).getUint32(33);
}
const KEYS={[-7]:[{name:'ECDSA',namedCurve:'P-256'},{name:'ECDSA',hash:'SHA-256'}],[-257]:[{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},{name:'RSASSA-PKCS1-v1_5'}]};
const importKey=(spki,alg)=>crypto.subtle.importKey('spki',spki,KEYS[alg][0],false,['verify']);
// Authenticators send ECDSA signatures as DER; WebCrypto wants the two numbers side by side.
export function rawSignature(der){
 const bad=()=>fail(401,'That sign-in was not accepted.');let p=2;
 if(der[0]!==0x30||der[1]!==der.length-2)throw bad();
 const part=()=>{if(der[p++]!==2)throw bad();const n=der[p++];let v=der.slice(p,p+n);p+=n;while(v.length>32&&v[0]===0)v=v.slice(1);if(!n||v.length>32)throw bad();const out=new Uint8Array(32);out.set(v,32-v.length);return out};
 const r=part(),s=part();if(p!==der.length)throw bad();const out=new Uint8Array(64);out.set(r);out.set(s,32);return out;
}

export function createShop({db,setupCode='',now=Date.now,mail=null,web=null,room=BACKUP_ROOM}){
 for(const q of SCHEMA)db.all(q);
 const one=(q,...v)=>db.all(q,...v)[0]??null;
 const note=(who,what)=>{db.all('INSERT INTO log(at,who,what) VALUES(?,?,?)',now(),who,what);db.all('DELETE FROM log WHERE id<=(SELECT MAX(id) FROM log)-2000')};
 const person=id=>one('SELECT * FROM people WHERE id=?',String(id??''));
 const owners=()=>db.all("SELECT * FROM people WHERE role='owner' AND active=1 AND id IN (SELECT person FROM passkeys)");
 const hasOwner=()=>!!one("SELECT id FROM people WHERE role='owner'");
 const sweep=()=>{for(const t of ['sessions','challenges','invites'])db.all(`DELETE FROM ${t} WHERE expires<=?`,now());db.all('DELETE FROM tries WHERE until<=?',now())};
 const companiesOf=id=>{const row=one('SELECT list FROM companies WHERE person=?',id);return row?JSON.parse(row.list):['clhm']};
 // Only the hydraulics side has anything to open so far.
 const mayWork=p=>!!p?.active&&companiesOf(p.id).includes('clhm');
 // A wrong guess counts. Five in a row pauses that one thing for 15 minutes.
 function guard(key){const t=one('SELECT * FROM tries WHERE key=?',key);if(t&&t.until<=now()){db.all('DELETE FROM tries WHERE key=?',key);return}need(!t||t.count<5,429,'Too many wrong tries. Wait 15 minutes and try again.')}
 const missed=key=>db.all('INSERT INTO tries(key,count,until) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1,until=excluded.until',key,now()+15*MIN);
 const cleared=key=>db.all('DELETE FROM tries WHERE key=?',key);

 const settings=()=>{const out={recipients:null,limits:null,watch:null,paint:[{brand:'Komatsu',colour:'Komatsu yellow'},{brand:'Cat',colour:'New Safety Equipment Yellow'}],testing:false,offlineDays:7},versions={};for(const k of Object.keys(SETTINGS))versions[k]=0;for(const r of db.all('SELECT * FROM settings')){out[r.key]=JSON.parse(r.value);versions[r.key]=r.version}return {values:out,versions}};

 /* The mailbox every connected iPad sends from. Its password goes only to connected iPads, never back to this site's pages. */
 const sender=()=>one('SELECT * FROM sender WHERE id=1');
 async function testSender(s){
  need(mail,503,'Email tests are not available here.');
  try{await mail(s,{to:s.address,subject:'Carol Lake Inspects sender test',text:'It works. Connected iPads will send reports from this address.'})}
  catch(e){const [status,message]=MAIL_PROBLEMS[e?.code]??MAIL_PROBLEMS.unreachable;throw fail(status,message,e?.code==='refused'?'refused':'untested')}
 }

 /* The machine list goes to an iPad only when that iPad's copy is out of date. */
 const listVersion=()=>one('SELECT version FROM machinelist WHERE id=1')?.version??'0';
 const listChanged=()=>db.all('INSERT INTO machinelist VALUES(1,?) ON CONFLICT(id) DO UPDATE SET version=excluded.version',secret(9));
 const machine=id=>{const row=one('SELECT * FROM machines WHERE id=?',String(id??''));return row&&{...row,data:JSON.parse(row.data)}};
 const machines=()=>db.all('SELECT id,data,version FROM machines ORDER BY customer COLLATE NOCASE,unit COLLATE NOCASE');
 const machineView=have=>{const version=listVersion();return typeof have!=='string'||have===version?{}:{machines:{version,list:machines().map(r=>JSON.parse(r.data))}}};
 /* So does the history of past jobs. */
 const pastVersion=()=>one('SELECT version FROM historylist WHERE id=1')?.version??'0';
 const pastChanged=()=>db.all('INSERT INTO historylist VALUES(1,?) ON CONFLICT(id) DO UPDATE SET version=excluded.version',secret(9));
 const past=()=>db.all('SELECT id,data FROM history').map(r=>({id:r.id,...JSON.parse(r.data)}));
 const pastView=have=>{const version=pastVersion();return typeof have!=='string'||have===version?{}:{history:{version,list:past()}}};
 // Saves one row and says whether it was added, changed or already the same.
 function keepPast(id,h){
  const data=JSON.stringify(h),old=one('SELECT data FROM history WHERE id=?',id);if(old?.data===data)return 'same';
  db.all('INSERT INTO history VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET job=excluded.job,data=excluded.data',id,h.job,data);return old?'changed':'added';
 }
 // "north pit" and "North Pit" are one customer. The spelling already on the list is kept.
 const spellings=()=>new Map(db.all('SELECT DISTINCT customer FROM machines').map(r=>[plainKey(r.customer),r.customer]));
 const machineSaved=(id,key,m,version)=>db.all('INSERT INTO machines VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET key=excluded.key,customer=excluded.customer,unit=excluded.unit,data=excluded.data,version=excluded.version',id,key,m.customer,m.unit,JSON.stringify(m),version);

 /* Backup copies of shop jobs. Every iPad has its own copy of a job, so one can never overwrite another's work. */
 const stored=()=>one('SELECT bytes FROM stored WHERE id=1')?.bytes??0;
 const storedBy=n=>db.all('INSERT INTO stored VALUES(1,?) ON CONFLICT(id) DO UPDATE SET bytes=bytes+?',n,n);
 function dropPieces(hashes){let n=0;for(const h of hashes)if(!one('SELECT hash FROM used WHERE hash=? LIMIT 1',h)){n+=db.all('DELETE FROM pieces WHERE hash=? RETURNING size',h)[0]?.size??0;db.all('DELETE FROM loose WHERE hash=?',h)}if(n)storedBy(-n)}
 // An iPad that lost its connection part way gets two days to finish before its unused pieces are cleared.
 const sweepPieces=()=>dropPieces(db.all('SELECT hash FROM loose WHERE created<? LIMIT 500',now()-2*DAY).map(r=>r.hash));
 const backupKey=(id,device)=>id+'/'+device;
 const backupRows=()=>db.all('SELECT b.id,b.device,b.job,b.about,b.at,p.name AS person,d.name AS pad FROM backups b LEFT JOIN people p ON p.id=b.person LEFT JOIN devices d ON d.id=b.device ORDER BY b.at DESC LIMIT 2000').map(({about,...r})=>({...JSON.parse(about),...r}));
 const onShift=async bearer=>{const d=await device(bearer),p=d&&person(d.person);need(d?.state==='on'&&mayWork(p),401,'This device is not connected to the shop.');return {d,p}};
 const hashList=(v,max)=>{need(Array.isArray(v)&&v.length<=max&&v.every(h=>typeof h==='string'&&HASH.test(h)),400,'That backup could not be read.');return [...new Set(v)]};

 const work=createWork({here:id=>companiesOf(id).includes('clhm'),db,now,need,fail,short,person,onShift,hashList,dropPieces,testing:()=>settings().values.testing===true,write:async message=>{const s=sender();if(s)await mail(s,message)}});
 const readCompanies=v=>{need(Array.isArray(v)&&v.length&&v.every(x=>Object.hasOwn(COMPANIES,x)),400,'Choose at least one company.');return Object.keys(COMPANIES).filter(k=>v.includes(k))};
 const setCompanies=(id,list)=>db.all('INSERT INTO companies VALUES(?,?) ON CONFLICT(person) DO UPDATE SET list=excluded.list',id,JSON.stringify(list));
 const loginOf=id=>{const row=one('SELECT starter FROM logins WHERE person=?',id);return !row?'none':row.starter===null?'set':row.starter>now()?'starter':'late'};
 const freeEmail=(email,id)=>need(!email||!db.all('SELECT a.person FROM alerts a JOIN people p ON p.id=a.person WHERE p.active=1 AND lower(a.email)=? AND a.person<>?',email.toLowerCase(),id).length,409,'Someone else already uses that email.');
 async function setPassword(id,text,starter=null){const salt=secret(16),h=await scramble(text,salt);db.all('INSERT INTO logins VALUES(?,?,?,?) ON CONFLICT(person) DO UPDATE SET salt=excluded.salt,hash=excluded.hash,starter=excluded.starter',id,salt,h,starter)}
 /* Puts this device in the person's name. The same person signing in again keeps what they had picked up on it. */
 async function connect(p,b,bearer){
  const token=secret(),h=await hash(token),old=await device(bearer),name=short(b.device)||'iPad',build=short(b.build,20);
  return db.tx(()=>{
   need(mayWork(person(p.id)),403,'Your access is turned off. Ask a manager.');need(old?.state!=='off'||!mayWork(person(old.person)),403,'This device is locked. A manager can turn it back on.');
   if(old&&old.person===p.id&&old.state==='on')db.all('UPDATE devices SET hash=?,name=?,build=?,seen=? WHERE id=?',h,name,build,now(),old.id);
   else{
    if(old&&old.state!=='released'){db.all("UPDATE devices SET state='released' WHERE id=?",old.id);work.releaseDevice(old.id)}
    db.all("INSERT INTO devices VALUES(?,?,?,?,?,'on',?,?)",secret(12),p.id,h,name,build,now(),now());
   }
   note(p.name,'signed in on '+name);return {token,...appView(p),...machineView(b.machines),...pastView(b.history)};
  });
 }
 const alertEmail=v=>{const e=short(v,254);need(!e||/^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(e),400,'Check that email address.');return e};

 /* Monday. A token is typed on the admin site and used only here. It never goes to an iPad or back to a page. */
 const connections=()=>db.all('SELECT m.*,p.name AS owner FROM monday m JOIN people p ON p.id=m.person WHERE p.active=1 ORDER BY p.name COLLATE NOCASE').map(m=>({...m,account:JSON.parse(m.account),boards:JSON.parse(m.boards)}));
 // An admin uses their own. Anyone else uses the admin they are set to, or the only one there is.
 function mondayFor(p){
  const all=connections(),set=one('SELECT admin FROM files_through WHERE person=?',p.id)?.admin,own=all.find(m=>m.person===p.id);if(own)return own;
  return set?all.find(m=>m.person===set)??null:all.length===1?all[0]:null;
 }
 const usable=m=>!!m&&m.boards.some(b=>b.on);
 async function monday(m,work){
  need(web,503,'Monday is not available here.');
  try{const out=await work();if(m.problem)db.all('UPDATE monday SET problem=NULL WHERE person=?',m.person);return out}
  catch(e){
   if(e.status)throw e;if(!Object.hasOwn(MONDAY_PROBLEMS,e?.code))throw e;
   if(m.person&&['refused','forbidden'].includes(e.code))db.all('UPDATE monday SET problem=? WHERE person=? AND version=?',e.code,m.person,m.version);
   throw fail(...MONDAY_PROBLEMS[e.code],'monday-'+e.code);
  }
 }
 // New customer boards join by themselves. One that was switched off stays off, and so does a production board, which lists the same jobs again.
 const mergeBoards=(fresh,old=[])=>fresh.map(b=>({...b,on:old.find(x=>x.id===b.id)?.on??!/production/i.test(b.name)}));
 async function refreshBoards(m){
  const {boards}=await readBoards(web,m.token),saved=one('SELECT boards FROM monday WHERE person=?',m.person),next=mergeBoards(boards,saved?JSON.parse(saved.boards):m.boards);
  db.all('UPDATE monday SET boards=?,checked=? WHERE person=? AND version=?',JSON.stringify(next),now(),m.person,m.version);m.boards=next;m.checked=now();
 }
 const lookUp=(m,job)=>search(m,on=>findItems(web,m.token,on,job));
 // A machine can be on the list under a second number, and any past job that used either one counts.
 function lookUpUnit(m,unit){
  const key=plainKey(unit),units=new Set([unit]);for(const r of machines()){const x=JSON.parse(r.data);if([x.unit,x.alt].some(u=>u&&plainKey(u)===key))for(const u of [x.unit,x.alt])if(u&&/\d/.test(u)&&plainKey(u).length>1)units.add(u)}
  return search(m,async on=>{
   const all=new Map((await findUnit(web,m.token,on,[...units].slice(0,4))).map(x=>[x.id,x]));if(/^\d{4,6}$/.test(unit))for(const x of await findItems(web,m.token,on,unit))all.set(x.id,x);
   return [...all.values()].sort((a,b)=>b.received.localeCompare(a.received)||b.e2.localeCompare(a.e2));
  });
 }
 async function search(m,find){
  const look=async()=>{const on=m.boards.filter(b=>b.on);return (await find(on)).map(x=>({...x,files:on.find(b=>b.id===x.board).files,office:on.find(b=>b.id===x.board).office,place:on.find(b=>b.id===x.board).name}))};
  let found;try{found=await look()}catch(e){if(e?.code!=='changed')throw e;await refreshBoards(m);return look()}
  if(!found.length&&now()-m.checked>10*MIN){const had=JSON.stringify(m.boards.filter(b=>b.on));await refreshBoards(m);if(JSON.stringify(m.boards.filter(b=>b.on))!==had)found=await look()}
  return found;
 }
 const unitOf=(customer,word)=>!!one('SELECT id FROM machines WHERE key=?',plainKey(customer)+'|'+plainKey(word));
 const itemView=x=>({id:x.id,name:tidyName(x.name),place:x.place,e2:x.e2,received:x.received,...readName(x.name,x.place,unitOf)});
 const ONMONDAY=/^\d{4,6}(-\d{1,2})?$/,mondayJob=v=>{const job=String(v??'').trim();need(ONMONDAY.test(job)&&jobParts(job),400,'Check the job number.');return job};
 // One item, picked from a search. It has to be on a board that is in use.
 async function pickedItem(m,id){need(/^\d{1,24}$/.test(id),400,'Choose a job.');const x=await readItem(web,m.token,id),b=x&&m.boards.find(b=>b.on&&b.id===x.board);need(b,404,'That job is no longer on Monday.');return [{...x,files:b.files,office:b.office}]}
 // Prices are for the office. A technician never gets a quote, purchase order or invoice, not in the list and not by asking for it.
 async function filesFor(p,m,items){
  const all=await readFiles(web,m.token,items);if(SITE.includes(p.role))return all.map(x=>({...x,hidden:0}));
  return all.map(x=>({...x,files:x.files.filter(f=>!f.office),hidden:x.files.filter(f=>f.office).length}));
 }
 // Boards saved before those columns were known are read once more.
 const upToDate=async m=>{if(m.boards.some(b=>!Array.isArray(b.office)))await refreshBoards(m)};
 const reportItems=async(m,b)=>b.item===undefined?(await lookUp(m,mondayJob(b.job))).slice(0,20):pickedItem(m,String(b.item));
 const connected=p=>{const m=mondayFor(p);need(usable(m),409,'Monday is not connected for you yet. Ask your admin.');return m};
 const filing=new Map();
 /* Adds one finished report to the job's item. Asking twice for the same report adds it once. */
 async function fileReport(p,{id,job,name,item},bytes){
  const done=one('SELECT * FROM filed WHERE id=?',id);if(done)return {state:'filed',place:done.place,at:done.at};
  const m=connected(p);
  return monday(m,async()=>{
   const found=await lookUp(m,job);if(!found.length)return {state:'none'};
   const linked=one('SELECT item FROM mondayjobs WHERE job=? AND admin=?',job,m.person)?.item,to=item?found.find(x=>x.id===item):found.length===1?found[0]:found.find(x=>x.id===linked);
   if(!to)return {state:'several',items:found.slice(0,20).map(itemView)};
   if(item)db.all('INSERT INTO mondayjobs VALUES(?,?,?) ON CONFLICT(job,admin) DO UPDATE SET item=excluded.item',job,m.person,item);
   const [there]=await readFiles(web,m.token,[to]);
   if(!there.files.some(f=>f.name===name))await addFile(web,m.token,{item:to.id,column:to.files,name,bytes});
   db.all('INSERT INTO filed VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING',id,job,to.id,name,tidyName(to.name),now());note(p.name,'filed '+name+' on Monday, on '+to.name);
   return {state:'filed',place:tidyName(to.name),at:now()};
  });
 }

 async function session(p){const token=secret(),h=await hash(token);sweep();db.all('INSERT INTO sessions VALUES(?,?,?)',h,p.id,now()+12*HOUR);return token}
 async function who(token){
  if(!token)return null;const h=await hash(token);
  const row=one('SELECT p.*,s.hash AS session FROM sessions s JOIN people p ON p.id=s.person WHERE s.hash=? AND s.expires>?',h,now());
  return row&&row.active&&SITE.includes(row.role)?row:null;
 }
 async function newRecovery(id){const codes=Array.from({length:8},()=>wordy(20)),hashes=await Promise.all(codes.map(hash));db.tx(()=>{db.all('DELETE FROM recovery WHERE person=?',id);for(const h of hashes)db.all('INSERT INTO recovery VALUES(?,?)',h,id)});return codes.map(groups)}
 function challenge(kind,data){sweep();const id=secret(16),value=secret(32);db.all('INSERT INTO challenges VALUES(?,?,?,?,?)',id,kind,value,JSON.stringify(data),now()+5*MIN);return {id,challenge:value}}
 const takeChallenge=(id,kind)=>{const row=db.all('DELETE FROM challenges WHERE id=? AND kind=? AND expires>? RETURNING *',String(id??''),kind,now())[0];need(row,400,'That took too long. Try again.');return {...row,data:JSON.parse(row.data)}};

 // Who may change whom. Admins look after the shop floor; only owners look after admins and owners.
 const mayManage=(me,role)=>me.role==='owner'||!SITE.includes(role);
 function target(me,id){const p=person(id);need(p,404,'That person is no longer on the list. Refresh the page.');need(mayManage(me,p.role),403,'Only an owner can change an admin or owner.');return p}

 const api={
  async state(_,{token}){const me=await who(token);return {setup:!hasOwner(),setupReady:setupCode.length>=12,...(!hasOwner()&&setupCode.length<12&&{setupIssue:setupCode?'short':'missing'}),me:me&&{id:me.id,name:me.name,role:me.role}}},

  /* Passkeys */
  async 'passkey/options'(b,{token,rpId}){
   let p,data;
   if(b.via==='setup'){
    need(!hasOwner(),409,'This site is already set up. Sign in instead.');need(setupCode.length>=12,503,'The setup code has not been added at the hosting company yet.');
    guard('setup');if(!same(await hash(String(b.code??'').trim()),await hash(setupCode))){missed('setup');throw fail(403,'That setup code is not right.')}
    cleared('setup');p={id:secret(12),name:cleanName(b.name)};data={via:'setup',person:p.id,name:p.name};
   }else if(b.via==='invite'){
    const h=await hash(plainCode(b.code)),row=one("SELECT * FROM invites WHERE hash=? AND kind='site' AND expires>?",h,now());p=row&&person(row.person);
    need(p?.active&&SITE.includes(p.role),403,'That link has been used or has expired. Ask for a new one.');data={via:'invite',person:p.id,invite:h};
   }else{p=await who(token);need(p,401,'Sign in first.');data={via:'self',person:p.id}}
   const known=db.all('SELECT id FROM passkeys WHERE person=?',p.id).map(r=>({type:'public-key',id:r.id}));
   return {...challenge('register',data),rp:{id:rpId,name:'Carol Lake Inspects admin'},user:{id:b64(enc.encode(p.id)),name:p.name,displayName:p.name},exclude:known};
  },
  async 'passkey/save'(b,ctx){
   const c=takeChallenge(b.ticket,'register'),clientData=unb64(b.clientData),authData=unb64(b.authData),spki=unb64(b.publicKey),id=unb64(b.id,1024),alg=Number(b.alg);
   need(KEYS[alg],400,'This device’s sign-in type is not supported. Try your phone instead.');
   const counter=await readAuthenticator({clientData,authData,challenge:c.challenge,type:'webauthn.create',origin:ctx.origin,rpId:ctx.rpId});
   const size=authData.length>=55?authData[53]*256+authData[54]:0;need((authData[32]&64)&&size>0&&same8(authData.slice(55,55+size),id),400,'That sign-in could not be read. Try again.');
   try{await importKey(spki,alg)}catch{throw fail(400,'This device’s sign-in type is not supported. Try your phone instead.')}
   const via=c.data.via,me=via==='self'?await who(ctx.token):null;
   const p=db.tx(()=>{
    if(via==='setup'){need(!hasOwner(),409,'This site is already set up. Sign in instead.');db.all("INSERT INTO people(id,name,role,active,created) VALUES(?,?,'owner',1,?)",c.data.person,c.data.name,now())}
    if(via==='invite')need(db.all("DELETE FROM invites WHERE hash=? AND kind='site' AND expires>? RETURNING hash",c.data.invite,now()).length,403,'That link has been used or has expired. Ask for a new one.');
    if(via==='self')need(me?.id===c.data.person,401,'Sign in first.');
    const p=person(c.data.person);need(p?.active&&SITE.includes(p.role),403,'That sign-in is no longer allowed.');
    need(!one('SELECT id FROM passkeys WHERE id=?',b64(id)),409,'That sign-in is already saved.');
    db.all('INSERT INTO passkeys VALUES(?,?,?,?,?,?,?,NULL)',b64(id),p.id,b64(spki),alg,counter,short(b.label)||'Sign-in',now());
    note(p.name,via==='setup'?'set up this site':'added a sign-in: '+(short(b.label)||'Sign-in'));return p;
   });
   const codes=one('SELECT hash FROM recovery WHERE person=?',p.id)?null:await newRecovery(p.id);
   return {codes,session:via==='self'?undefined:await session(p)};
  },
  async 'signin/options'(_,{rpId}){return {...challenge('signin',{}),rpId}},
  async signin(b,ctx){
   const c=takeChallenge(b.ticket,'signin'),key=one('SELECT * FROM passkeys WHERE id=?',b64(unb64(b.id,1024))),p=key&&person(key.person);
   need(p?.active&&SITE.includes(p.role),401,'That sign-in is not allowed here. Ask an owner.');
   const clientData=unb64(b.clientData),authData=unb64(b.authData),counter=await readAuthenticator({clientData,authData,challenge:c.challenge,type:'webauthn.get',origin:ctx.origin,rpId:ctx.rpId});
   const signed=new Uint8Array(authData.length+32);signed.set(authData);signed.set(new Uint8Array(await crypto.subtle.digest('SHA-256',clientData)),authData.length);
   const sig=unb64(b.signature),ok=await crypto.subtle.verify(KEYS[key.alg][1],await importKey(unb64(key.spki),key.alg),key.alg===-7?rawSignature(sig):sig,signed);
   need(ok,401,'That sign-in was not accepted.');need(!(key.counter||counter)||counter>key.counter,401,'That sign-in was already used. Ask an owner for help.');
   db.all('UPDATE passkeys SET counter=?,used=? WHERE id=?',counter,now(),key.id);return {session:await session(p)};
  },
  async recover(b){
   guard('recover');const h=await hash(plainCode(b.code)),row=one('SELECT * FROM recovery WHERE hash=?',h),p=row&&person(row.person);
   if(!(p?.active&&SITE.includes(p.role))){missed('recover');throw fail(403,'That recovery code is not right, or it was already used.')}
   need(db.all('DELETE FROM recovery WHERE hash=? RETURNING hash',h).length,403,'That recovery code was already used.');
   cleared('recover');note(p.name,'signed in with a recovery code');return {session:await session(p)};
  },

  /* The iPad app. A device token does nothing except the calls that start with app/. */
  async 'app/login'(b,{bearer}){
   const email=short(b.email,254).toLowerCase(),text=typeof b.password==='string'?b.password.slice(0,200):'';need(email&&text,400,'Enter your work email and password.');
   // Each try is counted before it is looked at, so a burst of guesses gets no further than five.
   const key='login:'+await hash(email);guard(key);missed(key);sweep();
   const found=db.all('SELECT l.*,p.active FROM alerts a JOIN logins l ON l.person=a.person JOIN people p ON p.id=a.person WHERE lower(a.email)=? AND p.active=1',email),row=found.length===1?found[0]:null;
   // The same work is done for an email that is not on the list, so the wait gives nothing away.
   const h=await scramble(row&&row.starter!==null?plainCode(text):text,row?.salt??'nobody');
   need(row&&same(h,row.hash),403,'That email or password is not right. Forgot it? A manager can give you a new one.');
   need(row.starter===null||row.starter>now(),403,'That starter password has run out. Ask a manager for a new one.');
   const p=person(row.person);cleared(key);need(p?.active,403,'Your access is turned off. Ask a manager.');need(mayWork(p),403,'Your company’s side of the app isn’t ready yet. This sign-in will work once it is.');
   return row.starter===null?connect(p,b,bearer):{state:'choose',ticket:challenge('password',{person:p.id,salt:row.salt}).id};
  },
  /* The first sign-in ends with the person's own password, which nobody else has seen. */
  async 'app/password'(b,{bearer}){
   const open=one("SELECT data FROM challenges WHERE id=? AND kind='password' AND expires>?",String(b.ticket??''),now());need(open,400,'That took too long. Sign in again.');
   const {person:id}=JSON.parse(open.data),email=work.emailOf(id).toLowerCase(),text=goodPassword(b.password,email),c=takeChallenge(b.ticket,'password'),row=one('SELECT * FROM logins WHERE person=?',id),p=person(id);
   need(row&&row.starter!==null&&row.salt===c.data.salt&&mayWork(p),403,'That starter password was replaced. Sign in again.');
   need(!same(await scramble(plainCode(text),row.salt),row.hash),400,'Choose a password of your own, not the starter one.');
   await setPassword(id,text);return connect(p,b,bearer);
  },
  async 'app/check'(b,{bearer}){
   const d=await device(bearer),p=d&&person(d.person);
   if(d?.state==='released')return {state:'released'};
   if(!d||d.state!=='on'||!mayWork(p))return {state:'off'};
   db.all('UPDATE devices SET seen=?,build=? WHERE id=?',now(),short(b.build,20),d.id);return {...appView(p),...machineView(b.machines),...pastView(b.history)};
  },
  async 'app/backup/put'(b,{bearer}){
   await onShift(bearer);let bytes;
   try{bytes=Uint8Array.from(atob(String(b.data??'')),c=>c.charCodeAt(0))}catch{throw fail(400,'That backup could not be read.')}
   need(bytes.length&&bytes.length<=PIECE,413,'That is too much to save at once.');const h=b64(await crypto.subtle.digest('SHA-256',bytes));
   return db.tx(()=>{
    if(one('SELECT hash FROM pieces WHERE hash=?',h)){db.all('UPDATE loose SET created=? WHERE hash=?',now(),h);return {hash:h}}
    if(stored()+bytes.length>room){sweepPieces();if(stored()+bytes.length>room)throw fail(507,'The backup is full. Ask an admin to remove old jobs on the admin website.','full')}
    db.all('INSERT INTO pieces VALUES(?,?,?)',h,bytes.length,bytes);db.all('INSERT INTO loose VALUES(?,?)',h,now());storedBy(bytes.length);return {hash:h};
   });
  },
  async 'app/backup/save'(b,{bearer}){
   const {d,p}=await onShift(bearer),id=String(b.id??''),job=String(b.job??'');need(BACKUP_ID.test(id)&&JOB.test(job),400,'That backup could not be read.');
   const state=hashList(b.state,200),pieces=new Set([...state,...hashList(b.files,3000)]);need(state.length,400,'That backup could not be read.');
   const about=Object.fromEntries(['customer','unit','serial','brand','cyl','stage'].map(k=>[k,short(b.about?.[k],140)]));
   const done=b.history?readPast({...b.history,job}):null;
   return db.tx(()=>{
    const missing=[...pieces].filter(h=>!one('SELECT hash FROM pieces WHERE hash=?',h));if(missing.length)return {missing};
    const key=backupKey(id,d.id),before=new Set(db.all('SELECT hash FROM used WHERE backup=?',key).map(r=>r.hash)),gone=[...before].filter(h=>!pieces.has(h));
    for(const h of pieces)if(!before.has(h)){db.all('INSERT INTO used VALUES(?,?)',h,key);db.all('DELETE FROM loose WHERE hash=?',h)}
    for(const h of gone)db.all('DELETE FROM used WHERE hash=? AND backup=?',h,key);
    db.all('INSERT INTO backups VALUES(?,?,?,?,?,?,?) ON CONFLICT(id,device) DO UPDATE SET person=excluded.person,job=excluded.job,about=excluded.about,state=excluded.state,at=excluded.at',id,d.id,p.id,job,JSON.stringify(about),JSON.stringify(b.state),now());
    // A submitted inspection joins the history. It stays there when the backup is cleared to make room.
    if(done&&keepPast('job-'+id,done)!=='same')pastChanged();
    dropPieces(gone);sweepPieces();return {at:now()};
   });
  },
  async 'app/backup/list'(_,{bearer}){await onShift(bearer);return {backups:backupRows()}},
  async 'app/backup/open'(b,{bearer}){
   await onShift(bearer);const row=one('SELECT state FROM backups WHERE id=? AND device=?',String(b.id??''),String(b.device??''));need(row,404,'That backup is no longer there.');return {state:JSON.parse(row.state)};
  },
  async 'app/backup/get'(b,{bearer}){
   await onShift(bearer);const row=one('SELECT data FROM pieces WHERE hash=?',String(b.hash??''));need(row,404,'Part of that backup is missing.');
   const bytes=new Uint8Array(row.data);let text='';for(let i=0;i<bytes.length;i+=8192)text+=String.fromCharCode(...bytes.subarray(i,i+8192));return {data:btoa(text)};
  },
  ...work.api,
  async 'app/monday/find'(b,{bearer}){
   const {p}=await onShift(bearer),job=mondayJob(b.job),m=connected(p);return monday(m,async()=>({items:(await lookUp(m,job)).slice(0,20).map(itemView)}));
  },
  async 'app/monday/unit'(b,{bearer}){
   const {p}=await onShift(bearer),unit=short(b.unit,40),m=connected(p);need(/\d/.test(unit)&&plainKey(unit).length>1,400,'Type a unit number.');
   return monday(m,async()=>{const found=await lookUpUnit(m,unit);return {items:found.slice(0,60).map(itemView),more:Math.max(0,found.length-60)}});
  },
  // The old reports are in the same files column.
  async 'app/monday/files'(b,{bearer}){
   const {p}=await onShift(bearer),m=connected(p);
   return monday(m,async()=>{await upToDate(m);const found=await reportItems(m,b),files=await filesFor(p,m,found);return {items:found.map((x,i)=>({name:tidyName(x.name),hidden:files[i].hidden,files:files[i].files.slice(0,60).map(({office,...f})=>f)}))}});
  },
  // The link opens without a Monday sign-in, so it is given only for a file that really is on that job.
  async 'app/monday/open'(b,{bearer}){
   const {p}=await onShift(bearer),id=String(b.file??''),m=connected(p);
   return monday(m,async()=>{await upToDate(m);const files=(await filesFor(p,m,await reportItems(m,b))).flatMap(x=>x.files);need(files.some(f=>f.id===id),404,'That file is no longer on Monday.');return {url:await fileLink(web,m.token,id)}});
  }
 };
 const REPORT='app/monday/file',REPORT_ROOM=60_000_000;
 // A report comes as the PDF itself, with what it is in the address.
 async function takeReport(request,url,bearer){
  const {p}=await onShift(bearer),v=k=>url.searchParams.get(k)??'',id=v('id'),job=v('job'),name=short(v('name'),160),item=v('item');
  need(/^[0-9a-f]{64}$/.test(id)&&JOB.test(job)&&/^[^\\/]{1,155}\.pdf$/i.test(name)&&/^\d{0,24}$/.test(item),400,'That report could not be read.');
  need(!job.startsWith('00000-'),400,'The demo job is not filed on Monday.');
  need(Number(request.headers.get('content-length')??0)<=REPORT_ROOM,413,'That report is too big for Monday.');
  const bytes=new Uint8Array(await request.arrayBuffer());need(bytes.length<=REPORT_ROOM,413,'That report is too big for Monday.');need(dec.decode(bytes.subarray(0,5))==='%PDF-',400,'That report could not be read.');
  // A second try that comes in while the first is still going waits for it.
  if(!filing.has(id))filing.set(id,fileReport(p,{id,job,name,item},bytes).finally(()=>filing.delete(id)));return filing.get(id);
 }
 const device=async token=>token?one('SELECT * FROM devices WHERE hash=?',await hash(token)):null;
 function appView(p){
  const {values}=settings();
  const s=sender();
  return {state:'on',monday:usable(mondayFor(p)),qc:work.needsQC(p),sender:s&&{address:s.address,name:s.name,password:s.password,host:s.host},person:{id:p.id,name:p.name,role:p.role,roleName:ROLES[p.role],duties:work.dutiesOf(p),companies:companiesOf(p.id)},
   settings:{recipients:values.recipients?.length?values.recipients:null,limits:values.limits&&Object.keys(values.limits).length?values.limits:null,watch:values.watch??[],paint:values.paint,offlineDays:values.offlineDays}};
 }

 /* Everything below needs a signed-in admin or owner. */
 const site={
  async all(me){
   const {values,versions}=settings(),keys=db.all('SELECT person,COUNT(*) AS n FROM passkeys GROUP BY person');
   const s=sender();
   return {me:{id:me.id,name:me.name,role:me.role},settings:values,versions,sender:s&&{address:s.address,name:s.name,host:s.host,version:s.version,tested:s.tested},
    people:db.all('SELECT * FROM people ORDER BY active DESC,name COLLATE NOCASE').map(p=>({id:p.id,name:p.name,role:p.role,active:!!p.active,duties:work.dutiesOf(p),companies:companiesOf(p.id),email:work.emailOf(p.id),login:loginOf(p.id),canSignIn:keys.some(k=>k.person===p.id),through:one('SELECT admin FROM files_through WHERE person=?',p.id)?.admin??null,files:mondayFor(p)?.person??null,editable:mayManage(me,p.role),devices:db.all("SELECT id,name,build,state,created,seen FROM devices WHERE person=? AND state<>'released' ORDER BY seen DESC",p.id)})),
    passkeys:db.all('SELECT id,label,created,used FROM passkeys WHERE person=? ORDER BY created',me.id),recoveryLeft:one('SELECT COUNT(*) AS n FROM recovery WHERE person=?',me.id).n,owners:owners().length,
    // Everyone here can see who is connected. Only that admin or an owner sees or changes the boards.
    monday:connections().map(m=>({person:m.person,name:m.owner,account:m.account,problem:m.problem,checked:m.checked,version:m.version,editable:m.person===me.id||me.role==='owner',on:m.boards.filter(b=>b.on).length,...((m.person===me.id||me.role==='owner')&&{boards:m.boards.map(b=>({id:b.id,name:b.name,space:b.space,on:b.on}))})})),
    log:db.all('SELECT at,who,what FROM log ORDER BY id DESC LIMIT 200')};
  },
  async signout(me){db.all('DELETE FROM sessions WHERE hash=?',me.session);return {signedOut:true}},
  async 'people/add'(me,b){
   const name=cleanName(b.name),role=String(b.role);need(Object.hasOwn(ROLES,role),400,'Choose a role.');need(mayManage(me,role),403,'Only an owner can add an admin or owner.');
   need(!db.all('SELECT name FROM people WHERE active=1').some(p=>p.name.toLowerCase()===name.toLowerCase()),409,'Someone with that name is already on the list. Add a last name or initial.');
   const duties=b.duties===undefined?null:work.readDuties(b.duties),email=alertEmail(b.email),companies=b.companies===undefined?null:readCompanies(b.companies),id=secret(12);freeEmail(email,id);if(companies)setCompanies(id,companies);if(duties)work.setDuties(id,duties);work.setEmail(id,email);db.all('INSERT INTO people(id,name,role,active,created) VALUES(?,?,?,1,?)',id,name,role,now());if(one('SELECT person FROM monday WHERE person=?',me.id))db.all('INSERT INTO files_through VALUES(?,?)',id,me.id);note(me.name,'added '+name+' as '+ROLES[role]);return {id};
  },
  async 'people/update'(me,b){
   return db.tx(()=>{
    const p=target(me,b.id),name=b.name===undefined?p.name:cleanName(b.name),role=b.role===undefined?p.role:String(b.role),active=b.active===undefined?!!p.active:b.active===true;
    need(Object.hasOwn(ROLES,role),400,'Choose a role.');need(mayManage(me,role),403,'Only an owner can make someone an admin or owner.');
    if(role!==p.role||active!==!!p.active){
     need(p.id!==me.id,409,'You can’t change your own access. Another owner has to do that.');
     if(p.role==='owner'&&owners().every(o=>o.id===p.id))throw fail(409,'Keep at least one owner who can sign in.');
    }
    need(name===p.name||!db.all('SELECT id,name FROM people WHERE active=1').some(x=>x.id!==p.id&&x.name.toLowerCase()===name.toLowerCase()),409,'Someone with that name is already on the list.');
    if(b.duties!==undefined){const list=work.readDuties(b.duties),was=work.dutiesOf(p);if(list.join()!==was.join()){work.setDuties(p.id,list);note(me.name,'changed what '+name+' does')}}
    if(b.email!==undefined){const email=alertEmail(b.email);if(email.toLowerCase()!==work.emailOf(p.id).toLowerCase())freeEmail(email,p.id);work.setEmail(p.id,email);if(!email)db.all('DELETE FROM logins WHERE person=?',p.id)}
    if(b.companies!==undefined){const list=readCompanies(b.companies);if(list.join()!==companiesOf(p.id).join()){setCompanies(p.id,list);note(me.name,'set '+name+' to '+list.map(k=>COMPANIES[k]).join(' and '))}}
    if(!active||!companiesOf(p.id).includes('clhm'))work.release(p.id);if(!active)db.all('DELETE FROM logins WHERE person=?',p.id);
    db.all('UPDATE people SET name=?,role=?,active=? WHERE id=?',name,role,active?1:0,p.id);
    if(!active||!SITE.includes(role)){for(const t of ['sessions','passkeys','recovery','monday'])db.all(`DELETE FROM ${t} WHERE person=?`,p.id)}
    if(!active||role!==p.role)db.all('DELETE FROM invites WHERE person=?',p.id);
    if(name!==p.name)note(me.name,'renamed '+p.name+' to '+name);if(role!==p.role)note(me.name,'changed '+name+' from '+ROLES[p.role]+' to '+ROLES[role]);if(active!==!!p.active)note(me.name,(active?'turned on ':'turned off ')+name);
    return {saved:true};
   });
  },
  /* A starter password, shown once to the manager who asked. The person has to replace it the first time they sign in. */
  async 'people/password'(me,b){
   const p=b.id===me.id?person(me.id):target(me,b.id),email=work.emailOf(p.id),code=wordy(15),starter=now()+7*DAY;need(p.active,409,'Turn this person on first.');need(email,409,'Add their work email first.');freeEmail(email,p.id);
   await setPassword(p.id,code,starter);cleared('login:'+await hash(email.toLowerCase()));note(me.name,'made a starter password for '+p.name);return {email,password:groups(code),expires:starter};
  },
  /* A link that sets up a passkey for this website. */
  async 'people/invite'(me,b){
   const code=wordy(20),h=await hash(code),expires=now()+DAY,p=b.id===me.id?person(me.id):target(me,b.id);need(p.active,409,'Turn this person on first.');need(SITE.includes(p.role),409,'Only admins and owners can sign in here.');
   db.tx(()=>{db.all('DELETE FROM invites WHERE person=?',p.id);db.all("INSERT INTO invites VALUES(?,?,'site',?,?)",h,p.id,me.id,expires);note(me.name,'made an admin site link for '+p.name)});
   return {code:groups(code),expires};
  },
  async 'devices/set'(me,b){
   const d=one('SELECT * FROM devices WHERE id=?',String(b.id??''));need(d,404,'That iPad is no longer on the list.');const p=d.person===me.id?person(me.id):target(me,d.person);
   const words={on:'turned on ',off:'turned off ',released:'removed '};need(Object.hasOwn(words,b.state)&&d.state!=='released',400,'Choose what to do with that iPad.');
   db.all('UPDATE devices SET state=? WHERE id=?',b.state,d.id);if(b.state==='released')work.releaseDevice(d.id);note(me.name,words[b.state]+p.name+'’s '+d.name);return {saved:true};
  },
  async settings(me,b){
   const key=String(b.key);need(Object.hasOwn(SETTINGS,key),400,'That setting does not exist.');const value=SETTINGS[key](b.value);
   return db.tx(()=>{
    const old=one('SELECT version FROM settings WHERE key=?',key)?.version??0;need(Number(b.version)===old,409,'Someone else changed this while you had it open. Check the new version and save again.');
    db.all('INSERT INTO settings VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,version=excluded.version',key,JSON.stringify(value),old+1);note(me.name,'changed '+SETTING_NAMES[key]);return {saved:true};
   });
  },
  async 'machines/list'(){return {version:listVersion(),machines:machines().map(r=>({...JSON.parse(r.data),id:r.id,version:r.version}))}},
  async 'machines/save'(me,b){
   return db.tx(()=>{
    const old=b.id===undefined?null:machine(b.id);need(b.id===undefined||old,404,'That machine is no longer on the list. Refresh the page.');
    need(!old||Number(b.version)===old.version,409,'Someone else changed this machine while you had it open. Refresh the page and try again.');
    const m=readMachine(b,old?.data);if(!old||plainKey(old.customer)!==plainKey(m.customer))m.customer=spellings().get(plainKey(m.customer))??m.customer;const key=machineKey(m),twin=one('SELECT id FROM machines WHERE key=?',key);
    need(!twin||twin.id===old?.id,409,m.customer+' already has a unit '+m.unit+'. Edit that one instead.');
    need(old||one('SELECT COUNT(*) AS n FROM machines').n<MACHINES,409,'The machine list is full.');
    const id=old?.id??secret(9);machineSaved(id,key,m,(old?.version??0)+1);listChanged();
    note(me.name,(old?'changed ':'added ')+m.customer+' unit '+m.unit);return {id};
   });
  },
  async 'machines/remove'(me,b){
   need(Array.isArray(b.ids)&&b.ids.length&&b.ids.length<=MACHINES,400,'Choose what to remove.');
   return db.tx(()=>{
    const gone=b.ids.map(id=>db.all('DELETE FROM machines WHERE id=? RETURNING customer,unit',String(id))[0]).filter(Boolean);
    need(gone.length,404,'That machine is already gone.');listChanged();
    note(me.name,'removed '+(gone.length===1?gone[0].customer+' unit '+gone[0].unit:gone.length+' machines from the list'));return {removed:gone.length};
   });
  },
  /* A spreadsheet adds and updates. A blank cell never wipes out what is already saved, and nothing is removed. */
  async 'machines/import'(me,b){
   need(Array.isArray(b.rows)&&b.rows.length&&b.rows.length<=MACHINES,400,'There is nothing to add in that list.');
   return db.tx(()=>{
    let added=0,changed=0,same=0;const known=spellings();
    for(const row of b.rows){
     const given=Object.fromEntries(Object.entries(row??{}).filter(([k,v])=>k==='extra'||cell(v,500)));
     const found=one('SELECT id FROM machines WHERE key=?',machineKey(readMachine(given))),old=found&&machine(found.id);
     if(old&&Array.isArray(given.extra))given.extra=[...(old.data.extra??[]),...given.extra];
     if(old){given.customer=old.customer;given.unit=old.unit}
     const m=readMachine(given,old?.data),spelled=known.get(plainKey(m.customer));if(spelled)m.customer=spelled;else known.set(plainKey(m.customer),m.customer);
     if(old&&JSON.stringify(m)===JSON.stringify(old.data)){same++;continue}
     machineSaved(old?.id??secret(9),machineKey(m),m,(old?.version??0)+1);if(old)changed++;else added++;
    }
    need(one('SELECT COUNT(*) AS n FROM machines').n<=MACHINES,409,'The list can hold up to 10,000 machines.');
    if(added||changed){listChanged();note(me.name,'imported machines: '+added+' added, '+changed+' changed')}
    return {added,changed,same};
   });
  },
  async 'history/list'(){return {history:past()}},
  /* Past jobs from the old system. Importing the same file again changes nothing. */
  async 'history/import'(me,b){
   need(Array.isArray(b.rows)&&b.rows.length&&b.rows.length<=HISTORY,400,'There are no jobs to add in that file.');
   return db.tx(()=>{
    const n={added:0,changed:0,same:0};
    for(const row of b.rows){const id=String(row?.id??'');need(PAST_ID.test(id)&&id.startsWith('gc-'),400,'That file could not be read.');n[keepPast(id,readPast(row))]++}
    need(one('SELECT COUNT(*) AS n FROM history').n<=HISTORY,409,'The history can hold up to 10,000 jobs.');
    if(n.added||n.changed){pastChanged();note(me.name,'imported past jobs: '+n.added+' added, '+n.changed+' changed')}
    return n;
   });
  },
  async 'history/remove'(me,b){
   return db.tx(()=>{const row=db.all('DELETE FROM history WHERE id=? RETURNING job',String(b.id??''))[0];need(row,404,'That job is already gone.');pastChanged();note(me.name,'removed job '+row.job+' from the history');return {saved:true}});
  },
  async 'backups/list'(){return {backups:backupRows(),bytes:stored(),room}},
  async 'backups/remove'(me,b){
   return db.tx(()=>{
    const row=db.all('DELETE FROM backups WHERE id=? AND device=? RETURNING id,device,job',String(b.id??''),String(b.device??''))[0];need(row,404,'That backup is already gone.');
    dropPieces(db.all('DELETE FROM used WHERE backup=? RETURNING hash',backupKey(row.id,row.device)).map(r=>r.hash));note(me.name,'removed a backup of job '+row.job);return {saved:true};
   });
  },
  /* Only owners look after the sender. It is saved after a test email works, unless the mail server could not be tested from here. */
  async 'sender/save'(me,b){
   need(me.role==='owner',403,'Only an owner can change the email sender.');
   const old=sender(),address=short(b.address,254),host=(short(b.host,200)||usualHost(address)).toLowerCase(),typed=short(b.password,200);
   need(EMAIL.test(address),400,'Check the sender’s email address.');need(HOST.test(host),400,'Check the mail server name.');
   need(Number(b.version)===(old?.version??0),409,'Someone else changed this while you had it open. Refresh the page and try again.');
   const kept=old&&old.address.toLowerCase()===address.toLowerCase()&&old.host===host;need(typed||kept,400,'Enter the app password.');
   const google=host==='smtp.gmail.com',password=!typed?old.password:google?typed.replace(/\s/g,''):typed;
   need(!google||/^[a-z]{16}$/i.test(password),400,'A Google app password is 16 letters. Your normal password won’t work here.');
   const next={address,host,password,name:cleanName(short(b.name)||'Carol Lake Inspects').replace(/["\\<>]/g,'')||'Carol Lake Inspects'};
   if(b.untested!==true)await testSender(next);
   return db.tx(()=>{
    need((sender()?.version??0)===Number(b.version),409,'Someone else changed this while you had it open. Refresh the page and try again.');
    db.all('INSERT INTO sender VALUES(1,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET address=excluded.address,name=excluded.name,password=excluded.password,host=excluded.host,version=excluded.version,tested=excluded.tested',next.address,next.name,next.password,next.host,(old?.version??0)+1,b.untested===true?null:now());
    note(me.name,'set the email sender to '+next.address);return {saved:true};
   });
  },
  async 'sender/test'(me){
   need(me.role==='owner',403,'Only an owner can change the email sender.');const s=sender();need(s,404,'Set up the email sender first.');
   await testSender(s);db.all('UPDATE sender SET tested=? WHERE id=1 AND version=?',now(),s.version);return {sent:true};
  },
  async 'sender/remove'(me){
   need(me.role==='owner',403,'Only an owner can change the email sender.');need(db.all('DELETE FROM sender WHERE id=1 RETURNING id').length,404,'There is no email sender to remove.');note(me.name,'removed the email sender');return {saved:true};
  },
  /* Each admin looks after their own Monday connection. An owner can also set one up for another admin. */
  async 'monday/connect'(me,b){
   const p=mondayAdmin(me,b.person),token=short(b.token,2000).replace(/\s/g,'');need(/^[\x21-\x7e]{20,2000}$/.test(token),400,'Paste the whole API token from Monday.');
   try{
    return await monday({},async()=>{
     const account=await readAccount(web,token),{boards}=await readBoards(web,token);need(boards.length,400,'That token works, but none of its boards has both an E2 Order# column and a Documents column. Check that this Monday account can open the customer boards.');
     return db.tx(()=>{
      need(person(p.id)?.active&&SITE.includes(person(p.id).role),409,'That person is not an admin any more.');const old=one('SELECT boards FROM monday WHERE person=?',p.id);
      db.all('INSERT INTO monday VALUES(?,?,?,?,1,?,NULL) ON CONFLICT(person) DO UPDATE SET token=excluded.token,account=excluded.account,boards=excluded.boards,version=version+1,checked=excluded.checked,problem=NULL',p.id,token,JSON.stringify(account),JSON.stringify(mergeBoards(boards,old?JSON.parse(old.boards):[])),now());
      note(me.name,'connected Monday for '+p.name);return {saved:true};
     });
    });
   }catch(e){if(e.code==='monday-refused')throw fail(400,'Monday did not accept that token. Copy it again and paste the whole thing.');throw e}
  },
  async 'monday/boards'(me,b){
   const p=mondayAdmin(me,b.person);for(const list of [b.on,b.off])need(Array.isArray(list)&&list.length<=2000,400,'Choose the boards.');const on=new Set(b.on.map(String)),off=new Set(b.off.map(String));
   return db.tx(()=>{
    const m=connections().find(m=>m.person===p.id);need(m,404,'Monday is not connected.');need(Number(b.version)===m.version,409,'Someone else changed this while you had it open. Refresh the page and try again.');
    db.all('UPDATE monday SET boards=?,version=version+1 WHERE person=?',JSON.stringify(m.boards.map(x=>({...x,on:on.has(x.id)||x.on&&!off.has(x.id)}))),p.id);note(me.name,'chose the Monday boards for '+p.name);return {saved:true};
   });
  },
  async 'monday/refresh'(me,b){const p=mondayAdmin(me,b.person),m=connections().find(m=>m.person===p.id);need(m,404,'Monday is not connected.');await monday(m,()=>refreshBoards(m));return {saved:true}},
  async 'monday/find'(me,b){const p=mondayAdmin(me,b.person),job=mondayJob(b.job),m=connections().find(m=>m.person===p.id);need(usable(m),404,'Connect Monday and choose at least one board first.');return monday(m,async()=>({items:(await lookUp(m,job)).slice(0,20).map(itemView)}))},
  async 'monday/remove'(me,b){const p=mondayAdmin(me,b.person);need(db.all('DELETE FROM monday WHERE person=? RETURNING person',p.id).length,404,'Monday is not connected.');note(me.name,'disconnected Monday for '+p.name);return {saved:true}},
  async 'monday/through'(me,b){
   const p=b.id===me.id?person(me.id):target(me,b.id),admin=String(b.admin??'');
   if(!admin)db.all('DELETE FROM files_through WHERE person=?',p.id);
   else{const to=connections().find(m=>m.person===admin);need(to,404,'That admin has not connected Monday.');db.all('INSERT INTO files_through VALUES(?,?) ON CONFLICT(person) DO UPDATE SET admin=excluded.admin',p.id,admin);note(me.name,'set '+p.name+' to file through '+to.owner+'’s Monday')}
   return {saved:true};
  },
  async 'passkeys/remove'(me,b){
   return db.tx(()=>{need(db.all('SELECT id FROM passkeys WHERE person=?',me.id).length>1,409,'Add another sign-in before removing this one.');
    need(db.all('DELETE FROM passkeys WHERE id=? AND person=? RETURNING id',String(b.id??''),me.id).length,404,'That sign-in is already gone.');note(me.name,'removed one of their sign-ins');return {saved:true}});
  },
  async 'recovery/new'(me){const codes=await newRecovery(me.id);note(me.name,'made new recovery codes');return {codes}}
 };

 function mondayAdmin(me,id){const p=person(id??me.id);need(p&&(p.id===me.id||me.role==='owner'),403,'Only an owner can change another admin’s Monday.');need(p.active&&SITE.includes(p.role),409,'Only admins and owners can connect Monday.');return p}

 const HEADERS={'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'};
 const COOKIE='__Host-shop';
 return async function handle(request){
  const url=new URL(request.url),name=url.pathname.replace(/^\/v1\//,'');
  const reply=(status,body,extra={})=>new Response(JSON.stringify(body),{status,headers:{...HEADERS,...extra}});
  try{
   need(request.method==='POST',405,'Not available.');need((name===REPORT?/^application\/pdf\b/:/^application\/json\b/).test(request.headers.get('content-type')??''),415,'Not available.');
   const app=name.startsWith('app/');if(!app)need(request.headers.get('origin')===url.origin,403,'Open the admin site directly and try again.');
   const bearer=/^Bearer ([\w-]{20,80})$/.exec(request.headers.get('authorization')??'')?.[1];if(name===REPORT)return reply(200,await takeReport(request,url,bearer));
   const text=await request.text();need(text.length<=(['machines/import','history/import'].includes(name)?6_000_000:name==='app/backup/put'?1_400_000:['app/backup/save','app/work/send'].includes(name)?400_000:200_000),413,'That is too much to save at once.');
   let body;try{body=JSON.parse(text||'{}')}catch{throw fail(400,'That could not be read.')}need(body&&typeof body==='object'&&!Array.isArray(body),400,'That could not be read.');
   const token=new RegExp('(?:^|; )'+COOKIE+'=([\\w-]{20,80})').exec(request.headers.get('cookie')??'')?.[1];
   let result;
   if(Object.hasOwn(api,name))result=await api[name](body,{token,bearer,origin:url.origin,rpId:url.hostname});
   else{need(Object.hasOwn(site,name),404,'Not available.');const me=await who(token);need(me,401,'You’ve been signed out. Sign in again.');result=await site[name](me,body)}
   const extra={};if(result.session){extra['set-cookie']=`${COOKIE}=${result.session}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=43200`;delete result.session}
   if(result.signedOut)extra['set-cookie']=`${COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0`;
   return reply(200,result,extra);
  }catch(e){if(!e.status)console.error('shop',name,e?.name??'error');return reply(e.status??500,{error:e.status?e.message:'Something went wrong. Try again.',...(e.status&&e.code&&{code:e.code})})}
 };
}
