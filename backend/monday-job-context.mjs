import {isStaffDivision} from './staff-access.mjs';
const ID=/^[1-9][0-9]{0,19}$/;
const COL=/^[a-zA-Z0-9_]{1,60}$/;
const E2=/^[0-9]{5}(?:-[0-9]{2})?$/;
const JOB_FIELDS='id name state board{id} column_values(ids:$columns){id type text value}';
const FIRST=`query CylinderContext($board:[ID!]!,$e2Column:ID!,$value:CompareValue!,$columns:[String!]){
 boards(ids:$board){id items_page(limit:50,hierarchy_scope_config:"allItems",query_params:{rules:[{column_id:$e2Column,operator:contains_text,compare_value:$value}]}){cursor items{${JOB_FIELDS}}}}}`;
const NEXT=`query CylinderContextNext($cursor:String!,$columns:[String!]){next_items_page(cursor:$cursor,limit:50){cursor items{${JOB_FIELDS}}}}`;
const rejected=(status,message)=>Object.assign(new Error(message),{status});
const text=(value,max=140)=>typeof value==='string'?value.replace(/[\x00-\x1f]+/g,' ').trim().slice(0,max):'';
const fields=['e2','arrival','cylinder','unit','serial','status','customer'];
const knownInvalid=/^(?:unknown|n\/a|not provided|not specified|-|none)$/i;
function value(item, col){
 if(!col)return null;
 const x=item.column_values?.find(c=>c.id===col);
 const v=text(x?.text);
 return v&&!knownInvalid.test(v)?v:null;
}
function number(v){return typeof v==='string'&&E2.test(v)}
function normalizedDate(item,col){
 const x=item.column_values?.find(c=>c.id===col&&c.type==='date');
 let date;try{date=JSON.parse(x?.value??'null')?.date}catch{}
 if(!date)date=x?.text;
 if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))return null;
 const d=new Date(date+'T00:00:00Z');
 return Number.isFinite(+d)&&d.toISOString().slice(0,10)===date?date:null;
}
function typeFromTitle(title){
 const t=title.replace(/\s+\(copy\)\s*$/i,'');
 return t.match(/\b(blade tip|blade lift|bucket|boom lift|boom|stick|thumb|side[ -]shift|steering|outrigger|clam|mast lift|mast tilt|suspension|feed slide|feed extension|dump)\s+cylinder\b/i)?.[1]??null;
}

export function parseMondayContext(env){
 if(!env.MONDAY_READ_BOARD_MAP)return [];
 let input;try{input=JSON.parse(env.MONDAY_READ_BOARD_MAP)}catch{throw rejected(503,'Monday lookup boards are not valid.')}
 if(!Array.isArray(input)||input.length>24)throw rejected(503,'Monday lookup boards are not valid.');
 const seen=new Set();
 return input.map(x=>{
  if(!x||typeof x.id!=='string'||!ID.test(x.id)||seen.has(x.id)||typeof x.e2!=='string'||!COL.test(x.e2)||
     fields.some(k=>x[k]!==undefined&&(typeof x[k]!=='string'||!COL.test(x[k])))||
     (x.division!==undefined&&!isStaffDivision(x.division)))throw rejected(503,'Monday lookup boards are not valid.');
  seen.add(x.id);
  const o={id:x.id, customerLabel:text(x.customerLabel,90)||null};
  if(x.division)o.division=x.division;
  for(const k of fields)if(x[k])o[k]=x[k];
  return o;
 });
}

export function mondayContext(config, transport){
 const mappings=config.contextBoards??[];
 const origin=config.mondayOrigin??'';
 const allowedOrigin=/^https:\/\/[a-z0-9-]+\.monday\.com$/.test(origin);
 return async (order)=>{
  if(!number(order)||/^00000(?:-|$)/.test(order))throw rejected(400,'Enter an exact job number. Training jobs are local.');
  if(!mappings.length||!allowedOrigin)throw rejected(503,'Approved Monday lookup boards are not configured.');
  const base=order.slice(0,5), results=[];
  for(let j=0;j<mappings.length;j+=4){
   const batch=await Promise.all(mappings.slice(j,j+4).map(async board=>{
    const columns=[...new Set(fields.map(k=>board[k]).filter(Boolean))];
    const res=await transport(FIRST,{board:[board.id],e2Column:board.e2,value:[base],columns});
    const root=res?.data?.boards?.find(x=>String(x.id)===board.id);
    const first=root?.items_page;
    if(res?.errors?.length||!first||!Array.isArray(first.items))throw rejected(502,'An approved board could not be verified.');
    let items=[...first.items], cursor=first.cursor;
    for(let p=0;p<4&&cursor;p++){
     const r=await transport(NEXT,{cursor,columns}),next=r?.data?.next_items_page;
     if(r?.errors?.length||!next||!Array.isArray(next.items)||next.cursor===cursor)throw rejected(502,'The Monday results are incomplete.');
     items.push(...next.items);cursor=next.cursor;
    }
    if(cursor)throw rejected(502,'The Monday results are incomplete. Use the exact work-order line.');
    return items.flatMap(item=>{
     const e2=value(item,board.e2);
     if(!number(e2)||String(item.board?.id)!==board.id||item.state!=='active'||!ID.test(String(item.id))||
       !(e2===order||(!order.includes('-')&&e2.startsWith(order+'-'))))return [];
     const title=text(item.name,180);
     const explicit=value(item,board.cylinder), titled=typeFromTitle(title);
     return [{id:String(item.id),jobNumber:e2,title,
      arrivalDate:normalizedDate(item,board.arrival),cylinderType:explicit??titled,cylinderSource:explicit?'Monday field':titled?'Monday item title':null,
      unit:value(item,board.unit),serial:value(item,board.serial),customer:value(item,board.customer)??board.customerLabel,
      status:value(item,board.status),source:origin+'/boards/'+board.id+'/pulses/'+item.id}];
    });
   }));
   results.push(...batch.flat());
  }
  const records=[...new Map(results.map(x=>[x.id,x])).values()];
  if(records.length>24)throw rejected(409,'Several records matched. Try the exact E2 line suffix.');
  return {query:order,records};
 };
}
