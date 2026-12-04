import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createMondayOAuth } from './monday-oauth.mjs';

function setup(verifyIdentity = async () => true) {
 const states=new Map(), grants=new Map(), locks=new Map(), calls=[];
 let fail=false;
 const when={now:10000}, store={
  async createState(a,b){states.set(a,b);},
  async takeState(a){const value=states.get(a);states.delete(a);return value;},
  async withGrant(key,fn){
   const pending=locks.get(key)??Promise.resolve();
   const op=pending.catch(()=>{}).then(()=>fn({get:async()=>grants.get(key),save:async x=>{grants.set(key,x);}}));
   locks.set(key,op);
   try{return await op;}finally{if(locks.get(key)===op)locks.delete(key);}
  }
 };
 const service=createMondayOAuth({clientId:'app',clientSecret:'server-only',
   redirectUri:'https://inspection.example/v1/monday/oauth/callback',subdomain:'clmw-team',
   store,verifyIdentity,now:()=>when.now,fetcher:async (url, req)=>{
    const body=JSON.parse(req.body);calls.push({url,body});
    if(fail)throw Error('network');
    return new Response(JSON.stringify({access_token:'access'+calls.length,refresh_token:'refresh'+calls.length,
      token_type:'Bearer',expires_in:3600,...(body.grant_type==='authorization_code'?{scope:'boards:read'}:{})}));
   }
 });
 async function params(subject){const link=new URL(await service.begin(subject));return {
   link, query:new URLSearchParams({iss:'https://auth.monday.com',state:link.searchParams.get('state'),code:'code-test',status:'success'})
 };}
 return {service,when,calls,grants,params,fail:()=>{fail=true;}};
}
test('scoped PKCE exchange, one-use state, no credential in browser, per-user grant',async ()=>{
 const {service,calls,params}=setup();const {link,query}=await params('dion');
 assert.equal(link.searchParams.get('scope'),'boards:read');
 assert.equal(link.searchParams.get('subdomain'),'clmw-team');
 assert.ok(!link.href.includes('server-only'));
 await service.callback(query);
 assert.equal(calls[0].url,'https://auth.monday.com/oauth_ms/oauth/token');
 assert.equal(link.searchParams.get('code_challenge'),createHash('sha256').update(calls[0].body.code_verifier).digest('base64url'));
 assert.equal(await service.accessToken('dion'),'access1');
 await assert.rejects(()=>service.accessToken('other'),/reauthorize/);
 await assert.rejects(()=>service.callback(query),/rejected/);
 assert.equal(calls.length,1);
});
test('expired state, duplicate fields and wrong issuer do not exchange',async ()=>{
 const {service,when,calls,params}=setup();const {query}=await params('dion');
 query.set('iss','https://example.com');await assert.rejects(()=>service.callback(query),/rejected/);
 query.set('iss','https://auth.monday.com');query.append('code','duplicate');await assert.rejects(()=>service.callback(query),/rejected/);
 query.set('code','test');when.now+=600001;await assert.rejects(()=>service.callback(query),/rejected/);assert.equal(calls.length,0);
});
test('expired concurrent access refreshes once, persists rotated token; uncertain refresh never replays',async ()=>{
 const {service,when,calls,params,fail,grants}=setup();
 await service.callback((await params('dion')).query);
 when.now+=3600001;
 assert.deepEqual(await Promise.all([service.accessToken('dion'),service.accessToken('dion')]),['access2','access2']);
 assert.equal(grants.get('dion').refreshToken,'refresh2');
 assert.equal(calls[1].body.refresh_token,'refresh1');
 fail();when.now+=3600001;
 await assert.rejects(()=>service.accessToken('dion'),/unconfirmed/);
 await assert.rejects(()=>service.accessToken('dion'),/reauthorize/);
 assert.equal(calls.length,3);
});

test('an unverified or wrong Monday identity never receives a saved grant',async ()=>{
 const {service,params,grants}=setup(async ()=>false);
 await assert.rejects(async ()=>service.callback((await params('dion')).query),/identity_mismatch/);
 assert.equal(grants.size,0);
});
