// Passing work from one person to the next. What is sent is a frozen copy: a whole job, a few bores to measure, or an
// inspection to look over. One person picks it up. The iPad that sent it asks for the answer by the id it was given.
export const DUTIES={open:'Coordinator',receiving:'Receiver',disassembly:'Tech',bore:'Machinist',qc:'QC',paint:'Shop support: paint',shipping:'Shop support: shipping'};
// Someone who was never set up for anything else can do what everyone could do before.
export const USUAL=['receiving','disassembly'];
const KINDS={receive:'receiving',job:'disassembly',bore:'bore',qc:'qc',paint:'paint',ship:'shipping'},DAY=86_400_000,ID=/^[\w-]{8,64}$/,JOB=/^\d{5}-\d{2}$/;
export const WORK_SCHEMA=[
 `CREATE TABLE IF NOT EXISTS alerts(person TEXT PRIMARY KEY,email TEXT NOT NULL)`,
 `CREATE TABLE IF NOT EXISTS duties(person TEXT PRIMARY KEY,list TEXT NOT NULL)`,
 `CREATE TABLE IF NOT EXISTS work(id TEXT PRIMARY KEY,kind TEXT NOT NULL,job TEXT NOT NULL,sender TEXT NOT NULL,device TEXT NOT NULL,receiver TEXT,taker TEXT,takerDevice TEXT,state TEXT NOT NULL,about TEXT NOT NULL,ask TEXT NOT NULL,pieces TEXT NOT NULL,result TEXT,at INTEGER NOT NULL,changed INTEGER NOT NULL)`,
 `CREATE INDEX IF NOT EXISTS work_state ON work(state)`
];

export function createWork({here=()=>true,db,now,need,fail,short,person,onShift,hashList,dropPieces,testing=()=>false,write=async()=>{}}){
 for(const q of WORK_SCHEMA)db.all(q);
 const one=(q,...v)=>db.all(q,...v)[0]??null;
 const dutiesOf=p=>{const row=one('SELECT list FROM duties WHERE person=?',p.id);return row?JSON.parse(row.list):USUAL};
 const readDuties=v=>{need(Array.isArray(v)&&v.every(x=>Object.hasOwn(DUTIES,x)),400,'Choose what this person does.');return Object.keys(DUTIES).filter(k=>v.includes(k))};
 const setDuties=(id,list)=>db.all('INSERT INTO duties VALUES(?,?) ON CONFLICT(person) DO UPDATE SET list=excluded.list',id,JSON.stringify(list));
 const team=()=>db.all('SELECT id,name FROM people WHERE active=1 ORDER BY name COLLATE NOCASE').filter(p=>here(p.id)).map(p=>({id:p.id,name:p.name,duties:dutiesOf(p),connected:!!one("SELECT id FROM devices WHERE person=? AND state='on' LIMIT 1",p.id)}));
 // An inspection needs a QC check once somebody other than the technician is set up to do them.
 const needsQC=p=>team().some(x=>x.id!==p.id&&x.duties.includes('qc'));

 // While handoff testing is on, an admin or owner can do their own QC check too, so one person can run the whole job.
 const checksOwn=p=>testing()&&['admin','owner'].includes(person(p.id)?.role)&&dutiesOf(p).includes('qc'),passes=r=>r.kind==='job'||r.kind==='receive';

 /* Everyone who can take new work is told straight away, and so is whoever is waiting for an answer. Work goes through
    whether or not the email does. */
 const emailOf=id=>one('SELECT email FROM alerts WHERE person=?',id)?.email??'',setEmail=(id,email)=>email?db.all('INSERT INTO alerts VALUES(?,?) ON CONFLICT(person) DO UPDATE SET email=excluded.email',id,email):db.all('DELETE FROM alerts WHERE person=?',id);
 const BORES={rodEye:'rod-eye bore',tube:'tube bore',tubeEye:'tube-eye bore',gland:'gland rod bore'};
 function tell(ids,r,subject,lines){
  const job=(r.job.startsWith('91')||r.job.startsWith('00000')?'practice ':'')+'job '+r.job,about=JSON.parse(r.about),what=[about.cyl,about.customer,about.unit].filter(Boolean).join(', ');
  for(const to of new Set(ids.map(emailOf).filter(Boolean)))void write({to,subject:subject+', '+job,text:[...lines,'',what?'Cylinder: '+what:null,'Open Carol Lake Inspects to see it.'].filter(x=>typeof x==='string').join('\n')}).catch(()=>{});
 }
 function tellNew(r){
  const ask=JSON.parse(r.ask),from=nameOf(r.sender),ids=team().filter(x=>mayTake(x,r)&&(x.id!==r.sender||r.kind==='ship')).map(x=>x.id),bores=(Array.isArray(ask.bores)?ask.bores:[]).map(k=>BORES[k]).filter(Boolean).join(', ');
  const [subject,line]={receive:['New job to receive',from+' opened it. It’s ready for receiving.'],job:['Ready for disassembly',from+' finished receiving. It’s ready for a tech.'],bore:['Bore inspection needed',from+' needs the '+(bores||'bore')+' measured.'],qc:['QC check needed',from+' finished a disassembly. It needs a QC check before it can be submitted.'],paint:['Ready for paint','It passed its assembly QC and is ready for paint.'],ship:['Ready for the shipping check','It’s ready to be wrapped, labelled and checked.']}[r.kind];
  tell(ids,r,subject,[line,...(ask.note?['Note: '+ask.note]:[])]);
 }
 function tellBack(r,by,result){
  if(r.kind==='bore')tell([r.sender],r,'Bore inspection done',[by+' finished it. The readings are in your report.',...(Object.values(result.line??{}).includes('Yes')?['It needs line boring, so that is on the parts list.']:[])]);
  if(r.kind==='qc')tell([r.sender],r,result.ok?'QC check approved':'QC check sent back',[result.ok?by+' approved it. You can submit it now.':by+' sent it back: '+short(result.note,1000)]);
 }

 const key=id=>'work/'+id,find=id=>{const r=ID.test(String(id??''))?one('SELECT * FROM work WHERE id=?',String(id)):null;need(r,404,'That is no longer there.','gone');return r};
 const move=(id,state,more={})=>{const cols=Object.keys(more);db.all('UPDATE work SET state=?,changed=?'+cols.map(c=>','+c+'=?').join('')+' WHERE id=?',state,now(),...cols.map(c=>more[c]),id)};
 function hold(id,pieces){
  const missing=pieces.filter(h=>!one('SELECT hash FROM pieces WHERE hash=?',h));if(missing.length)return missing;
  for(const h of pieces){db.all('INSERT OR IGNORE INTO used VALUES(?,?)',h,key(id));db.all('DELETE FROM loose WHERE hash=?',h)}return null;
 }
 const letGo=id=>dropPieces(db.all('DELETE FROM used WHERE backup=? RETURNING hash',key(id)).map(r=>r.hash));
 // A finished item is kept for a week in case an iPad has not heard yet, then cleared with its photos.
 const sweep=()=>{for(const {id} of db.all("SELECT id FROM work WHERE state='closed' AND changed<? LIMIT 50",now()-7*DAY)){letGo(id);db.all('DELETE FROM work WHERE id=?',id)}};
 const nameOf=id=>person(id)?.name??'Someone';
 const view=r=>({id:r.id,kind:r.kind,job:r.job,about:JSON.parse(r.about),ask:JSON.parse(r.ask),from:nameOf(r.sender),to:r.receiver?nameOf(r.receiver):null,by:r.taker?nameOf(r.taker):null,state:r.state,at:r.at});
 const mayTake=(p,r)=>dutiesOf(p).includes(KINDS[r.kind])&&(!r.receiver||r.receiver===p.id)&&!(r.kind==='qc'&&r.sender===p.id&&!checksOwn(p));
 const small=(v,max)=>{const text=JSON.stringify(v??{});need(v===undefined||v&&typeof v==='object'&&!Array.isArray(v),400,'That could not be read.');need(text.length<=max,413,'That is too much to send at once.');return text};

 const api={
  /* What is waiting for this person, and news of what this iPad sent. */
  async 'app/work/list'(b,{bearer}){
   const {d,p}=await onShift(bearer),watch=(Array.isArray(b.watch)?b.watch:[]).slice(0,200).map(String).filter(x=>ID.test(x));sweep();
   const open=db.all("SELECT * FROM work WHERE state='open' OR (state='taken' AND takerDevice=?) ORDER BY at",d.id);
   return {todo:open.filter(r=>r.state==='taken'?r.taker===p.id:mayTake(p,r)&&!(passes(r)&&r.device===d.id)).slice(0,200).map(view),
    watch:watch.map(id=>{const r=one('SELECT * FROM work WHERE id=?',id);return r?{...view(r),result:r.result?JSON.parse(r.result):null}:{id,state:'gone'}}),
    people:team().filter(x=>x.id!==p.id),duties:dutiesOf(p),qc:needsQC(p)||b.own===true&&checksOwn(p),elsewhere:!!one("SELECT id FROM devices WHERE person=? AND state='on' AND id<>? LIMIT 1",p.id,d.id)};
  },
  async 'app/work/send'(b,{bearer}){
   const {d,p}=await onShift(bearer),id=String(b.id??''),kind=String(b.kind),job=String(b.job??'');need(ID.test(id)&&Object.hasOwn(KINDS,kind)&&JOB.test(job),400,'That could not be read.');
   const pieces=[...new Set([...hashList(b.state??[],200),...hashList(b.files??[],3000)])];need(['bore','paint','ship'].includes(kind)||b.state?.length,400,'That could not be read.');
   const about=JSON.stringify(Object.fromEntries(['customer','unit','serial','brand','cyl','stage'].map(k=>[k,short(b.about?.[k],140)]))),ask=small({...b.ask,note:short(b.ask?.note,300)},4000),to=String(b.to??'');
   const r=db.tx(()=>{
    const old=one('SELECT * FROM work WHERE id=?',id);if(old){need(old.device===d.id,403,'That could not be read.');return {sent:true}}
    const who=to?team().find(x=>x.id===to):null;
    need(!to||who?.duties.includes(KINDS[kind]),409,(who?.name??'That person')+' isn’t set up for this. Choose someone else.');need(to!==p.id||kind!=='qc'||checksOwn(p),409,'Someone else has to do the QC check.');
    need(to||team().some(x=>(x.id!==p.id||kind!=='qc'||checksOwn(p))&&x.duties.includes(KINDS[kind])),409,'Nobody else is set up for this yet. An admin adds them on the admin website.');
    const missing=hold(id,pieces);if(missing)return {missing};
    db.all("INSERT INTO work(id,kind,job,sender,device,receiver,state,about,ask,pieces,at,changed) VALUES(?,?,?,?,?,?,'open',?,?,?,?,?)",id,kind,job,p.id,d.id,to||null,about,ask,JSON.stringify(b.state??[]),now(),now());return {sent:true,fresh:true};
   });
   if(r.fresh)tellNew(find(id));return r.missing?r:{sent:true};
  },
  /* The first person to pick it up has it. The same iPad can ask again if the download was cut off. */
  async 'app/work/open'(b,{bearer}){
   const {d,p}=await onShift(bearer);
   return db.tx(()=>{
    const r=find(b.id),mine=r.state==='taken'&&r.taker===p.id&&r.takerDevice===d.id;
    need(mine||r.state==='open',409,r.state==='taken'?nameOf(r.taker)+' already picked this up.':'That was taken back.','gone');need(mine||mayTake(p,r),403,'You aren’t set up for this. Ask an admin.');
    if(!mine)move(r.id,'taken',{taker:p.id,takerDevice:d.id});return {state:JSON.parse(r.pieces),ask:JSON.parse(r.ask)};
   });
  },
  /* Put back for someone else, such as when it was opened by mistake. */
  async 'app/work/leave'(b,{bearer}){
   const {d}=await onShift(bearer);return db.tx(()=>{const r=find(b.id);need(r.state==='taken'&&r.takerDevice===d.id,409,'That is no longer with you.','gone');move(r.id,'open',{taker:null,takerDevice:null});return {saved:true}});
  },
  async 'app/work/done'(b,{bearer}){
   const {d,p}=await onShift(bearer),result=small(b.result,40_000),files=hashList(b.files??[],300);let news=null,next=null;
   const answer=db.tx(()=>{
    const r=find(b.id);if(r.result&&r.takerDevice===d.id)return {saved:true};
    need(r.state==='taken'&&r.takerDevice===d.id,409,'That was taken back, so nothing was sent.','gone');
    const missing=hold(r.id,files);if(missing)return {missing};
    // Paint goes straight on to shipping, for the same job and the same iPad to hear about.
    if(r.kind==='paint'&&team().some(x=>x.duties.includes('shipping'))){next=r.id.slice(0,59)+'-ship';db.all("INSERT OR IGNORE INTO work(id,kind,job,sender,device,receiver,state,about,ask,pieces,at,changed) VALUES(?,'ship',?,?,?,NULL,'open',?,'{\"note\":\"\"}','[]',?,?)",next,r.job,r.sender,r.device,r.about,now(),now())}
    // A job that was passed on is finished here once the next iPad has it.
    move(r.id,passes(r)?'closed':'done',{result:JSON.stringify({...JSON.parse(result),by:p.name,at:now(),...(next&&{next})})});news=r;return {saved:true};
   });
   if(news)tellBack(news,p.name,JSON.parse(result));if(next)tellNew(find(next));return answer;
  },
  async 'app/work/cancel'(b,{bearer}){
   const {d,p}=await onShift(bearer);
   return db.tx(()=>{const r=find(b.id);need(r.device===d.id||r.sender===p.id,403,'Only the person who sent it can take it back.');
    need(r.state==='open'||r.state==='taken'&&!passes(r),409,passes(r)?nameOf(r.taker)+' already has this job. Ask them to send it back.':'That is already finished.',r.state);move(r.id,'closed');letGo(r.id);return {saved:true}});
  },
  /* The iPad has the answer, so the photos sent with it can go. */
  async 'app/work/close'(b,{bearer}){
   await onShift(bearer);return db.tx(()=>{const r=find(b.id);if(r.state==='closed')return {saved:true};need(r.state==='done',409,'That is not finished yet.');move(r.id,'closed');return {saved:true}});
  }
 };
 // Work held by someone who was turned off goes back to where anyone can pick it up.
 const release=id=>{for(const r of db.all("SELECT * FROM work WHERE state IN ('open','taken') AND (taker=? OR receiver=?)",id,id))move(r.id,'open',{taker:null,takerDevice:null,receiver:null})};
 // The same when a device changes hands or is taken off the list.
 const releaseDevice=id=>{for(const r of db.all("SELECT * FROM work WHERE state='taken' AND takerDevice=?",id))move(r.id,'open',{taker:null,takerDevice:null})};
 return {releaseDevice,api,dutiesOf,readDuties,setDuties,emailOf,setEmail,needsQC,release};
}
