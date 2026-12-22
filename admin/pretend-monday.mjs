// Stands in for Monday in tests: same questions, same kinds of answers, made-up jobs.
export function pretendMonday({token='pretend-monday-token-0001',boards=[],name='Dion',account='Test shop'}={}){
 const m={boards,calls:[],trouble:null,token},json=(body,status=200,headers={})=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json',...headers}});
 let next=900;const itemsOf=()=>m.boards.flatMap(b=>b.items.map(x=>({...x,board:b,real:x}))),error=(code,status=200)=>json({errors:[{message:code,extensions:{code}}]},status);
 m.web=async(url,init)=>{
  if(m.trouble==='offline')throw new TypeError('fetch failed');
  if(init.headers.authorization!==m.token)return json({errors:['Not Authenticated']},401);
  if(init.headers['api-version']!=='2026-10')return error('API_VERSION_REQUIRED',400);
  if(m.trouble)return error(m.trouble,m.trouble.includes('RATE')?429:200);
  if(url==='https://api.monday.com/v2/file'){
   const f=init.body,q=f.get('query'),file=f.get('report');m.calls.push(q);if(f.get('map')!=='{"report":"variables.file"}'||!(file instanceof File))return error('InvalidArgumentException');
   const [,id,column]=/item_id:(\d+),column_id:"([^"]+)",file:\$file/.exec(q),x=itemsOf().find(x=>x.id===id);if(!x||column!==x.board.columns.find(c=>c.type==='file').id)return error('ResourceNotFoundException');
   const added={asset_id:String(next++),name:file.name,created_at:'2026-12-22T12:00:00Z',bytes:await file.arrayBuffer()};x.real.files.push(added);
   if(m.lose){m.lose=false;throw new TypeError('connection lost')}return json({data:{add_file_to_column:{id:added.asset_id}}});
  }
  if(url!=='https://api.monday.com/v2')throw Error('unexpected address '+url);
  const q=JSON.parse(init.body).query;m.calls.push(q);
  if(q.startsWith('query{me{'))return json({data:{me:{name,account:{name:account}}}});
  const page=/boards\(limit:100,page:(\d+)/.exec(q);if(page)return json({data:{boards:m.boards.slice((page[1]-1)*100,page[1]*100).map(({id,name,type='board',columns})=>({id,name,type,workspace:{name:'Main'},columns}))}});
  if(q.startsWith('query{b0:')){
   const data={},names=/query_params:\{rules:\[((?:\{column_id:"name",compare_value:\["[^"]+"\],operator:contains_text\},?)+)\],operator:or\}/.exec(q);
   if(names){
    const texts=[...names[1].matchAll(/compare_value:\["([^"]+)"\]/g)].map(x=>x[1].toLowerCase());
    for(const [,key,id] of q.matchAll(/(b\d+):boards\(ids:\[(\d+)\]\)/g)){const b=m.boards.find(b=>b.id===id),e=b?.columns.find(c=>/^E2 Order/.test(c.title)),got=b?.columns.find(c=>c.type==='date');data[key]=b?[{items_page:{items:b.items.filter(x=>texts.some(t=>x.name.toLowerCase().includes(t))).map(x=>({id:x.id,name:x.name,column_values:[{id:e.id,text:x.e2},{id:got.id,text:x.received??''}]}))}}]:[]}
    return json({data});
   }
   for(const [,key,id,column,value,operator] of q.matchAll(/(b\d+):boards\(ids:\[(\d+)\]\)\{items_page\(limit:50,query_params:\{rules:\[\{column_id:"([^"]+)",compare_value:(\[\d+\]|"\d+"),operator:(\w+)\}\]\}\)/g)){
    const b=m.boards.find(b=>b.id===id);if(!b){data[key]=[];continue}
    const c=b.columns.find(c=>c.id===column);if(!c)return json({data:{},errors:[{message:'Column not found',extensions:{code:'InvalidColumnIdException'}}]});
    if((c.type==='numbers')!==(operator==='any_of'))return error('InvalidArgumentException');
    const v=JSON.parse(value),want=String(Array.isArray(v)?v[0]:v),got=b.columns.find(c=>c.type==='date');
    data[key]=[{items_page:{items:b.items.filter(x=>operator==='any_of'?x.e2===want:x.e2.includes(want)).map(x=>({id:x.id,name:x.name,column_values:[{id:column,text:x.e2},...(got?[{id:got.id,text:x.received??''}]:[])]}))}}];
   }
   return json({data});
  }
  const single=/^query\{items\(ids:\[(\d+)\]\)\{id name board\{id\}\}\}$/.exec(q);if(single)return json({data:{items:itemsOf().filter(x=>x.id===single[1]).map(x=>({id:x.id,name:x.name,board:{id:x.board.id}}))}});
  const ids=/^query\{items\(ids:\[([\d,]+)\],limit:100\)/.exec(q);if(ids)return json({data:{items:itemsOf().filter(x=>ids[1].split(',').includes(x.id)).map(x=>({id:x.id,column_values:[{id:x.board.columns.find(c=>c.type==='file').id,files:[...x.files.map(({bytes,...f})=>f),{}]},{id:'quote',text:x.quote??''},{id:'po',text:x.po??''}]}))}});
  const asset=/^query\{assets\(ids:\[(\d+)\]\)/.exec(q);if(asset)return json({data:{assets:[{public_url:'https://files.example.test/'+asset[1]+'.pdf'}]}});
  return error('InvalidArgumentException');
 };
 return m;
}
const columns=(job='text')=>[{id:'name',title:'Name',type:'name'},{id:'date4',title:'Date Received',type:'date'},{id:'e2x',title:'E2 Order#',type:job},{id:'quote',title:'E2 Quote#',type:'text'},{id:'po',title:'Customer PO#',type:'text'},{id:'docs',title:'Documents',type:'file'}];
export const shopBoards=()=>[
 {id:'101',name:'North Pit',columns:columns(),items:[
  {id:'1',name:'North Pit - 3m9917 395 bucket cylinder (copy)',e2:'58123',received:'2026-12-10',files:[{asset_id:'501',name:'Old GoCanvas report.pdf',created_at:'2025-03-01T00:00:00Z'}]},
  {id:'2',name:'North Pit - 7M9912 16M steering Cylinder (copy)',e2:'58200-02',files:[]},{id:'3',name:'North Pit – HX400 hoist cylinder (copy)',e2:'58200-01',files:[]},{id:'4',name:'North Pit - pump',e2:'158123',files:[]}]},
 {id:'102',name:'South Yard',columns:columns('numbers'),items:[{id:'5',name:'EX-07 PC800 stick cylinder',e2:'60001',files:[]},{id:'6',name:'EX-07 PC800 boom cylinder',e2:'60001',files:[]}]},
 {id:'103',name:'Shop Production',columns:columns(),items:[{id:'7',name:'58123',e2:'58123',files:[]}]},
 {id:'104',name:'Holidays',columns:[{id:'name',title:'Name',type:'name'}],items:[]},{id:'105',name:'Subitems of North Pit',type:'sub_items_board',columns:columns(),items:[]}
];
