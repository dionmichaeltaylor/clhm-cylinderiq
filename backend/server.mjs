import http from 'node:http';
import { createHash, createPublicKey, randomUUID, verify } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { mkdir, open, readFile, rename, writeFile } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import { createAdvisory } from './advisory.mjs';
import { gmailPilotConfig, sendGmailPilotTest, sendGmailSavedPdf, fixturePdf } from './gmail-pilot.mjs';
import { mondayContext, parseMondayContext } from './monday-job-context.mjs';
import { isStaffDivision } from './staff-access.mjs';
import { outlookReportConfig, sendOutlookReport, MAX_OUTLOOK_REPORT_PDF_BYTES } from './outlook-report.mjs';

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

export function settings(env, { mondayOAuth, staffAccess } = {}){
 const config={mondayOAuth,staffAccess,emailOnly:env.CYLINDERIQ_MODE==='email-test',lookupOnly:['lookup','lookup-ai'].includes(env.CYLINDERIQ_MODE),advisoryPilot:env.CYLINDERIQ_MODE==='lookup-ai',contextBoards:parseMondayContext(env),production:env.ENABLE_PRODUCTION_REPORTS==='true',savedPdfEmailTest:env.ENABLE_SAVED_PDF_EMAIL_TEST==='true',outlookReport:outlookReportConfig(env),gmail:gmailPilotConfig(env),advisoryEnv:{PILOT_ENABLE_AI:env.PILOT_ENABLE_AI,PILOT_AI_MODEL:env.PILOT_AI_MODEL,OPENAI_API_KEY:env.OPENAI_API_KEY},tenant:env.ENTRA_TENANT_ID,client:env.ENTRA_API_CLIENT_ID,mobile:env.ENTRA_MOBILE_CLIENT_ID,
  principals:(env.PILOT_USER_OBJECT_IDS||'').split(',').map(x=>x.trim()).filter(Boolean),
  clientSecret:env.ENTRA_API_CLIENT_SECRET, monday:env.MONDAY_API_TOKEN,
  historyPath:env.PILOT_HISTORY_INDEX_PATH, mondayOrigin:env.MONDAY_WORKSPACE_ORIGIN, board:env.MONDAY_PILOT_BOARD_ID,job:env.MONDAY_PILOT_E2,boardPicker:env.PILOT_ALLOW_BOARD_JOB_PICKER==='true',
  e2Column:env.MONDAY_E2_COLUMN_ID,fileColumn:env.MONDAY_FILES_COLUMN_ID,
  mailTo:list(env.PILOT_MAIL_RECIPIENTS??DEFAULT_STAFF.join(',')), verifiedExtraStaff:list(env.PILOT_VERIFIED_EXTRA_STAFF), rosterAdmins:list(env.PILOT_ROSTER_ADMIN_OBJECT_IDS), version:env.MONDAY_API_VERSION,
  enforceRoster:true, journal:env.PILOT_RECEIPT_DIR, sendEnabled:env.ENABLE_INTERNAL_TEST_MAIL==='true', sender:env.SERVICE_MAILBOX, mailClient:env.MAIL_APP_CLIENT_ID, mailSecret:env.MAIL_APP_CLIENT_SECRET};
 if(![config.tenant,config.client,config.mobile].every(x=>safeId(x,UUID))||
    !config.principals.length||!config.principals.every(x=>safeId(x,UUID))||
    (!config.emailOnly&&(!safeId(config.board,ID)||!safeId(config.job,E2)||
    ![config.e2Column,config.fileColumn].every(x=>safeId(x,COL))||
    (!config.monday&&!config.mondayOAuth)||!/^\d{4}-\d{2}$/.test(config.version??''))))throw fail(503,'Pilot configuration is incomplete.');
 if(config.emailOnly&&(!config.savedPdfEmailTest||!config.gmail||config.outlookReport||config.production||config.monday||
    config.mondayOAuth||config.staffAccess||config.contextBoards.length||config.sendEnabled||config.clientSecret||
    config.advisoryEnv.PILOT_ENABLE_AI==='true'))throw fail(503,'Gmail-only PDF test mode must not include other services.');
 if(config.lookupOnly&&(config.production||config.gmail||config.sendEnabled||config.outlookReport||config.clientSecret||(!config.advisoryPilot&&config.advisoryEnv.PILOT_ENABLE_AI==='true')))throw fail(503,'Write and external advisory providers must be disabled for read-only mode.');
 if(config.mondayOAuth&&(!config.lookupOnly||config.monday||!['begin','callback','accessToken'].every(k=>typeof config.mondayOAuth[k]==='function')))throw fail(503,'OAuth requires read-only mode with no static token.');
 if(!config.staffAccess&&config.contextBoards.some(board=>board.division))throw fail(503,'Division lookup requires verified staff access.');
 if(config.staffAccess&&(!config.lookupOnly||!config.mondayOAuth||!['authority','roster','setEnabled'].every(k=>typeof config.staffAccess[k]==='function')||
    !config.contextBoards.every(board=>isStaffDivision(board.division))))throw fail(503,'Division access requires per-user Monday sign-in and explicitly assigned lookup boards.');
 if(config.lookupOnly&&(!config.contextBoards.length||!/^https:\/\/[a-z0-9-]+\.monday\.com$/.test(config.mondayOrigin??'')))throw fail(503,'Approved lookup boards and workspace are required.');
 if(config.advisoryPilot&&(!config.staffAccess||!config.mondayOAuth||!config.contextBoards.every(board=>board.division==='clhm')||
    config.advisoryEnv.PILOT_ENABLE_AI!=='true'||!safeId(config.advisoryEnv.PILOT_AI_MODEL,/^[a-z0-9][a-z0-9._:-]{0,95}$/i)||
    !String(config.advisoryEnv.OPENAI_API_KEY??'').trim()))throw fail(503,'The CLHM advisory pilot requires approved staff, CLHM-only boards, and a configured provider.');
 if(config.savedPdfEmailTest&&((!config.outlookReport&&!config.gmail)||config.lookupOnly||(config.outlookReport&&config.gmail)))throw fail(503,'Saved PDF email testing requires exactly one approved sender.');
 if(config.production&&!config.outlookReport)throw fail(503,'Production requires the dedicated Outlook report mailbox.');
 if(config.gmail&&config.sendEnabled)throw fail(503,'Choose one pilot email provider. Disable the other sender.');
 if(!config.lookupOnly&&!isAbsolute(config.journal??''))throw fail(503,'Configure a persistent absolute receipt directory.');
 if(!config.rosterAdmins.every(x=>safeId(x,UUID)&&config.principals.includes(x))||!config.verifiedExtraStaff.every(x=>STAFF.test(x)))throw fail(503,'Roster configuration is invalid.');
 return config;
}
export function service(config, request=fetch){
 const active=new Set(),draftReceipts=new Map(),advisory=createAdvisory(config.advisoryEnv??{},request);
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
      claims.tid!==config.tenant||claims.azp!==config.mobile||!safeId(claims.oid,UUID)||(!config.staffAccess&&!config.principals.includes(claims.oid))||
      !String(claims.scp??'').split(' ').includes('access_as_user')||!Number.isFinite(claims.exp)||claims.exp<=now||
      !Number.isFinite(claims.nbf)||claims.nbf>now+30)throw fail(403,'This work identity is not approved for the pilot.');
  if(Date.now()-jwkCache.at>300_000||!jwkCache.keys.some(k=>k.kid===header.kid)){
   const j=await checked(base+'/discovery/v2.0/keys');jwkCache={at:Date.now(),keys:Array.isArray(j?.keys)?j.keys:[]};
  }
  const jwk=jwkCache.keys.find(k=>k.kid===header.kid&&k.kty==='RSA'&&(!k.use||k.use==='sig'));
  if(!jwk||!verify('RSA-SHA256',Buffer.from(a+'.'+b),createPublicKey({key:jwk,format:'jwk'}),Buffer.from(c,'base64url')))throw fail(401,'Sign-in could not be verified.');
  const scope=config.staffAccess?await config.staffAccess.authority(claims.oid):{role:'member',divisions:[]};
  if(!['owner','member'].includes(scope?.role)||!Array.isArray(scope.divisions)||!scope.divisions.every(isStaffDivision)||
     (config.staffAccess&&!scope.divisions.length))throw fail(403,'This work identity is not approved for Carol Lake Inspects.');
  return {jwt:m[1],oid:claims.oid.toLowerCase(),role:scope.role,divisions:scope.divisions};
 }
 function divisionScope(headers,who){
  const division=headers['x-cylinderiq-division'];
  if(!config.staffAccess){
   // An explicitly division-aware client must not fall through to legacy pilot access.
   if(division!==undefined)throw fail(503,'Division access is not configured.');
   return config;
  }
  if(!isStaffDivision(division))throw fail(400,'Select a verified division.');
  if(!who.divisions.includes(division))throw fail(403,'This division is not approved for your account.');
  const contextBoards=config.contextBoards.filter(board=>board.division===division);
  if(!contextBoards.length)throw fail(503,'Lookup is not configured for this division.');
  return {...config,contextBoards};
 }
 const mdHeaders={Authorization:config.monday,'API-Version':config.version};
 const lookupContext=mondayContext(config,(query,variables)=>checked('https://api.monday.com/v2',{method:'POST',
   headers:{...mdHeaders,'Content-Type':'application/json'},body:JSON.stringify({query,variables})}));

 const eligibleJob=e2=>safeId(e2,E2)&&(e2===config.job||config.boardPicker===true);
 async function job(e2, historyOnly=false){
  if(!(historyOnly?safeId(e2,E2):eligibleJob(e2)))throw fail(404,'This E2 job is not enabled for the pilot.');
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
 async function lookupHistory(input){
  if(!config.historyPath||!isAbsolute(config.historyPath)||!/^https:\/\/[a-z0-9-]+\.monday\.com$/.test(config.mondayOrigin??''))throw fail(503,'Verified GoCanvas history is not configured.');
  const {e2,previousE2,serial}=input;
  const clean=x=>typeof x==='string'&&x.length<=56?x.trim().toUpperCase():'';
  if(!eligibleJob(e2)||!safeId(previousE2,E2)||e2===previousE2||!/^[A-Z0-9][A-Z0-9 ./_-]{1,54}$/.test(clean(serial)))throw fail(400,'Provide the current job, previous job, and verified serial.');
  const index=JSON.parse(await readFile(config.historyPath,'utf8'));
  if(!Array.isArray(index)||index.length>10000)throw fail(503,'The verified history index is unavailable.');
  const rows=index.filter(r=>r?.from==='GoCanvas'&&r?.e2===e2&&r?.previousE2===previousE2&&clean(r.serial)===clean(serial)&&safeId(r.assetId,ID));
  if(rows.length!==1)throw fail(404,'No unique verified GoCanvas history match.');
  const [current, prior]=await Promise.all([job(e2),job(previousE2,true)]);
  const row=rows[0];
  if(!prior.files.some(f=>String(f.assetId)===row.assetId&&/\.pdf$/i.test(f.name??'')))throw fail(404,'The source inspection PDF was not verified on the previous job.');
  const allowedFlags=new Set(['rod scoring','gland leakage','wiper damage','bushing wear','tube bore wear','piston wear','chrome damage']);
  return {e2,previousE2,currentTitle:current.title,previousTitle:prior.title,
    source:config.mondayOrigin+'/boards/'+config.board+'/pulses/'+prior.id,
    flags:[...new Set((Array.isArray(row.flags)?row.flags:[]).filter(x=>allowedFlags.has(x)))],
    disposition:'Prior observations only. Verify on the current cylinder.'};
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
  return attachPdf(input.e2,pdf,name);
 }
 async function attachPdf(e2,pdf,name,expectedItem){
  if(active.has(name))throw fail(409,'This report is already in progress; do not retry yet.');
  active.add(name);
  try{
   const dest=await job(e2);
   if(expectedItem&&expectedItem!==dest.id)throw fail(409,'The matched job changed.');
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
   const next=await job(e2);
   if(next.id!==dest.id||!next.files.some(f=>String(f.assetId)===String(assetId)&&f.name===name))throw fail(502,'Upload receipt not confirmed in Files. Check Monday before retrying.');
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
 async function once(key, operation){
  await mkdir(config.journal,{recursive:true,mode:0o700});
  const dest=join(config.journal,key+'.json'), lock=dest+'.lock';
  const known=async()=>{try{return JSON.parse(await readFile(dest,'utf8'))}catch(e){if(e.code!=='ENOENT')throw e;}};
  const saved=await known();if(saved)return saved;
  let h;
  try{h=await open(lock,'wx',0o600)}catch(e){if(e.code==='EEXIST')return await known()??{status:'verify-before-retry'};throw e}
  try{await h.sync()}finally{await h.close()}
  const lockDir=await open(config.journal,'r');try{await lockDir.sync()}finally{await lockDir.close()}
  let result;
  try{result=await operation()}catch{result={status:'verify-before-retry'}}
  const record=await open(dest+'.tmp','wx',0o600);
  try{await record.writeFile(JSON.stringify(result));await record.sync()}finally{await record.close()}
  await rename(dest+'.tmp',dest);
  const directory=await open(config.journal,'r');try{await directory.sync()}finally{await directory.close()}
  return result;
 }
 async function submitTest(input,user){
  if(!config.journal||input.confirmation!=='RUN INTERNAL TEST'||!eligibleJob(input.e2)||!UUID.test(input.receiptId??''))throw fail(400,'Confirm the named internal test job.');
  const {selected}=await currentRoster();
  const workSender=!!(config.sendEnabled&&safeId(config.mailClient,UUID)&&config.mailClient!==config.client&&config.mailSecret&&STAFF.test(config.sender??''));
  if(!(config.gmail||workSender)||!validRoster(selected))throw fail(503,'Internal delivery is not configured.');
  // Require an exact verified destination before attempting either write.
  await job(input.e2);
  const receiptId=input.receiptId.toLowerCase();
  const common={e2:input.e2,kind:'disassembly',receiptId,pdfBase64:fixturePdf(input.e2,receiptId)};
  const key=config.board+'-'+input.e2+'-'+receiptId;
  const [monday,email]=await Promise.all([
    once(key+'-monday',()=>fileTest({...common,confirmation:'FILE TEST ONLY'})),
    once(key+'-email',()=>config.gmail?sendGmailPilotTest(config.gmail,{e2:common.e2,receiptId,recipients:selected,verifiedExtraStaff:config.verifiedExtraStaff},request):sendInternalTest({...common,confirmation:'SEND INTERNAL TEST'},user,selected))
  ]);
  return {receiptId,monday,email};
 }
 async function submitProduction({e2,kind,revision,receiptId,matchedItem,pdf}){
  if(!config.production||!config.outlookReport||!config.journal)throw fail(503,'Live report delivery is not connected.');
  if(!eligibleJob(e2)||/^00000(?:-|$)/.test(e2)||!['disassembly','assembly','package'].includes(kind)||
     !Number.isSafeInteger(revision)||revision<1||revision>999||!safeId(receiptId,UUID)||!safeId(matchedItem,ID))
    throw fail(400,'Verify the exact active E2 and report revision first.');
  if(!Buffer.isBuffer(pdf)||pdf.length>MAX_OUTLOOK_REPORT_PDF_BYTES||pdf.subarray(0,5).toString()!=='%PDF-'||
     !pdf.subarray(-4096).includes(Buffer.from('%%EOF')))throw fail(400,'The report PDF is invalid or exceeds the configured limit.');
  const match=await job(e2);
  if(match.id!==matchedItem)throw fail(409,'The matching internal Monday item changed. Verify it again.');
  const {selected}=await currentRoster();
  if(!validRoster(selected))throw fail(503,'Approved internal recipients are not configured.');
  receiptId=receiptId.toLowerCase();
  const key=config.board+'-'+e2+'-live-'+receiptId;
  const name='CylinderIQ-'+e2+'-'+kind+'-rev'+revision+'-'+receiptId+'.pdf';
  const pdfHash=createHash('sha256').update(pdf).digest('hex');
  const identity=await once(key+'-identity',async()=>({itemId:match.id,kind,revision,pdfHash}));
  if(identity.pdfHash!==pdfHash||identity.itemId!==match.id||identity.kind!==kind||identity.revision!==revision)
    throw fail(409,'Receipt is pending verification or already belongs to a different report.');
  const [monday,email]=await Promise.all([
   once(key+'-monday',()=>attachPdf(e2,pdf,name,match.id)),
   once(key+'-email',()=>sendOutlookReport(config.outlookReport,{e2,receiptId,kind,revision,pdf,recipients:selected,verifiedExtraStaff:config.verifiedExtraStaff},request))
  ]);
  return {receiptId,monday,email};
 }
 async function emailSavedSample({e2,kind,revision,receiptId,pdf}){
  if(!config.savedPdfEmailTest||(!config.gmail&&!config.outlookReport)||!config.journal)throw fail(503,'Internal PDF email testing is not connected.');
  if(!/^91[0-9]{3}-[0-9]{2}$/.test(e2??'')||!['disassembly','assembly','package'].includes(kind)||
     !Number.isSafeInteger(revision)||revision<1||revision>999||!safeId(receiptId,UUID))
    throw fail(400,'Only archived fictional CLHM shop-workspace reports can use the email test.');
  if(!Buffer.isBuffer(pdf)||pdf.length>MAX_OUTLOOK_REPORT_PDF_BYTES||pdf.subarray(0,5).toString()!=='%PDF-'||
     !pdf.subarray(-4096).includes(Buffer.from('%%EOF')))throw fail(400,'The test PDF is invalid or too large.');
  const id=receiptId.toLowerCase(),hash=createHash('sha256').update(pdf).digest('hex');
  const identity=await once('saved-pdf-test-'+id+'-identity',async()=>({e2,kind,revision,hash}));
  if(identity.hash!==hash||identity.e2!==e2||identity.kind!==kind||identity.revision!==revision)
    throw fail(409,'This test receipt already belongs to another report or needs reconciliation.');
  // Separate from the configurable production roster: no client or roster override can add a recipient.
  const recipients=[...DEFAULT_STAFF];
  const email=await once('saved-pdf-test-'+e2+'-'+kind+'-'+revision+'-'+hash+'-mail',()=>
   config.gmail ? sendGmailSavedPdf(config.gmail,{e2,receiptId:id,kind,revision,pdf},request) :
    sendOutlookReport(config.outlookReport,{e2,receiptId:id,kind,revision,pdf,recipients,isTest:true},request));
  return {receiptId:id,email:{status:email.status}};
 }
 async function readBytes(req,max){
  const chunks=[];let n=0;
  for await(const chunk of req){n+=chunk.length;if(n>max)throw fail(413,'Attachment too large.');chunks.push(chunk)}
  return Buffer.concat(chunks);
 }
 async function oauthContext(e2,subject,contextConfig){
  const getToken=async rejected=>{
   try{return await config.mondayOAuth.accessToken(subject,rejected)}
   catch(e){if(e.code==='monday_reauthorize')throw fail(428,'Connect your Monday account to continue.');throw e}
  };
  if(!safeId(e2,E2))throw fail(400,'Enter a valid E2 job number.');
  let token=await getToken();
  return mondayContext(contextConfig,async(query,variables)=>{
   const send=()=>doFetch('https://api.monday.com/v2',{method:'POST',headers:{Authorization:'Bearer '+token,
    'API-Version':config.version,'Content-Type':'application/json'},body:JSON.stringify({query,variables})});
   let r=await send();
   if(r.status===401){token=await getToken(token);r=await send();}
   if(!r.ok)throw fail(502,'Monday could not verify the requested job.');
   return r.json();
  })(e2);
 }
 async function handle(req,res){
  res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');
  const reply=(c,b)=>{res.statusCode=c;res.end(JSON.stringify(b))};
  try{
   if(config.mondayOAuth&&req.method==='GET'&&req.url.split('?')[0]==='/v1/monday/oauth/callback'){
    const query=new URL(req.url,'https://localhost').searchParams;
    await config.mondayOAuth.callback(query);
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Location','cylinderiq-clhm-auth://oauth/monday-complete');
    res.statusCode=303;return res.end();
   }
   if(req.method==='POST'&&req.url==='/v1/monday/oauth/start'&&config.mondayOAuth){
    const who=await auth(req.headers.authorization);
    divisionScope(req.headers,who);
    return reply(200,{url:await config.mondayOAuth.begin(who.oid)});
   }
   if(req.method==='POST'&&config.staffAccess&&req.url==='/v1/staff/access/me'){
    const {oid,role,divisions}=await auth(req.headers.authorization);
    return reply(200,{oid,role,divisions:divisions.filter(division=>config.contextBoards.some(board=>board.division===division))});
   }
   if(req.method==='POST'&&config.staffAccess&&['/v1/staff/access/list','/v1/staff/access/set'].includes(req.url)){
    const who=await auth(req.headers.authorization);
    if(who.role!=='owner')throw fail(403,'Only the Carol Lake Inspects owner can manage staff access.');
    if(req.url.endsWith('/list'))return reply(200,{staff:await config.staffAccess.roster()});
    let data;try{data=JSON.parse(await readBytes(req,4096))}catch(e){if(e.status)throw e;throw fail(400,'Invalid request.')}
    if(!safeId(data?.oid,UUID)||typeof data.enabled!=='boolean')throw fail(400,'Choose an employee and access setting.');
    return reply(200,{staff:await config.staffAccess.setEnabled(data.oid,data.enabled)});
   }
   if(req.url==='/health'&&req.method==='GET')return reply(200,{status:'ready'});
   if(req.method!=='POST'||!['/v1/job/lookup','/v1/delivery/test','/v1/roster/read','/v1/roster/update','/v1/history/read','/v1/advisory','/v1/delivery/report','/v1/delivery/saved-pdf-test','/v1/job/context'].includes(req.url))return reply(404,{error:'Not found'});
   if(config.emailOnly&&req.url!=='/v1/delivery/saved-pdf-test')return reply(404,{error:'Not found'});
   const pilotAdvisory=config.advisoryPilot&&req.url==='/v1/advisory';
   if(config.lookupOnly&&req.url!=='/v1/job/context'&&!pilotAdvisory)return reply(404,{error:'Not found'});
   const who=await auth(req.headers.authorization);
   if(req.url==='/v1/delivery/saved-pdf-test'){
    if(!config.savedPdfEmailTest)throw fail(503,'Internal PDF email testing is not connected.');
    if(req.headers['content-type']!=='application/pdf'||req.headers['x-cylinderiq-confirmation']!=='SEND INTERNAL SAMPLE PDF')
     throw fail(415,'An explicitly confirmed sample PDF is required.');
    if(Number(req.headers['content-length'])>MAX_OUTLOOK_REPORT_PDF_BYTES)throw fail(413,'Attachment too large.');
    const pdf=await readBytes(req,MAX_OUTLOOK_REPORT_PDF_BYTES);
    return reply(200,await emailSavedSample({e2:req.headers['x-cylinderiq-e2'],kind:req.headers['x-cylinderiq-kind'],
      revision:Number(req.headers['x-cylinderiq-revision']),receiptId:req.headers['x-cylinderiq-receipt'],pdf}));
   }
   if(req.url==='/v1/delivery/report'){
    if(!config.production)throw fail(503,'Live report delivery is not connected.');
    if(req.headers['content-type']!=='application/pdf'||req.headers['x-cylinderiq-confirmation']!=='SEND INTERNAL REPORT')throw fail(415,'An explicitly confirmed inspection PDF is required.');
    if(Number(req.headers['content-length'])>MAX_OUTLOOK_REPORT_PDF_BYTES)throw fail(413,'Attachment too large.');
    const pdf=await readBytes(req,MAX_OUTLOOK_REPORT_PDF_BYTES);
    return reply(200,await submitProduction({e2:req.headers['x-cylinderiq-e2'],kind:req.headers['x-cylinderiq-kind'],
      revision:Number(req.headers['x-cylinderiq-revision']),matchedItem:req.headers['x-cylinderiq-matched-item'],
      receiptId:req.headers['x-cylinderiq-receipt'],pdf}));
   }
   if(!String(req.headers['content-type']).startsWith('application/json'))throw fail(415,'JSON required.');
   if(pilotAdvisory){
    if(req.headers['x-cylinderiq-division']!=='clhm')throw fail(403,'The advisory pilot is for verified CLHM staff only.');
    divisionScope(req.headers,who);
   }
   const payload=await readBytes(req,pilotAdvisory?2048:3_000_000);
   let input;try{input=JSON.parse(payload)}catch{throw fail(400,'Invalid JSON.')}
   if(!input||Array.isArray(input)||typeof input!=='object')throw fail(400,'Invalid request.');
   if(req.url==='/v1/job/context'){
    const scoped=divisionScope(req.headers,who);
    return reply(200,await (config.mondayOAuth?oauthContext(input.e2,who.oid,scoped):lookupContext(input.e2)));
   }
   if(req.url==='/v1/job/lookup'){const j=await job(input.e2);return reply(200,{e2:input.e2,id:j.id,title:j.title})}
   if(req.url==='/v1/advisory')return reply(200,await advisory(input));
   if(req.url==='/v1/history/read')return reply(200,await lookupHistory(input));
   if(req.url.startsWith('/v1/roster/'))return reply(200,await manageRoster(input,who,req.url.endsWith('/update')));
   return reply(200,await submitTest(input,who));
  }catch(e){return reply(e.status??502,{error:e.status?e.message:'The integration could not verify this operation.'})}
 }
 return {handle,job,fileTest,draftMail,sendInternalTest,submitTest,submitProduction,emailSavedSample,manageRoster,lookupHistory,auth};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const app=service(settings(process.env));
 const bind=process.env.CYLINDERIQ_BIND==='0.0.0.0'?'0.0.0.0':'127.0.0.1';
 http.createServer({requestTimeout:90_000,headersTimeout:15_000},app.handle).listen(Number(process.env.PORT||8080),bind);
}
