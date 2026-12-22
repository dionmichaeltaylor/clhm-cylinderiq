// Finds a job on the shop's Monday boards and adds reports to it. `web` is fetch, passed in so tests can stand in for Monday.
// Files are only ever added. Nothing here changes or removes anything already on a board.
const API='https://api.monday.com/v2',VERSION='2026-10';
const problem=(code,wait)=>Object.assign(new Error(code),{code,...(wait&&{wait})});
const plain=x=>String(x??'').normalize('NFD').replace(/[^\p{L}\p{N}]/gu,'').toLowerCase();

/* Monday sends most problems back with status 200, so both the status and the reply are read. */
async function answer(r){
 const wait=Number(r.headers.get('retry-after'))||0;let out;try{out=await r.json()}catch{out=null}
 const found=[...(Array.isArray(out?.errors)?out.errors:[]),...(out?.error_code?[{extensions:{code:out.error_code}}]:[])],codes=found.map(e=>String(e?.extensions?.code??'')),said=found.map(e=>String(e?.message??e??'')).join(' ');
 if(r.status===401||codes.some(c=>/^(Unauthorized|NotAuthenticated|Not Authenticated)$/i.test(c))||/not authenticated/i.test(said))throw problem('refused');
 if(codes.includes('DAILY_LIMIT_EXCEEDED'))throw problem('daily');
 if(r.status===429||codes.some(c=>/LIMIT|COMPLEXITY|Concurrency|TEMPORARILY_BLOCKED/i.test(c)))throw problem('busy',wait);
 if(r.status===403||codes.some(c=>/UserUnauthorized|missingRequiredPermissions/i.test(c)))throw problem('forbidden');
 if(r.status>=500||!out)throw problem('unreachable');
 if(!r.ok||found.length||!out.data)throw problem('changed');
 return out.data;
}
const send=async(web,url,init,wait)=>{try{return await web(url,{...init,redirect:'manual',signal:AbortSignal.timeout(wait)})}catch{throw problem('unreachable')}};
const ask=async(web,token,query)=>answer(await send(web,API,{method:'POST',headers:{authorization:token,'content-type':'application/json','api-version':VERSION},body:JSON.stringify({query})},20_000));

/* Which column holds the job number and which holds the files. The title has to say so: a wrong guess would file a report on the wrong job. */
const JOB_TITLE=/^e2(order|job|wo|workorder)?(no|num|number)?$/,JOB_TYPES=['text','numbers','long_text'];
export function readBoard(b){
 const columns=Array.isArray(b?.columns)?b.columns:[],jobs=columns.filter(c=>JOB_TITLE.test(plain(c.title))&&JOB_TYPES.includes(c.type)),files=columns.filter(c=>c.type==='file');
 const job=jobs.find(c=>/^e2order/.test(plain(c.title)))??jobs[0],docs=files.find(c=>plain(c.title)==='documents')??files.find(c=>/^(files?|docs?|reports?)$/.test(plain(c.title)))??(files.length===1?files[0]:null);
 const got=columns.find(c=>c.type==='date'&&/^(date)?received(date)?$/.test(plain(c.title)));
 return b?.type&&b.type!=='board'||!job||!docs||!/^\d+$/.test(String(b.id))?null:{id:String(b.id),name:String(b.name??'').slice(0,120),space:String(b.workspace?.name??'').slice(0,80),job:job.id,number:job.type==='numbers',files:docs.id,office:columns.filter(c=>/^(e2quote|quote|(customer|client)?(po|purchaseorder)|invoice)(no|num|number)?$/.test(plain(c.title))&&JOB_TYPES.includes(c.type)).map(c=>c.id).slice(0,4),...(got&&{received:got.id})};
}
export async function readAccount(web,token){const {me}=await ask(web,token,'query{me{name account{name}}}');if(!me)throw problem('refused');return {name:String(me.name??'').slice(0,80),account:String(me.account?.name??'').slice(0,80)}}
export async function readBoards(web,token){
 const all=[];
 for(let page=1;page<=20;page++){
  const {boards}=await ask(web,token,'query{boards(limit:100,page:'+page+',state:active){id name type workspace{name} columns{id title type}}}');
  all.push(...(boards??[]));if((boards??[]).length<100)break;
 }
 return {boards:all.map(readBoard).filter(Boolean).sort((a,b)=>a.name.localeCompare(b.name)),seen:all.filter(b=>!b.type||b.type==='board').length};
}

/* An item is the job when its E2 number is the same. 58123 on the board covers 58123-01 and 58123-02 in the app. 58123-02 on the board does not cover 58123-01. */
export const jobParts=text=>{const m=/^(\d{4,6})(?:-(\d{1,2}))?$/.exec(String(text??'').trim());return m&&{base:m[1],line:m[2]?m[2].padStart(2,'0'):''}};
export function fits(text,job){
 const want=jobParts(job);let best=0;if(!want)return 0;
 for(const m of String(text??'').matchAll(/(?<!\d)(\d{4,6})(?:\s*-\s*(\d{1,2}))?(?!\d)/g)){
  if(m[1]!==want.base)continue;const line=m[2]?m[2].padStart(2,'0'):'';
  if(line&&want.line&&line!==want.line)continue;best=Math.max(best,line===want.line?2:1);
 }
 return best;
}
const q=JSON.stringify;
export async function findItems(web,token,boards,job){
 const want=jobParts(job),hits=[];if(!want)return [];
 for(let at=0;at<boards.length;at+=20){
  const group=boards.slice(at,at+20);
  const data=await ask(web,token,'query{'+group.map((b,i)=>'b'+i+':boards(ids:['+b.id+']){items_page(limit:50,query_params:{rules:[{column_id:'+q(b.job)+',compare_value:'+(b.number?'['+Number(want.base)+'],operator:any_of':q(want.base)+',operator:contains_text')+'}]}){items{id name column_values(ids:['+[b.job,b.received].filter(Boolean).map(x=>q(x)).join(',')+']){id text}}}}').join(' ')+'}');
  group.forEach((b,i)=>{
   const board=data['b'+i]?.[0];if(!board)throw problem('changed');
   for(const x of board.items_page?.items??[]){const text=k=>String(x.column_values?.find(c=>c.id===k)?.text??''),fit=fits(text(b.job),job);if(fit)hits.push({id:String(x.id),name:String(x.name??'').slice(0,200),board:b.id,e2:text(b.job).slice(0,40),received:b.received?text(b.received).slice(0,10):'',fit})}
  });
 }
 const best=Math.max(0,...hits.map(h=>h.fit));return hits.filter(h=>h.fit===best);
}
/* A unit number is somewhere in the item's name, typed any way: EX-07, ex07 or EX 07. Monday narrows it down and the exact match is made here. */
export function hasUnit(name,unit){
 const want=plain(unit),words=String(name??'').split(/[^\p{L}\p{N}]+/u).map(plain).filter(Boolean);
 return !!want&&words.some((_,i)=>[1,2,3].some(n=>words.slice(i,i+n).join('')===want));
}
export async function findUnit(web,token,boards,units){
 const texts=new Set();
 for(const u of units){const digits=(plain(u).match(/\d{3,}/g)??[]).sort((a,b)=>b.length-a.length)[0];if(digits){texts.add(digits);continue}const parts=plain(u).match(/\d+|\D+/g)??[];for(const join of ['','-',' '])texts.add(parts.join(join).toUpperCase())}
 const rules='rules:['+[...texts].slice(0,12).map(t=>'{column_id:"name",compare_value:['+q(t)+'],operator:contains_text}').join(',')+'],operator:or',hits=[];
 for(let at=0;at<boards.length;at+=20){
  const group=boards.slice(at,at+20);
  const data=await ask(web,token,'query{'+group.map((b,i)=>'b'+i+':boards(ids:['+b.id+']){items_page(limit:200,query_params:{'+rules+'}){items{id name column_values(ids:['+[b.job,b.received].filter(Boolean).map(x=>q(x)).join(',')+']){id text}}}}').join(' ')+'}');
  group.forEach((b,i)=>{
   const board=data['b'+i]?.[0];if(!board)throw problem('changed');
   for(const x of board.items_page?.items??[])if(units.some(u=>hasUnit(x.name,u))){const text=k=>String(x.column_values?.find(c=>c.id===k)?.text??'');hits.push({id:String(x.id),name:String(x.name??'').slice(0,200),board:b.id,e2:text(b.job).slice(0,40),received:b.received?text(b.received).slice(0,10):''})}
  });
 }
 return hits;
}
export async function readItem(web,token,id){const {items}=await ask(web,token,'query{items(ids:['+id+']){id name board{id}}}'),x=items?.[0];return x&&{id:String(x.id),name:String(x.name??'').slice(0,200),board:String(x.board?.id??'')}}
// Monday adds "(copy)" each time an item is duplicated.
export const tidyName=name=>String(name??'').replace(/\s*\((copy|copie)[^)]*\)/gi,' ').replace(/\s+/g,' ').trim();
/* Quotes, purchase orders and invoices. The name says so, or it carries the quote or order number the board has for that job. */
export function isOffice(name,numbers=''){
 if(/quot(e|ation)|purchase.?order|bon de commande|(?<!\p{L})(estimate|soumission|devis|pric(e|es|ing)|inv(oices?)?|factures?)(?!\p{L})|(?<![\p{L}\p{N}])p\.?o\.?s?(?!\p{L})/iu.test(name))return true;
 return !/inspection|disassembly|assembly|job package/i.test(name)&&[...String(numbers).matchAll(/\d{4,}/g)].some(([n])=>new RegExp('(?<!\\d)'+n+'(?!\\d)').test(name));
}
export async function readFiles(web,token,items){
 if(!items.length)return [];
 const columns=[...new Set(items.flatMap(x=>[x.files,...x.office]))];
 const {items:rows}=await ask(web,token,'query{items(ids:['+items.map(x=>x.id).join(',')+'],limit:100){id column_values(ids:['+columns.map(x=>q(x)).join(',')+']){id text ... on FileValue{files{... on FileAssetValue{asset_id name created_at}}}}}}');
 return items.map(x=>{const row=(rows??[]).find(r=>String(r.id)===x.id);if(!row)throw problem('changed');const numbers=(row.column_values??[]).filter(c=>x.office.includes(c.id)).map(c=>c.text??'').join(' ');return {item:x.id,files:(row.column_values?.find(c=>c.id===x.files)?.files??[]).filter(f=>f?.asset_id).map(f=>({id:String(f.asset_id),name:String(f.name??'').slice(0,200),at:String(f.created_at??'').slice(0,10),office:isOffice(String(f.name??''),numbers)}))}});
}
// Good for an hour, without a Monday sign-in.
export async function fileLink(web,token,id){const {assets}=await ask(web,token,'query{assets(ids:['+id+']){public_url}}'),url=assets?.[0]?.public_url;if(!/^https:\/\//.test(url??''))throw problem('changed');return url}
export async function addFile(web,token,{item,column,name,bytes}){
 const form=new FormData();
 form.append('query','mutation($file:File!){add_file_to_column(item_id:'+item+',column_id:'+q(column)+',file:$file){id}}');
 form.append('map','{"report":"variables.file"}');form.append('report',new File([bytes],name,{type:'application/pdf'}));
 // No answer is not the same as not added, so the caller looks at the item before trying again.
 const {add_file_to_column:added}=await answer(await send(web,API+'/file',{method:'POST',headers:{authorization:token,'api-version':VERSION},body:form},90_000));
 if(!added?.id)throw problem('changed');return String(added.id);
}

/* "NPC - 3M9917 395 bucket cylinder (copy)" says who, which unit, what model and which cylinder. */
export function readName(name,board,isUnit=()=>false){
 const parts=tidyName(name).split(/\s+[-–—]\s+/).map(x=>x.replace(/\s+/g,' ').trim()).filter(Boolean),customer=parts.length>1?parts[0]:String(board??'');
 const words=(parts.length>1?parts.slice(1).join(' '):parts[0]??'').split(' ').filter(Boolean),out={customer};
 const code=w=>/\d/.test(w??'')&&/^[\w./-]+$/.test(w);
 let unit=words.findIndex(w=>/^\d+M\d{2,}$/i.test(w)||isUnit(customer,w));if(unit<0&&code(words[0])&&code(words[1]))unit=0;if(unit>=0)out.unit=words.splice(unit,1)[0].toUpperCase();
 const model=words.findIndex(code);if(model>=0){const made=model>0&&/^(cat|caterpillar|komatsu|liebherr|hitachi|volvo|deere|terex|sandvik|epiroc|letourneau|bucyrus|case|jcb)$/i.test(words[model-1])?1:0;out.model=words.splice(model-made,1+made).join(' ').toUpperCase()}
 const cyl=words.join(' ').replace(/\bcyl(inder|inders|\.)?(?=\s|$)/gi,'').replace(/\s+/g,' ').trim();if(cyl)out.cyl=cyl[0].toUpperCase()+(cyl===cyl.toUpperCase()?cyl.slice(1).toLowerCase():cyl.slice(1));if(/\bcyl/i.test(tidyName(name)))out.isCylinder=true;
 return out;
}
