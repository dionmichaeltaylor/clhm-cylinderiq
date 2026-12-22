// Finding jobs on Monday and filing reports there, against a pretend Monday. No network.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash,randomBytes} from 'node:crypto';
import {createShop} from './shop.mjs';
import {fits,hasUnit,isOffice,readName} from './monday.mjs';
import {pretendMonday,shopBoards} from './pretend-monday.mjs';
for(const [text,job,want] of [['58123','58123-01',1],['58123-01','58123-01',2],['58123-1','58123-01',2],['58123-02','58123-01',0],['158123','58123-01',0],['581231','58123-01',0],['E2 58123, 58124','58124-01',1],['58123-02','58123',1],['',  '58123',0]])assert.equal(fits(text,job),want,text+' '+job);
for(const [name,unit,want] of [['NPC - 3m9917 395 bucket','3M9917',true],['NPC - 3M-9917 bucket','3m9917',true],['EX 07 stick','EX-07',true],['EX-071 stick','EX-07',false],['13M9917 lift','3M9917',false],['x','',false]])assert.equal(hasUnit(name,unit),want,name);
assert.deepEqual(readName('NPC - 3M9917 THUMB CYLINDER (copy) (copy)','NPC'),{customer:'NPC',unit:'3M9917',cyl:'Thumb',isCylinder:true});assert.equal(readName('NPC - 3M9917 PINS (copy)','NPC').isCylinder,undefined);
for(const [name,number,want] of [['Quotation #70001.pdf','',true],['quote_final.pdf','',true],['Customer Estimate.pdf','',true],['70002-1.pdf','70002',true],['170002.pdf','70002',false],['58123 - Inspection 01549 - thumb.pdf','58123',false],['Price list.xlsx','',true],['photo.jpg','70002',false],['Enterprise.pdf','',false],['Quotation - cylinder assembly.pdf','',true],['PO 5.pdf','',true],['PO#4500.pdf','',true],['NPC_P.O._4500.pdf','',true],['Purchase Order.pdf','',true],['Invoice 88.pdf','',true],['INV-88.pdf','',true],['facture.pdf','',true],['4500123.pdf','PO 4500123',true],['Port seals.pdf','',false],['Inventory.pdf','',false],['Depot photo.jpg','',false],['Job 58123-01 - Complete job package - 2026-12-22 093000.pdf','2026',false],['SAMPLE Job 91395-01 - Disassembly inspection.pdf','91395',false]])assert.equal(isOffice(name,number),want,name);
const unit=(c,w)=>w==='EX-07';
assert.deepEqual(readName('NPC - 3m9917 395 bucket cylinder (copy)','NPC'),{customer:'NPC',unit:'3M9917',model:'395',cyl:'Bucket',isCylinder:true});
assert.deepEqual(readName('NPC - 7M9912 16M steering Cylinder (copy)','NPC'),{customer:'NPC',unit:'7M9912',model:'16M',cyl:'Steering',isCylinder:true});
assert.deepEqual(readName('NPC – HX400 hoist cylinder (copy)','NPC'),{customer:'NPC',model:'HX400',cyl:'Hoist',isCylinder:true});
assert.deepEqual(readName('EX-07 PC800 stick cylinder','South Yard',unit),{customer:'South Yard',unit:'EX-07',model:'PC800',cyl:'Stick',isCylinder:true});
assert.deepEqual(readName('X - Cat 336 boom cyl LH','X'),{customer:'X',model:'CAT 336',cyl:'Boom LH',isCylinder:true});assert.deepEqual(readName('','B'),{customer:'B'});

const origin='https://shop.example.test',sqlite=new DatabaseSync(':memory:');let clock=Date.UTC(2026,11,22);
const db={all:(q,...v)=>sqlite.prepare(q).all(...v),tx(fn){sqlite.exec('BEGIN');try{const r=fn();sqlite.exec('COMMIT');return r}catch(e){sqlite.exec('ROLLBACK');throw e}}};
const one=pretendMonday({boards:shopBoards()}),two=pretendMonday({token:'pretend-monday-token-0002',name:'Pat',boards:[{...shopBoards()[1],id:'201',name:'Metal Works jobs',items:[{id:'21',name:'Shaft',e2:'58123',files:[]}]}]});
const web=(u,i)=>(i.headers.authorization===two.token?two:one).web(u,i),handle=createShop({db,setupCode:'a long setup code',now:()=>clock,web}),h=x=>createHash('sha256').update(x).digest('base64url');
const add=(id,name,role)=>{db.all('INSERT INTO people(id,name,role,active,created) VALUES(?,?,?,1,0)',id,name,role);db.all("INSERT INTO devices VALUES(?,?,?,'iPad','72','on',0,0)",'d-'+id,id,h('device-token-of-'+id+'-0000'));if(role!=='technician')db.all('INSERT INTO sessions VALUES(?,?,?)',h('session-token-of-'+id+'-000'),id,clock*2)};
for(const x of [['dion','Dion','owner'],['pat','Pat','admin'],['sam','Sam','technician'],['lee','Lee','technician']])add(...x);
const call=async(who,name,body={},ok=true)=>{const r=await handle(new Request(origin+'/v1/'+name,{method:'POST',headers:{'content-type':'application/json',origin,cookie:'__Host-shop=session-token-of-'+who+'-000'},body:JSON.stringify(body)})),out=await r.json();assert.equal(r.ok,ok,name+' '+JSON.stringify(out));return ok?out:{status:r.status,...out}};
const pad=async(who,name,body={},ok=true)=>{const r=await handle(new Request(origin+'/v1/app/'+name,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer device-token-of-'+who+'-0000'},body:JSON.stringify(body)})),out=await r.json();assert.equal(r.ok,ok,name+' '+JSON.stringify(out));return ok?out:{status:r.status,...out}};
const id=()=>randomBytes(32).toString('hex'),pdf=t=>Buffer.from('%PDF-1.7 '+t);
const file=async(who,{id:i=id(),job='58123-01',name='Job 58123-01 - Disassembly inspection.pdf',item=''}={},ok=true,body=pdf(name),type='application/pdf')=>{const r=await handle(new Request(origin+'/v1/app/monday/file?'+new URLSearchParams({id:i,job,name,item}),{method:'POST',headers:{'content-type':type,authorization:'Bearer device-token-of-'+who+'-0000'},body})),out=await r.json();assert.equal(r.ok,ok,JSON.stringify(out));return ok?out:{status:r.status,...out}};

/* Connecting. A token is tried first, is never sent back, and only its own admin or an owner changes it. */
assert.equal((await pad('sam','check')).monday,false);assert.equal((await pad('sam','monday/find',{job:'58123'},false)).status,409);
assert.match((await call('dion','monday/connect',{token:'not-the-right-token-at-all'},false)).error,/did not accept that token/);assert.equal((await call('dion','monday/connect',{token:'short'},false)).status,400);
one.trouble='offline';assert.equal((await call('dion','monday/connect',{token:one.token},false)).status,502);one.trouble=null;
await call('dion','monday/connect',{token:' '+one.token+'\n'});
let all=await call('dion','all'),m=all.monday[0];assert.deepEqual([m.account,m.on,m.boards.map(b=>[b.name,b.on])],[{name:'Dion',account:'Test shop'},2,[['North Pit',true],['Shop Production',false],['South Yard',true]]]);
for(const [who,name] of [['dion','all'],['pat','all']])assert(!JSON.stringify(await call(who,name)).includes(one.token),'the token stays on the server');
assert.equal((await call('pat','all')).monday[0].boards,undefined);
for(const [name,body] of [['monday/connect',{person:'dion',token:two.token}],['monday/boards',{person:'dion',on:[],off:[],version:1}],['monday/find',{person:'dion',job:'58123'}],['monday/remove',{person:'dion'}],['monday/refresh',{person:'dion'}]])assert.equal((await call('pat',name,body,false)).status,403,name);
assert.equal((await call('dion','monday/connect',{person:'sam',token:one.token},false)).status,409,'a technician has no connection');
assert.equal((await call('dion','monday/find',{job:'58123'})).items.length,1);

/* Looking up. */
const check=await pad('sam','check');assert.equal(check.monday,true);assert(!JSON.stringify(check).includes(one.token));
assert.deepEqual((await pad('sam','monday/find',{job:'58123-01'})).items,[{id:'1',name:'North Pit - 3m9917 395 bucket cylinder',place:'North Pit',e2:'58123',received:'2026-12-10',customer:'North Pit',unit:'3M9917',model:'395',cyl:'Bucket',isCylinder:true}]);
assert.equal((await pad('sam','monday/find',{job:'58200-01'})).items[0].id,'3');assert.equal((await pad('sam','monday/find',{job:'58200'})).items.length,2);assert.equal((await pad('sam','monday/find',{job:'60001-01'})).items.length,2);
for(const job of ['','abc','58123"]}','123'])assert.equal((await pad('sam','monday/find',{job},false)).status,400);

/* Filing. */
const north=one.boards[0].items[0],south=one.boards[1].items;let r=await file('sam');assert.equal(r.state,'filed');assert.equal(north.files.length,2);assert.equal(Buffer.from(north.files[1].bytes).toString(),'%PDF-1.7 Job 58123-01 - Disassembly inspection.pdf');
const again=id();await file('sam',{id:again,name:'Package.pdf'});await file('sam',{id:again,name:'Package.pdf'});await file('lee',{id:id(),name:'Package.pdf'});assert.equal(north.files.length,3,'the same report is never there twice');
one.lose=true;const lost=id();assert.equal((await file('sam',{id:lost,name:'Lost.pdf'},false)).status,502);assert.equal((await file('sam',{id:lost,name:'Lost.pdf'})).state,'filed');assert.equal(north.files.filter(f=>f.name==='Lost.pdf').length,1,'an upload whose answer was lost is not repeated');
const both=id(),pair=await Promise.all([file('sam',{id:both,name:'Both.pdf'}),file('sam',{id:both,name:'Both.pdf'})]);assert.deepEqual(pair.map(x=>x.state),['filed','filed']);assert.equal(north.files.filter(f=>f.name==='Both.pdf').length,1);
assert.equal((await file('sam',{job:'88888-01'})).state,'none');
r=await file('sam',{job:'60001-01',name:'A.pdf'});assert.equal(r.state,'several');assert.deepEqual(r.items.map(x=>x.cyl),['Stick','Boom']);assert.equal(south[0].files.length+south[1].files.length,0,'never guesses');
assert.equal((await file('sam',{job:'60001-01',name:'A.pdf',item:'1'})).state,'several','a pick from another job is not used');
assert.equal((await file('sam',{job:'60001-01',name:'A.pdf',item:'6'})).state,'filed');assert.equal((await file('sam',{job:'60001-01',name:'B.pdf'})).state,'filed');assert.deepEqual(south.map(x=>x.files.length),[0,2],'the choice is remembered');
for(const [x,body,type] of [[{job:'00000-01'}],[{id:'x'}],[{name:'a/b.pdf'}],[{name:'a.exe'}],[{},Buffer.from('<html>')],[{item:'1]'}]])assert.equal((await file('sam',x,false,body,type)).status,400,JSON.stringify(x));assert.equal((await file('sam',{},false,pdf('x'),'text/html')).status,415);assert.equal((await file('nobody',{},false)).status,401);
// A practice report goes to Monday only when someone made an item for it there.
assert.equal((await file('sam',{job:'91001-01',name:'SAMPLE Job 91001-01.pdf'})).state,'none');one.boards[0].items.push({id:'8',name:'North Pit - practice',e2:'91001',files:[]});assert.equal((await file('sam',{job:'91001-01',name:'SAMPLE Job 91001-01.pdf'})).state,'filed');assert.equal(one.boards[0].items.at(-1).files.length,1);
assert(one.calls.every(q=>!q.startsWith('mutation')||q.includes('add_file_to_column')),'files are the only thing ever written');

/* Old reports. */
const old=(await pad('sam','monday/files',{job:'58123'})).items;assert.equal(old[0].files[0].name,'Old GoCanvas report.pdf');assert.equal((await pad('sam','monday/open',{job:'58123',file:'501'})).url,'https://files.example.test/501.pdf');assert.equal((await pad('sam','monday/open',{job:'58123',file:'77'},false)).status,404);

/* Every job for one unit, however it was typed, newest first. */
one.boards[0].items.push({id:'30',name:'North Pit - 3M-9917 395 boom cylinder',e2:'41000',received:'2024-02-03',files:[{asset_id:'530',name:'Boom 2024.pdf',created_at:'2024-02-20T00:00:00Z'}]},{id:'31',name:'North Pit - 3M99170 lift',e2:'41001',files:[]});
for(const u of ['3M9917','3m-9917'])assert.deepEqual((await pad('sam','monday/unit',{unit:u})).items.map(x=>x.id),['1','30'],u);assert.deepEqual((await pad('sam','monday/unit',{unit:'ex07'})).items.map(x=>x.cyl),['Stick','Boom']);
assert.deepEqual((await pad('sam','monday/unit',{unit:'41000'})).items.map(x=>x.id),['30'],'a job number works too');assert.equal((await pad('sam','monday/unit',{unit:'ZZ-999'})).items.length,0);
await call('dion','machines/save',{customer:'North Pit',unit:'SH-4',alt:'3M9917'});assert.deepEqual((await pad('sam','monday/unit',{unit:'sh4'})).items.map(x=>x.id),['1','30'],'found by its other number');
assert.equal((await pad('sam','monday/files',{item:'30'})).items[0].files[0].name,'Boom 2024.pdf');assert.equal((await pad('sam','monday/open',{item:'30',file:'530'})).url,'https://files.example.test/530.pdf');
assert.equal((await pad('sam','monday/open',{item:'30',file:'501'},false)).status,404);assert.equal((await pad('sam','monday/files',{item:'7'},false)).status,404,'not from a board that is left out');for(const x of ['','1]','a'])assert.equal((await pad('sam','monday/files',{item:x},false)).status,400);for(const u of ['','abc','7'])assert.equal((await pad('sam','monday/unit',{unit:u},false)).status,400);

/* Quotes are for the office. */
Object.assign(one.boards[0].items.find(x=>x.id==='30'),{quote:'70002',po:'4500123'}).files.push({asset_id:'531',name:'Quotation 2024.pdf',created_at:'2024-02-21T00:00:00Z'},{asset_id:'532',name:'70002-1.pdf',created_at:'2024-02-21T00:00:00Z'},{asset_id:'533',name:'4500123.pdf',created_at:'2024-02-21T00:00:00Z'});
const seen=async who=>{const [x]=(await pad(who,'monday/files',{item:'30'})).items;return [x.files.map(f=>f.name),x.hidden]};assert.deepEqual(await seen('sam'),[['Boom 2024.pdf'],3]);assert.deepEqual(await seen('dion'),[['Boom 2024.pdf','Quotation 2024.pdf','70002-1.pdf','4500123.pdf'],0]);
for(const f of ['531','532','533'])assert.equal((await pad('sam','monday/open',{item:'30',file:f},false)).status,404,'a technician cannot open one by its number');assert((await pad('dion','monday/open',{item:'30',file:'532'})).url);
// A connection saved by an older version learns the quote and order columns by itself.
db.all("UPDATE monday SET boards=? WHERE person='dion'",JSON.stringify(JSON.parse(db.all("SELECT boards FROM monday WHERE person='dion'")[0].boards).map(({office,...b})=>b)));assert.equal((await seen('sam'))[1],3);

/* Boards change. */
m=(await call('dion','all')).monday[0];await call('dion','monday/boards',{on:['101'],off:['102','103'],version:m.version});assert.equal((await call('dion','monday/boards',{on:[],off:[],version:m.version},false)).status,409);assert.equal((await pad('sam','monday/find',{job:'60001'})).items.length,0);
one.boards.push({id:'106',name:'West Mine',columns:one.boards[0].columns,items:[{id:'9',name:'West Mine - lift cylinder',e2:'61000',files:[]}]});assert.equal((await pad('sam','monday/find',{job:'61000'})).items.length,0);clock+=11*60000;assert.equal((await pad('sam','monday/find',{job:'61000'})).items[0].cyl,'Lift','a new customer board joins by itself');assert.equal((await pad('sam','monday/find',{job:'60001'})).items.length,0,'and one that was left out stays out');
one.boards[0].columns=one.boards[0].columns.map(c=>c.id==='e2x'?{...c,id:'e2y'}:c);assert.equal((await pad('sam','monday/find',{job:'58123'})).items.length,1,'a remade column is found again');
one.boards=one.boards.filter(b=>b.id!=='106');assert.equal((await pad('sam','monday/find',{job:'58123'})).items.length,1,'so is a board that was removed');

/* Trouble says what to do, and an unread problem never counts as "not found". */
for(const [t,status,say] of [['DAILY_LIMIT_EXCEEDED',503,/tomorrow/],['IP_RATE_LIMIT_EXCEEDED',503,/minute/],['COMPLEXITY_BUDGET_EXHAUSTED',503,/minute/],['offline',502,/reached/],['SomethingNew',502,/changed/]]){one.trouble=t;const e=await file('sam',{},false);assert.equal(e.status,status,t);assert.match(e.error,say)}one.trouble=null;
const good=one.token;one.token='x'.repeat(30);assert.equal((await pad('sam','monday/find',{job:'58123'},false)).code,'monday-refused');assert.equal((await call('dion','all')).monday[0].problem,'refused');one.token=good;await pad('sam','monday/find',{job:'58123'});assert.equal((await call('dion','all')).monday[0].problem,null);

/* Two admins. Each person's reports go through their own admin, so the two shops never mix. */
await call('dion','monday/connect',{person:'pat',token:two.token});assert.equal((await pad('sam','check')).monday,false,'with two admins connected someone has to choose');
await call('dion','monday/through',{id:'sam',admin:'dion'});await call('pat','monday/through',{id:'lee',admin:'pat'});assert.equal((await call('pat','monday/through',{id:'dion',admin:'pat'},false)).status,403);assert.equal((await call('dion','monday/through',{id:'sam',admin:'sam'},false)).status,404);
assert.equal((await pad('sam','monday/find',{job:'58123'})).items[0].id,'1');assert.equal((await pad('lee','monday/find',{job:'58123'})).items[0].id,'21');assert.equal((await pad('pat','monday/find',{job:'58123'})).items[0].id,'21');
const kim=(await call('pat','people/add',{name:'Kim',role:'technician'})).id;assert.equal((await call('dion','all')).people.find(p=>p.id===kim).files,'pat','new people file through whoever added them');
await call('dion','people/update',{id:'pat',active:false});assert.equal(db.all("SELECT * FROM monday WHERE person='pat'").length,0,'turning an admin off forgets their token');assert.equal((await pad('lee','check')).monday,false,'and nobody is moved to another shop on their own');
await call('dion','monday/remove');assert.equal((await pad('sam','check')).monday,false);
console.log('PASS: Monday jobs are found, reports are filed once, and each admin’s people stay on that admin’s connection.');
