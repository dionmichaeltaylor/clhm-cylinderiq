import http from 'node:http';
import { createPublicKey, randomUUID, verify } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { mkdir, open, readFile, rename, writeFile } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';

const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const ID=/^[1-9]\d{0,19}$/;
const E2=/^\d{5}(?:-\d{2})?$/;
const COL=/^[a-zA-Z0-9_]+$/;
const MAX_PDF=2_000_000;
const STAFF=/^[a-z0-9._%+-]+@clmw\.ca$/;
const DEFAULT_STAFF=['dtaylor@clmw.ca','rbortanog@clmw.ca','klee@clmw.ca','mwalsh@clmw.ca'];
const list=x=>[...new Set((x??'').split(',').map(v=>v.trim().toLowerCase()).filter(Boolean))];
const fail=(status,message)=>Object.assign(new Error(message),{status});
const safeId=(x,re)=>typeof x==='string'&&re.test(x);
const LIST=`query MatchJob($board:ID!,$columns:[ItemsPageByColumnValuesQuery!]!){items_page_by_column_values(board_id:$board,limit:10,columns:$columns){cursor items{id name state url board{id} column_values{id type text value}}}}`;
const UPLOAD=`mutation AttachInspection($item:ID!,$column:String!,$file:File!){add_file_to_column(item_id:$item,column_id:$column,file:$file){id name}}`;

export function settings(env){
 const config={tenant:env.ENTRA_TENANT_ID,client:env.ENTRA_API_CLIENT_ID,mobile:env.ENTRA_MOBILE_CLIENT_ID,
  principals:(env.PILOT_USER_OBJECT_IDS||'').split(',').map(x=>x.trim()).filter(Boolean),
  clientSecret:env.ENTRA_API_CLIENT_SECRET, monday:env.MONDAY_API_TOKEN,
  board:env.MONDAY_PILOT_BOARD_ID,job:env.MONDAY_PILOT_E2,boardPicker:env.PILOT_ALLOW_BOARD_JOB_PICKER==='true',
  e2Column:env.MONDAY_E2_COLUMN_ID,fileColumn:env.MONDAY_FILES_COLUMN_ID,
  mailTo:list(env.PILOT_MAIL_RECIPIENTS??DEFAULT_STAFF.join(',')), verifiedExtraStaff:list(env.PILOT_VERIFIED_EXTRA_STAFF), rosterAdmins:list(env.PILOT_ROSTER_ADMIN_OBJECT_IDS), version:env.MONDAY_API_VERSION,
  enforceRoster:true, journal:env.PILOT_RECEIPT_DIR, sendEnabled:env.ENABLE_INTERNAL_TEST_MAIL==='true', sender:env.SERVICE_MAILBOX, mailClient:env.MAIL_APP_CLIENT_ID, mailSecret:env.MAIL_APP_CLIENT_SECRET};
 if(![config.tenant,config.client,config.mobile].every(x=>safeId(x,UUID))||
    !config.principals.length||!config.principals.every(x=>safeId(x,UUID))||
    !safeId(config.board,ID)||!safeId(config.job,E2)||
    ![config.e2Column,config.fileColumn].every(x=>safeId(x,COL))||
    !config.monday||!/^\d{4}-\d{2}$/.test(config.version??''))throw fail(503,'Pilot configuration is incomplete.');
 if(!isAbsolute(config.journal??''))throw fail(503,'Configure a persistent absolute receipt directory.');
 if(!config.rosterAdmins.every(x=>safeId(x,UUID)&&config.principals.includes(x))||!config.verifiedExtraStaff.every(x=>STAFF.test(x)))throw fail(503,'Roster configuration is invalid.');
 return config;
}
export function service(config, request=fetch){
 const active=new Set(),draftReceipts=new Map();
 const verifiedRoster=new Set(config.enforceRoster?[...DEFAULT_STAFF,...(config.verifiedExtraStaff??[])]:config.mailTo??[]);
 const validRoster=(values)=>Array.isArray(values)&&values.length>=1&&values.length<=8&&new Set(values).size===values.length&&values.every(e=>typeof e==='string'&&STAFF.test(e)&&verifiedRoster.has(e));
 const pilotRecipients=validRoster(config.mailTo)?config.mailTo:[];
 const toRecipients=pilotRecipients.map(address=>({emailAddress:{address}}));
 let rosterQueue=Promise.resolve();
 async function currentRoster(){
  let roster;
  try{roster=JSON.parse(await readFile(join(config.journal,'staff-roster.json'),'utf8'))}
  catch(e){if(!config.journal||e.code==='ENOENT')return {selected:pilotRecipients,version:'initial'};throw e}
  if(!validRoster(roster.selected)||!UUID.test(roster.version))throw fail(503,'The approved recipient list could not be verified.');
  return roster;
 }
 async function manageRoster(input,user,change){
  if(!config.journal||!config.rosterAdmins?.includes(user.oid))throw fail(403,'Only a CLHM roster administrator may change delivery recipients.');
  if(!change)return {...await currentRoster(),allowed:[...verifiedRoster].sort()};
  const update=rosterQueue.then(async()=>{
   const previous=await currentRoster();
   if(previous.version!==input.version)throw fail(409,'The roster changed. Refresh and try again.');
   if(!validRoster(input.selected))throw fail(400,'Select one to eight approved CLHM employees.');
   const next={selected:[...input.selected],version:randomUUID()};
   const temp=join(config.journal,'staff-'+next.version+'.tmp');
   await mkdir(config.journal,{recursive:true,mode:0o700});
   await writeFile(temp,JSON.stringify(next),{flag:'wx',mode:0o600});
   await rename(temp,join(config.journal,'staff-roster.json'));
   return {...next,allowed:[...verifiedRoster].sort()};
  });
  rosterQueue=update.catch(()=>{});return update;
 }
 let jwkCache={at:0,keys:[]};
 const base=`https://login.microsoftonline.com/${config.tenant}`;
 const doFetch=(u,opts={})=>request(u,{...opts,redirect:'error',signal:AbortSignal.timeout(15_000)});
 const checked=async(u,opts)=>{const r=await doFetch(u,opts);if(!r.ok)throw fail(502,'The integration could not confirm the result. Check the destination before retrying.');return await r.json()};
 async function auth(value){
  const m=/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(value||'');
  if(!m||m[1].length>16384)throw fail(401,'Work sign-in required.');
  const [a,b,c]=m[1].split('.');
  let header,claims;try{header=JSON.parse(Buffer.from(a,'base64url'));claims=JSON.parse(Buffer.from(b,'base64url'))}catch{throw fail(401,'Invalid sign-in.')}
  const now=Math.floor(Date.now()/1000);
  if(header.alg!=='RS256'||typeof header.kid!=='string'||claims.iss!==base+'/v2.0'||claims.aud!==config.client||
      claims.tid!==config.tenant||claims.azp!==config.mobile||!config.principals.includes(claims.oid)||
      !String(claims.scp??'').split(' ').includes('access_as_user')||!Number.isFinite(claims.exp)||claims.exp<=now||
      !Number.isFinite(claims.nbf)||claims.nbf>now+30)throw fail(403,'This work identity is not approved for the pilot.');
  if(Date.now()-jwkCache.at>300_000||!jwkCache.keys.some(k=>k.kid===header.kid)){
   const j=await checked(base+'/discovery/v2.0/keys');jwkCache={at:Date.now(),keys:Array.isArray(j?.keys)?j.keys:[]};
  }
  const jwk=jwkCache.keys.find(k=>k.kid===header.kid&&k.kty==='RSA'&&(!k.use||k.use==='sig'));
  if(!jwk||!verify('RSA-SHA256',Buffer.from(a+'.'+b),createPublicKey({key:jwk,format:'jwk'}),Buffer.from(c,'base64url')))throw fail(401,'Sign-in could not be verified.');
  return {jwt:m[1],oid:claims.oid};
 }
 const mdHeaders={Authorization:config.monday,'API-Version':config.version};
 const eligibleJob=e2=>safeId(e2,E2)&&(e2===config.job||config.boardPicker===true);
 async function job(e2){
  if(!eligibleJob(e2))throw fail(404,'This E2 job is not enabled for the pilot.');
  const r=await checked('https://api.monday.com/v2',{method:'POST',headers:{...mdHeaders,'Content-Type':'application/json'},
   body:JSON.stringify({query:LIST,variables:{board:config.board,columns:[{column_id:config.e2Column,column_values:[e2]}]}})});
  if(r.errors?.length)throw fail(502,'Monday job lookup failed.');
  const p=r.data?.items_page_by_column_values;
  const matches=(p?.items??[]).filter(it=>String(it.board?.id)===config.board&&it.state==='active'&&it.column_values?.some(v=>v.id===config.e2Column&&v.text?.trim()===e2));
  if(!p||p.cursor||matches.length!==1)throw fail(409,'The active job could not be matched uniquely.');
  const it=matches[0],f=it.column_values.find(v=>v.id===config.fileColumn&&v.type==='file');
  if(!f||!safeId(String(it.id),ID))throw fail(409,'No verified Files column for this job.');
  let files;try{files=f.value?JSON.parse(f.value).files??[]:[]}catch{throw fail(409,'The current Files column could not be verified.')}
  if(!Array.isArray(files))throw fail(409,'The current Files column could not be verified.');
  return {id:String(it.id),title:it.name,files};
 }
 function getPdf(input){
  if(typeof input!=='string'||input.length>Math.ceil(MAX_PDF/3)*4||!/^[A-Za-z0-9+/]+={0,2}$/.test(input))throw fail(400,'A pilot PDF is required.');
  const pdf=Buffer.from(input,'base64');
  if(pdf.length>MAX_PDF||pdf.subarray(0,5).toString()!=='%PDF-'||!pdf.subarray(Math.max(0,pdf.length-128)).includes(Buffer.from('%%EOF')))throw fail(400,'The attachment does not look like a supported pilot PDF.');
  return pdf;
 }
 async function fileTest(input){
  if(input.confirmation!=='FILE TEST ONLY'||!eligibleJob(input.e2)||!['disassembly','assembly','package'].includes(input.kind)||!UUID.test(input.receiptId??''))throw fail(400,'Confirm the named test job and report type.');
  const pdf=getPdf(input.pdfBase64);
  const name=`TEST-CylinderIQ-${input.e2}-${input.kind}-${input.receiptId.toLowerCase()}.pdf`;
  if(active.has(name))throw fail(409,'This report is already in progress; do not retry yet.');
  active.add(name);
  try{
   const dest=await job(input.e2);
   const existing=dest.files.find(f=>f.name===name);
   if(existing)return {status:'already-filed',assetId:existing.assetId,fileName:name};
   const multipart=new FormData();
   multipart.append('query',UPLOAD);
   multipart.append('variables',JSON.stringify({item:dest.id,column:config.fileColumn}));
   multipart.append('map',JSON.stringify({pdf:'variables.file'}));
   multipart.append('pdf',new Blob([pdf],{type:'application/pdf'}),name);
   const r=await checked('https://api.monday.com/v2/file',{method:'POST',headers:mdHeaders,body:multipart});
   const assetId=r.data?.add_file_to_column?.id;
   if(!assetId||r.errors?.length)throw fail(502,'Upload not confirmed. Check Monday before retrying.');
   const next=await job(input.e2);
   if(!next.files.some(f=>String(f.assetId)===String(assetId)&&f.name===name))throw fail(502,'Upload receipt not confirmed in Files. Check Monday before retrying.');
   return {status:'filed',assetId,fileName:name};
  }finally{active.delete(name)}
 }
 async function draftMail(input,user){
  if(input.confirmation!=='DRAFT INTERNAL TEST'||!eligibleJob(input.e2)||!UUID.test(input.receiptId??''))throw fail(400,'Confirm this is an internal pilot draft.');
  if(!config.clientSecret||!pilotRecipients.length)throw fail(503,'The internal Outlook pilot is not configured.');
  const key='draft:'+user.oid+':'+input.receiptId;
  if(draftReceipts.has(key))return draftReceipts.get(key);
  if(active.has(key))throw fail(409,'The draft request is already in progress.');
  active.add(key);
  try{
   const dest=await job(input.e2),pdf=getPdf(input.pdfBase64);
   const token=await checked(base+'/oauth2/v2.0/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({
      client_id:config.client,client_secret:config.clientSecret,grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion:user.jwt,requested_token_use:'on_behalf_of',scope:'https://graph.microsoft.com/.default'
   })});
   if(typeof token.access_token!=='string')throw fail(502,'Outlook authorization was not confirmed.');
   const fileName=`TEST-CylinderIQ-${input.e2}-${input.receiptId.toLowerCase()}.pdf`;
   const body={subject:`TEST — CylinderIQ inspection ${input.e2} · ${input.receiptId.slice(0,8)}`,
    toRecipients,
    body:{contentType:'Text',content:`Internal pilot draft for E2 ${input.e2} (${dest.title}). The attached PDF contains test data only. Please review in Outlook; nothing was sent by CylinderIQ.`},
    attachments:[{'@odata.type':'#microsoft.graph.fileAttachment',name:fileName,contentType:'application/pdf',contentBytes:pdf.toString('base64')}]};
   const saved=await checked('https://graph.microsoft.com/v1.0/me/messages',{method:'POST',headers:{Authorization:'Bearer '+token.access_token,'Content-Type':'application/json'},body:JSON.stringify(body)});
   if(!saved.isDraft||typeof saved.id!=='string')throw fail(502,'Outlook draft not confirmed. Check Drafts before retrying.');
   const v={status:'draft',id:saved.id};
   if(draftReceipts.size>=250)draftReceipts.delete(draftReceipts.keys().next().value);
   draftReceipts.set(key,v);return v;
  }finally{active.delete(key)}
 }

 async function sendInternalTest(input,user,addresses=pilotRecipients){
  if(!config.sendEnabled||!safeId(config.mailClient,UUID)||config.mailClient===config.client||!config.mailSecret||
     !/^[a-z0-9._%+-]+@clmw\.ca$/i.test(config.sender??'')||!validRoster(addresses))throw fail(503,'App-mailbox test sending is disabled.');
  if(input.confirmation!=='SEND INTERNAL TEST'||!eligibleJob(input.e2)||!UUID.test(input.receiptId??''))throw fail(400,'Confirm the exact internal test email.');
  const key='send:'+user.oid+':'+input.receiptId.toLowerCase();
  if(draftReceipts.has(key))return draftReceipts.get(key);
  if(active.has(key))throw fail(409,'This email is already in progress. Do not retry.');
  active.add(key);
  try{
   const dest=await job(input.e2),pdf=getPdf(input.pdfBase64);
   const authorization=await checked(base+'/oauth2/v2.0/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({
     client_id:config.mailClient,client_secret:config.mailSecret,grant_type:'client_credentials',scope:'https://graph.microsoft.com/.default'
   })});
   if(typeof authorization.access_token!=='string')throw fail(502,'App-mailbox authorization not confirmed.');
   const response=await doFetch('https://graph.microsoft.com/v1.0/users/'+encodeURIComponent(config.sender)+'/sendMail',{
    method:'POST',headers:{Authorization:'Bearer '+authorization.access_token,'Content-Type':'application/json'},
    body:JSON.stringify({saveToSentItems:true,message:{subject:`TEST — CylinderIQ ${input.e2} · ${input.receiptId.slice(0,8)}`,
      toRecipients:addresses.map(address=>({emailAddress:{address}})),body:{contentType:'Text',content:`Internal app-email test for E2 ${input.e2} (${dest.title}). Fictional report only.`},
      attachments:[{'@odata.type':'#microsoft.graph.fileAttachment',name:'TEST-CylinderIQ-'+input.e2+'.pdf',contentType:'application/pdf',contentBytes:pdf.toString('base64')}]}})});
   if(response.status!==202)throw fail(502,'Send was not confirmed. Check the app mailbox Sent Items before any retry.');
   const receipt={status:'accepted-by-outlook',recipientCount:addresses.length,receiptId:input.receiptId};
   if(draftReceipts.size>=250)draftReceipts.delete(draftReceipts.keys().next().value);
   draftReceipts.set(key,receipt);return receipt;
  }finally{active.delete(key)}
 }
 function fixturePdf(e2, receipt){
  const label='CYLINDERIQ - INTERNAL DELIVERY TEST ONLY';
  const body='BT /F1 20 Tf 45 740 Td ('+label+') Tj /F1 12 Tf 0 -32 Td (Routing test for E2 '+e2+'. No equipment inspected.) Tj 0 -24 Td (Receipt '+receipt+') Tj ET';
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Length '+body.length+' >>\nstream\n'+body+'\nendstream'];
  let pdf='%PDF-1.4\n', offsets=[];
  for(const [i,obj] of objects.entries()){offsets.push(pdf.length);pdf+=(i+1)+' 0 obj\n'+obj+'\nendobj\n'}
  const xref=pdf.length;
  pdf+='xref\n0 6\n0000000000 65535 f \n'+offsets.map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
  return Buffer.from(pdf).toString('base64');
 }
 async function once(key, operation){
  await mkdir(config.journal,{recursive:true,mode:0o700});
  const dest=join(config.journal,key+'.json'), lock=dest+'.lock';
  const known=async()=>{try{return JSON.parse(await readFile(dest,'utf8'))}catch(e){if(e.code!=='ENOENT')throw e;}};
  const saved=await known();if(saved)return saved;
  let h;
  try{h=await open(lock,'wx',0o600)}catch(e){if(e.code==='EEXIST')return await known()??{status:'verify-before-retry'};throw e}
  try{await h.sync()}finally{await h.close()}
  let result;
  try{result=await operation()}catch{result={status:'verify-before-retry'}}
  await writeFile(dest+'.tmp',JSON.stringify(result),{flag:'wx',mode:0o600});
  await rename(dest+'.tmp',dest);
  const directory=await open(config.journal,'r');try{await directory.sync()}finally{await directory.close()}
  return result;
 }
 async function submitTest(input,user){
  if(!config.journal||input.confirmation!=='RUN INTERNAL TEST'||!eligibleJob(input.e2)||!UUID.test(input.receiptId??''))throw fail(400,'Confirm the named internal test job.');
  const {selected}=await currentRoster();
  if(!config.sendEnabled||!safeId(config.mailClient,UUID)||config.mailClient===config.client||!config.mailSecret||
     !/^[a-z0-9._%+-]+@clmw\.ca$/i.test(config.sender??'')||!validRoster(selected))throw fail(503,'Internal delivery is not configured.');
  // Require an exact verified destination before attempting either write.
  await job(input.e2);
  const receiptId=input.receiptId.toLowerCase();
  const common={e2:input.e2,kind:'disassembly',receiptId,pdfBase64:fixturePdf(input.e2,receiptId)};
  const key=config.board+'-'+input.e2+'-'+receiptId;
  const [monday,email]=await Promise.all([
    once(key+'-monday',()=>fileTest({...common,confirmation:'FILE TEST ONLY'})),
    once(key+'-email',()=>sendInternalTest({...common,confirmation:'SEND INTERNAL TEST'},user,selected))
  ]);
  return {receiptId,monday,email};
 }
 async function handle(req,res){
  res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');
  const reply=(c,b)=>{res.statusCode=c;res.end(JSON.stringify(b))};
  try{
   if(req.url==='/health'&&req.method==='GET')return reply(200,{status:'ready'});
   if(req.method!=='POST'||!['/v1/job/lookup','/v1/delivery/test','/v1/roster/read','/v1/roster/update'].includes(req.url))return reply(404,{error:'Not found'});
   const who=await auth(req.headers.authorization);
   if(!String(req.headers['content-type']).startsWith('application/json'))throw fail(415,'JSON required.');
   let chunks=[],n=0;for await(const b of req){n+=b.length;if(n>3_000_000)throw fail(413,'Pilot payload too large.');chunks.push(b)}
   let input;try{input=JSON.parse(Buffer.concat(chunks))}catch{throw fail(400,'Invalid JSON.')}
   if(!input||Array.isArray(input)||typeof input!=='object')throw fail(400,'Invalid request.');
   if(req.url==='/v1/job/lookup'){const j=await job(input.e2);return reply(200,{e2:input.e2,id:j.id,title:j.title})}
   if(req.url.startsWith('/v1/roster/'))return reply(200,await manageRoster(input,who,req.url.endsWith('/update')));
   return reply(200,await submitTest(input,who));
  }catch(e){return reply(e.status??502,{error:e.status?e.message:'The integration could not verify this operation.'})}
 }
 return {handle,job,fileTest,draftMail,sendInternalTest,submitTest,manageRoster,auth};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const app=service(settings(process.env));
 http.createServer(app.handle).listen(Number(process.env.PORT||8080),'127.0.0.1');
}
