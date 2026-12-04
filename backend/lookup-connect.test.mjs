import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {Readable} from 'node:stream';
import {service,settings} from './server.mjs';
const tenant='11111111-1111-1111-1111-111111111111';
const audience='22222222-2222-2222-2222-222222222222';
const mobile='33333333-3333-3333-3333-333333333333';
const approved='44444444-4444-4444-4444-444444444444';
const env={CYLINDERIQ_MODE:'lookup',ENTRA_TENANT_ID:tenant,ENTRA_API_CLIENT_ID:audience,ENTRA_MOBILE_CLIENT_ID:mobile,
 PILOT_USER_OBJECT_IDS:approved,MONDAY_WORKSPACE_ORIGIN:'https://example-team.monday.com',MONDAY_PILOT_BOARD_ID:'100',
 MONDAY_PILOT_E2:'12345',MONDAY_E2_COLUMN_ID:'e2',MONDAY_FILES_COLUMN_ID:'files',MONDAY_API_VERSION:'2026-10',
 MONDAY_API_TOKEN:'mock-only',MONDAY_READ_BOARD_MAP:'[{"id":"100","e2":"e2","arrival":"received"}]'};
assert.equal(settings(env).lookupOnly,true);
assert.throws(()=>settings({...env,ENABLE_INTERNAL_TEST_MAIL:'true'}),/disabled for read-only/);
assert.throws(()=>settings({...env,PILOT_ENABLE_AI:'true'}),/disabled for read-only/);
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const issuer='https://login.microsoftonline.com/'+tenant+'/v2.0';
const compact=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
function bearer(changes={}){
 const now=Math.floor(Date.now()/1000);
 const payload={iss:issuer,tid:tenant,aud:audience,azp:mobile,oid:approved,scp:'access_as_user',nbf:now-60,exp:now+360,...changes};
 const msg=compact({alg:'RS256',kid:'mock-entra'})+'.'+compact(payload);
 return 'Bearer '+msg+'.'+sign('RSA-SHA256',Buffer.from(msg),privateKey).toString('base64url');
}
let calls=0;
const app=service(settings(env),async(url,options)=>{
 if(url.endsWith('/discovery/v2.0/keys'))return Response.json({keys:[{...publicKey.export({format:'jwk'}),kid:'mock-entra',use:'sig'}]});
 assert.equal(url,'https://api.monday.com/v2');
 assert.equal(options.headers.Authorization,'mock-only');
 const {query,variables}=JSON.parse(options.body);
 assert.ok(query.trim().startsWith('query'));
 assert.deepEqual(variables.value,['12345']);
 ++calls;
 return Response.json({data:{boards:[{id:'100',items_page:{cursor:null,items:[{
  id:'101',state:'active',name:'Test bucket cylinder',board:{id:'100'},column_values:[
   {id:'e2',type:'text',text:'12345',value:'"12345"'},
   {id:'received',type:'date',text:'2026-12-04',value:'{"date":"2026-12-04"}'}
  ]
 }]}}]}});
});
async function invoke(url, auth){
 const req=Readable.from([Buffer.from('{"e2":"12345"}')]);
 req.method='POST';req.url=url;req.headers={'content-type':'application/json',authorization:auth};
 const res={setHeader(){},end(payload){this.value=JSON.parse(payload)}};
 await app.handle(req,res);return [res.statusCode,res.value];
}
assert.equal((await invoke('/v1/job/context',''))[0],401);
assert.equal((await invoke('/v1/job/context',bearer({oid:tenant})))[0],403);
assert.equal((await invoke('/v1/job/context',bearer({aud:tenant})))[0],403);
for(const path of ['/v1/delivery/report','/v1/delivery/test','/v1/roster/update','/v1/advisory']){
 assert.equal((await invoke(path,bearer()))[0],404);
}
assert.equal(calls,0);
const [code,ok]=await invoke('/v1/job/context',bearer());
assert.equal(code,200);
assert.equal(ok.records[0].arrivalDate,'2026-12-04');
assert.equal(ok.records[0].cylinderType,'bucket');
assert.equal(calls,1);
console.log('PASS: Entra-signed approved tester can query exact E2; wrong identity and write/email endpoints blocked.');

const {createStaffAccess}=await import('./staff-access.mjs');
let allowed=[];
const staffAccess=createStaffAccess({owners:[approved],eligible:[{oid:approved,name:'Owner'},{oid:tenant,name:'Employee'}],
 store:{read:async()=>allowed,change:async action=>(allowed=action(allowed))}});
let consented=false,subjectByStart,lookupAuth;
const appWithOAuth=service(settings({...env,MONDAY_API_TOKEN:undefined},{staffAccess,mondayOAuth:{
 async begin(oid){subjectByStart=oid;return 'https://auth.monday.com/oauth2/authorize?mock=true'},
 async callback(query){assert.equal(query.get('code'),'fixture');consented=true},
 async accessToken(oid){assert.ok(['44444444-4444-4444-4444-444444444444',tenant].includes(oid));if(!consented)
   throw Object.assign(Error('Mock requires consent'),{code:'monday_reauthorize'});return 'scoped-footprint'}
}}),async(url,opts)=>{
 if(url.endsWith('/discovery/v2.0/keys'))return Response.json({keys:[{...publicKey.export({format:'jwk'}),kid:'mock-entra',use:'sig'}]});
 lookupAuth=opts.headers.Authorization;return Response.json({data:{boards:[{id:'100',items_page:{cursor:null,items:[]}}]}});
});
async function oauthRequest(path,{method='POST',token=bearer(),body='{"e2":"12345"}'}={}){
 const req=Readable.from([Buffer.from(body)]);
 req.method=method;req.url=path;req.headers={'content-type':'application/json',authorization:token};
 const res={headers:{},setHeader(k,v){this.headers[k]=v},end(payload){this.value=payload?JSON.parse(payload):null}};
 await appWithOAuth.handle(req,res);return res;
}
assert.equal((await oauthRequest('/v1/monday/oauth/start',{token:''})).statusCode,401);
assert.equal((await oauthRequest('/v1/job/context')).statusCode,428);
assert.equal((await oauthRequest('/v1/monday/oauth/start')).value.url,'https://auth.monday.com/oauth2/authorize?mock=true');
assert.equal(subjectByStart,approved);
const cb=await oauthRequest('/v1/monday/oauth/callback?code=fixture',{method:'GET',token:''});
assert.equal(cb.statusCode,303);
assert.equal(cb.headers.Location,'cylinderiq-clhm-auth://oauth/monday-complete');
assert.equal((await oauthRequest('/v1/job/context')).statusCode,200);
assert.equal(lookupAuth,'Bearer scoped-footprint');
assert.equal((await oauthRequest('/v1/job/context',{token:bearer({oid:tenant})})).statusCode,403);
assert.equal((await oauthRequest('/v1/staff/access/set',{body:JSON.stringify({oid:tenant,enabled:true})})).statusCode,200);
assert.equal((await oauthRequest('/v1/job/context',{token:bearer({oid:tenant})})).statusCode,200);
assert.equal((await oauthRequest('/v1/staff/access/list',{token:bearer({oid:tenant})})).statusCode,403);
assert.equal((await oauthRequest('/v1/staff/access/set',{body:JSON.stringify({oid:approved,enabled:false})})).statusCode,409);
assert.equal((await oauthRequest('/v1/staff/access/set',{body:JSON.stringify({oid:tenant,enabled:false})})).statusCode,200);
assert.equal((await oauthRequest('/v1/job/context',{token:bearer({oid:tenant})})).statusCode,403);
for(const path of ['/v1/delivery/report','/v1/delivery/test','/v1/roster/update','/v1/advisory'])
 assert.equal((await oauthRequest(path)).statusCode,404);
console.log('PASS: work identity -> OAuth connect -> scoped lookup and owner-only staff access; writes stay off.');
