const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const error=(status,message)=>Object.assign(new Error(message),{status});
// Eligible staff and immutable owners are provisioned from the CLHM directory.
// Only enabled members are stored; store.change transactions must be durable and atomic.
export function createStaffAccess({owners,eligible,store}){
 if(!Array.isArray(owners)||!owners.length||!owners.every(v=>typeof v==='string'&&UUID.test(v))||
    !Array.isArray(eligible)||!store?.read||!store?.change)throw Error('Invalid staff directory');
 const ids=new Set(owners.map(v=>v.toLowerCase()));
 const byId=new Map();
 for(const row of eligible){
  if(!row||typeof row.oid!=='string'||!UUID.test(row.oid)||typeof row.name!=='string'||!row.name.trim()||row.name.length>120)
   throw Error('Invalid staff directory');
  const key=row.oid.toLowerCase();
  if(byId.has(key))throw Error('Duplicate staff identity');
  byId.set(key,row.name);
 }
 function view(enabled){
  return [...byId].map(([oid,name])=>({oid,name,role:ids.has(oid)?'owner':'member',enabled:ids.has(oid)||enabled.includes(oid)}));
 }
 function validate(enabled){
  if(!Array.isArray(enabled)||!enabled.every(v=>typeof v==='string'&&UUID.test(v)))throw Error('Invalid staff access store');
  return enabled;
 }
 return {
  async role(subject){
   const oid=typeof subject==='string'?subject.toLowerCase():'';
   if(ids.has(oid))return 'owner';
   return byId.has(oid)&&validate(await store.read()).includes(oid)?'member':null;
  },
  async roster(){return view(validate(await store.read()));},
  async setEnabled(subject,enabled){
   const oid=typeof subject==='string'?subject.toLowerCase():'';
   if(ids.has(oid))throw error(409,'Owner access cannot be changed here.');
   if(!byId.has(oid)||typeof enabled!=='boolean')throw error(404,'That employee is not in the verified CLHM directory.');
   return view(validate(await store.change(previous=>{
    const members=new Set(validate(previous).filter(v=>byId.has(v)&&!ids.has(v)));
    if(enabled)members.add(oid);else members.delete(oid);
    return [...members].sort();
   })));
  }
 };
}
