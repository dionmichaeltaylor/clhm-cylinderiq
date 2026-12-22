// Passing jobs, bore inspections and QC checks between iPads. No network.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {createShop} from './shop.mjs';
const sqlite=new DatabaseSync(':memory:');let clock=Date.UTC(2026,11,22);
const db={all:(q,...v)=>sqlite.prepare(q).all(...v),tx(fn){sqlite.exec('BEGIN');try{const r=fn();sqlite.exec('COMMIT');return r}catch(e){sqlite.exec('ROLLBACK');throw e}}};
const O='https://shop.example.test',mails=[],handle=createShop({db,setupCode:'a long setup code',now:()=>clock,mail:async(s,m)=>{mails.push(m);if(m.to==='broken@example.test')throw Error('rejected')}}),fp=x=>createHash('sha256').update(x).digest('base64url');
const post=async(name,body,headers)=>{const r=await handle(new Request(O+'/v1/'+name,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)}));return {status:r.status,...await r.json()}};
// People, their iPads and an owner who is signed in.
const people={dion:'owner',coord:'technician',sam:'technician',lee:'technician',mac:'technician'};
for(const [n,role] of Object.entries(people)){db.all('INSERT INTO people VALUES(?,?,?,1,?)',n,n[0].toUpperCase()+n.slice(1),role,clock);db.all("INSERT INTO devices VALUES(?,?,?,'iPad','76','on',?,?)",'d-'+n,n,fp(n+'-token-token-token-token'),clock,clock)}
db.all('INSERT INTO sessions VALUES(?,?,?)',fp('dion-session-dion-session'),'dion',clock+9e9);
const site=(name,body={})=>post(name,body,{origin:O,cookie:'__Host-shop=dion-session-dion-session'}),pad=(who,name,body={})=>post('app/'+name,body,{authorization:'Bearer '+who+'-token-token-token-token'});
const ok=async p=>{const r=await p;assert.equal(r.status,200,JSON.stringify(r));return r},bad=async(p,status)=>{const r=await p;assert.equal(r.status,status,JSON.stringify(r));return r};
const put=async(who,text)=>(await ok(pad(who,'backup/put',{data:Buffer.from(text).toString('base64')}))).hash,todo=async who=>(await ok(pad(who,'work/list'))).todo.map(x=>x.id);

// Before anything is set, everyone does what they did before and nothing waits for a check.
let me=await ok(pad('sam','check'));assert.deepEqual(me.person.duties,['receiving','disassembly']);assert.equal(me.qc,false);
for(const [id,duties] of Object.entries({coord:['receiving'],sam:['disassembly'],lee:['disassembly','qc'],mac:['bore']}))await ok(site('people/update',{id,duties}));
await bad(site('people/update',{id:'sam',duties:['boss']}),400);await bad(site('people/update',{id:'sam',duties:'qc'}),400);
assert.equal((await ok(pad('sam','check'))).qc,true);assert.equal((await ok(pad('lee','check'))).qc,false,'the only person who does checks is not held up by themselves');
assert.deepEqual((await ok(site('all'))).people.find(p=>p.id==='mac').duties,['bore']);
const list=await ok(pad('coord','work/list'));assert.deepEqual(list.people.map(p=>[p.id,p.connected]).sort(),[['dion',true],['lee',true],['mac',true],['sam',true]]);

// A coordinator sends a job to any tech. One of them gets it.
const h=await put('coord','{"job":1}'),job={id:'work-job-0001',kind:'job',job:'58123-01',about:{customer:'North Pit',unit:'EX-07',cyl:'Bucket',secret:'x'},ask:{note:'Leaking'},state:[h],files:[]};
assert.deepEqual((await ok(pad('coord','work/send',{...job,files:[fp('never sent')]}))).missing,[fp('never sent')]);assert.deepEqual(await todo('sam'),[],'nothing is sent until every photo is there');
await bad(pad('coord','work/send',{...job,to:'mac'}),409);await ok(pad('coord','work/send',job));await ok(pad('coord','work/send',job));
for(const [who,n] of [['sam',1],['lee',1],['mac',0],['coord',0],['dion',1]])assert.equal((await todo(who)).length,n,who);
const seen=(await ok(pad('sam','work/list'))).todo[0];assert.equal(seen.from,'Coord');assert.equal(seen.ask.note,'Leaking');assert.equal(seen.about.secret,undefined);
await bad(pad('mac','work/open',{id:job.id}),403);assert.deepEqual((await ok(pad('sam','work/open',{id:job.id}))).state,[h]);await ok(pad('sam','work/open',{id:job.id}));
assert.match((await bad(pad('lee','work/open',{id:job.id}),409)).error,/Sam already picked this up/);await bad(pad('coord','work/cancel',{id:job.id}),409);
assert.deepEqual(await todo('lee'),[]);assert.deepEqual(await todo('sam'),[job.id],'still listed until it has arrived');
await ok(pad('sam','work/leave',{id:job.id}));assert.equal((await todo('lee')).length,1);await ok(pad('sam','work/open',{id:job.id}));await ok(pad('sam','work/done',{id:job.id}));await ok(pad('sam','work/done',{id:job.id}));assert.deepEqual(await todo('sam'),[]);
assert.equal((await ok(pad('coord','work/list',{watch:[job.id,'nothing-here']}))).watch.map(x=>x.state+(x.by??'')).join(),'closedSam,gone');

// A bore inspection goes out and its readings and photo come back.
const bore={id:'work-bore-001',kind:'bore',job:'58123-01',ask:{bores:['tube'],units:{tube:'mm'}},to:'mac'};await ok(pad('sam','work/send',bore));assert.deepEqual(await todo('dion'),[]);
await ok(pad('mac','work/open',{id:bore.id}));const pic=await put('mac','a photo');await bad(pad('sam','work/done',{id:bore.id,result:{}}),409);
await ok(pad('mac','work/done',{id:bore.id,result:{values:{tubeX:'140.03'}},files:[pic]}));
const back=(await ok(pad('sam','work/list',{watch:[bore.id]}))).watch[0];assert.equal(back.state,'done');assert.deepEqual([back.result.by,back.result.values],['Mac',{tubeX:'140.03'}]);
await ok(pad('sam','work/close',{id:bore.id}));await bad(pad('sam','work/cancel',{id:bore.id}),409);

// Nobody checks their own work, and a check that was taken back does not count.
const qc={id:'work-qc-00001',kind:'qc',job:'58123-01',state:[h]};await ok(pad('sam','work/send',qc));assert.deepEqual(await todo('sam'),[]);assert.deepEqual(await todo('lee'),[qc.id]);
await ok(pad('lee','work/open',{id:qc.id}));await ok(pad('sam','work/cancel',{id:qc.id}));assert.match((await bad(pad('lee','work/done',{id:qc.id,result:{ok:true}}),409)).error,/taken back/);
await bad(pad('lee','work/send',{...qc,id:'work-qc-00002'}),409);await bad(pad('lee','work/send',{...qc,id:'work-qc-00003',to:'lee'}),409);

// A coordinator's new job goes to the receivers. With testing on, an admin or owner can check their own, and take their own bore.
await ok(site('people/update',{id:'mac',duties:['bore','receiving']}));const fresh={...job,id:'work-recv-0001',kind:'receive',job:'58130-01'};await ok(pad('coord','work/send',fresh));
assert.deepEqual([await todo('mac'),await todo('sam')],[[fresh.id],[]]);await ok(pad('mac','work/open',{id:fresh.id}));await ok(pad('mac','work/done',{id:fresh.id}));assert.equal((await ok(pad('coord','work/list',{watch:[fresh.id]}))).watch[0].state,'closed');await ok(site('people/update',{id:'mac',duties:['bore']}));
await ok(site('people/update',{id:'dion',duties:['open','receiving','disassembly','bore','qc','paint','shipping']}));
await ok(site('people/update',{id:'lee',duties:['bore']}));await bad(pad('dion','work/send',{...qc,id:'work-self-qc0'}),409);assert.equal((await ok(pad('dion','work/list',{own:true}))).qc,false);await bad(site('settings',{key:'testing',value:'yes',version:0}),400);await ok(site('settings',{key:'testing',value:true,version:0}));
for(const x of [{...qc,id:'work-self-qc1'},{...bore,to:'',id:'work-self-bo1'}]){await ok(pad('dion','work/send',x));assert((await todo('dion')).includes(x.id));await ok(pad('dion','work/open',{id:x.id}));await ok(pad('dion','work/done',{id:x.id,result:{ok:true}}));await ok(pad('dion','work/close',{id:x.id}))}
const solo=await ok(pad('dion','work/list',{own:true}));assert.deepEqual([solo.qc,solo.elsewhere],[true,false]);assert.equal((await ok(pad('dion','work/list'))).qc,false,'an older app is not left waiting for a check it cannot send');
await ok(site('people/update',{id:'sam',duties:['disassembly','qc']}));await bad(pad('sam','work/send',{...qc,id:'work-self-qc2',to:'sam'}),409);assert.equal((await ok(pad('sam','work/list',{own:true}))).qc,true,'dion can check it');db.all("UPDATE people SET role='admin' WHERE id='sam'");await ok(pad('sam','work/send',{...qc,id:'work-self-qc3'}));assert((await todo('sam')).includes('work-self-qc3'));await ok(pad('sam','work/cancel',{id:'work-self-qc3'}));db.all("UPDATE people SET role='technician' WHERE id='sam'");
await ok(site('people/update',{id:'sam',duties:['disassembly']}));await ok(site('people/update',{id:'lee',duties:['disassembly','qc']}));await ok(site('settings',{key:'testing',value:false,version:1}));

// Turning someone off frees what they were holding.
const b2={...bore,id:'work-bore-002'};await ok(pad('sam','work/send',b2));await ok(pad('mac','work/open',{id:b2.id}));await ok(site('people/update',{id:'mac',active:false}));await bad(pad('mac','work/list'),401);
await ok(site('people/update',{id:'dion',duties:['receiving','disassembly','bore','qc']}));assert.deepEqual(await todo('dion'),[b2.id]);
for(const x of [{...bore,id:'x'},{...bore,id:'work-bore-009',kind:'other'},{...bore,id:'work-bore-009',job:'1'},{...qc,id:'work-qc-00009',state:[]},{...bore,id:'work-bore-009',ask:{big:'x'.repeat(5000)}}])assert((await pad('sam','work/send',x)).status>=400);

// The right people hear about it at once, a repeat tells nobody twice, and a failed email stops nothing.
assert.equal(mails.length,0,'nobody has given an address yet');
await bad(site('people/update',{id:'lee',email:'not an address'}),400);await ok(site('people/update',{id:'mac',active:true,email:'mac@example.test'}));await ok(site('people/update',{id:'lee',email:'broken@example.test'}));await ok(site('people/update',{id:'sam',email:'sam@example.test'}));
db.all("INSERT INTO devices VALUES('d-mac2','mac',?,'iPad','76','on',?,?)",fp('mac-token-token-token-token2'),clock,clock);
await ok(pad('sam','work/send',{...bore,to:'',id:'work-bore-010'}));assert.equal(mails.length,0,'no sending address set');db.all("INSERT INTO sender VALUES(1,'app@example.test','Reports','x','smtp.gmail.com',1,1)");
const b3={...bore,to:'',id:'work-bore-011',ask:{bores:['tube'],note:'Deep scoring'}};await ok(pad('sam','work/send',b3));await ok(pad('sam','work/send',b3));
assert.deepEqual(mails.map(m=>[m.to,m.subject]),[['mac@example.test','Bore inspection needed, job 58123-01']]);assert.match(mails[0].text,/Sam needs the tube bore measured\.\nNote: Deep scoring/);
await ok(pad('dion','work/open',{id:b3.id}));await ok(pad('dion','work/done',{id:b3.id,result:{}}));await ok(pad('dion','work/done',{id:b3.id,result:{}}));assert.deepEqual(mails.slice(1).map(m=>[m.to,m.subject]),[['sam@example.test','Bore inspection done, job 58123-01']]);
await ok(pad('sam','work/send',{...qc,job:'91001-01',id:'work-qc-00010'}));assert.deepEqual(mails.slice(2).map(m=>[m.to,m.subject]),[['broken@example.test','QC check needed, practice job 91001-01']]);
await ok(pad('lee','work/open',{id:'work-qc-00010'}));await ok(pad('lee','work/done',{id:'work-qc-00010',result:{ok:false,note:'Runout is missing'}}));assert.match(mails.at(-1).text,/Lee sent it back: Runout is missing/);
await ok(site('people/update',{id:'sam',email:''}));assert.equal((await ok(site('all'))).people.find(p=>p.id==='sam').email,'');
for(const x of ['work-bore-010','work-qc-00010'])await pad('sam','work/cancel',{id:x});await ok(pad('sam','work/close',{id:'work-qc-00010'}));await ok(pad('sam','work/close',{id:b3.id}));

// Paint goes to shipping on its own, once, and the iPad that has the job hears about both.
const paint={id:'work-paint-01',kind:'paint',job:'58123-01',about:{cyl:'Bucket',brand:'Cat'},ask:{colour:'Black'}};await bad(pad('sam','work/send',paint),409);
await ok(site('people/update',{id:'coord',duties:['receiving','paint','shipping'],email:'coord@example.test'}));await ok(pad('sam','work/send',paint));assert.equal(mails.at(-1).subject,'Ready for paint, job 58123-01');
await ok(pad('coord','work/open',{id:paint.id}));for(let i=0;i<2;i++)await ok(pad('coord','work/done',{id:paint.id,result:{colour:'Gloss black'}}));
const painted=(await ok(pad('sam','work/list',{watch:[paint.id]}))).watch[0].result;assert.deepEqual([painted.colour,painted.by,painted.next],['Gloss black','Coord',paint.id+'-ship']);assert.equal(mails.at(-1).subject,'Ready for the shipping check, job 58123-01');
const ship=(await ok(pad('coord','work/list'))).todo;assert.deepEqual(ship.map(x=>[x.kind,x.about.brand,x.from]),[['ship','Cat','Sam']]);await ok(pad('coord','work/open',{id:painted.next}));await ok(pad('coord','work/done',{id:painted.next,result:{wrapped:'Yes'}}));
for(const id of [paint.id,painted.next])await ok(pad('sam','work/close',{id}));
assert.deepEqual((await ok(pad('sam','check'))).settings.paint.map(x=>x.colour),['Komatsu yellow','New Safety Equipment Yellow']);
for(const value of [[{brand:'Cat',colour:''}],[{brand:'Cat',colour:'a'},{brand:'cat',colour:'b'}]])assert((await site('settings',{key:'paint',value,version:0})).status>=400);
await ok(site('settings',{key:'paint',value:[{brand:'Hitachi',colour:'Hitachi orange'}],version:0}));assert.deepEqual((await ok(pad('sam','check'))).settings.paint,[{brand:'Hitachi',colour:'Hitachi orange'}]);

// Photos stay while anything needs them, and go a week after it is finished.
const pieces=()=>db.all('SELECT COUNT(*) AS n FROM pieces')[0].n;assert.equal(pieces(),2);clock+=8*86400000;await ok(pad('sam','work/list'));assert.equal(pieces(),0);
console.log('PASS: work is passed to one person at a time, answers come back, and nobody checks their own unless handoff testing is on.');
