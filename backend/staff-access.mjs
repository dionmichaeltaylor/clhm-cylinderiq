const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const error=(status,message)=>Object.assign(new Error(message),{status});
export const STAFF_DIVISIONS=Object.freeze(['clhm','clmw']);
export const isStaffDivision=value=>STAFF_DIVISIONS.includes(value);
// Personnel affiliation comes from the verified company directory, not a client
// choice or the enablement store. Existing enabled IDs without a verified
// affiliation are inert. Store.change transactions must be durable and atomic.
export function createStaffAccess({owners,eligible,store}){
 if(!Array.isArray(owners)||!owners.length||!owners.every(v=>typeof v==='string'&&UUID.test(v))||
    !Array.isArray(eligible)||!store?.read||!store?.change)throw Error('Invalid staff directory');
 const ids=new Set(owners.map(v=>v.toLowerCase()));
 const byId=new Map();
 for(const row of eligible){
  if(!row||typeof row.oid!=='string'||!UUID.test(row.oid)||typeof row.name!=='string'||!row.name.trim()||row.name.length>120||
     (row.division!=null&&!isStaffDivision(row.division)))throw Error('Invalid staff directory');
  const oid=row.oid.toLowerCase();
  if(byId.has(oid))throw Error('Duplicate staff identity');
  byId.set(oid,{name:row.name,division:row.division??null});
 }
 const oidOf=value=>typeof value==='string'&&UUID.test(value)?value.toLowerCase():'';
 function validate(enabled){
  if(!Array.isArray(enabled)||!enabled.every(v=>typeof v==='string'&&UUID.test(v)))throw Error('Invalid staff access store');
  return enabled.map(v=>v.toLowerCase());
 }
 function scope(oid,enabled){
  if(ids.has(oid))return {role:'owner',divisions:[...STAFF_DIVISIONS]};
  const division=byId.get(oid)?.division;
  if(division&&enabled.includes(oid))return {role:'member',divisions:[division]};
  return null;
 }
 function view(enabled){
  return [...byId].map(([oid,{name,division}])=>{
   const access=scope(oid,enabled);
   return {oid,name,division,role:ids.has(oid)?'owner':'member',enabled:!!access,divisions:access?.divisions??[]};
  });
 }
 async function authority(subject){
  const oid=oidOf(subject);
  if(ids.has(oid))return scope(oid,[]);
  if(!byId.get(oid)?.division)return null;
  return scope(oid,validate(await store.read()));
 }
 return {
  authority,
  async role(subject){return (await authority(subject))?.role??null;},
  async roster(){return view(validate(await store.read()));},
  async setEnabled(subject,enabled){
   const oid=oidOf(subject);
   if(ids.has(oid))throw error(409,'Owner access cannot be changed here.');
   const entry=byId.get(oid);
   if(!entry||typeof enabled!=='boolean')throw error(404,'That employee is not in the verified company directory.');
   if(enabled&&!entry.division)throw error(409,'Verify that employee’s division before enabling access.');
   return view(validate(await store.change(previous=>{
    const members=new Set(validate(previous).filter(v=>byId.has(v)&&!ids.has(v)));
    if(enabled)members.add(oid);else members.delete(oid);
    return [...members].sort();
   })));
  }
 };
}
