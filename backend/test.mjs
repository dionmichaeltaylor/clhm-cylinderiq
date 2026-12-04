import assert from 'node:assert/strict';
import http from 'node:http';
import { service, settings } from './server.mjs';
const cfg={tenant:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',client:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',mobile:'cccccccc-cccc-cccc-cccc-cccccccccccc',principals:['dddddddd-dddd-dddd-dddd-dddddddddddd'],board:'100',job:'00000',e2Column:'e2',fileColumn:'files',monday:'dummy-only',version:'2026-10',mailTo:['test@clmw.ca','sample@clmw.ca','example@clmw.ca','qa@clmw.ca']};
const sample={e2:'00000',kind:'assembly',receiptId:'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',confirmation:'FILE TEST ONLY',pdfBase64:Buffer.from('%PDF-1.5\nfictional\n%%EOF').toString('base64')};
let files=[], uploads=0, ambiguous=false, outbound=0;
const fake=async (url,opt)=>{
 if(url==='https://api.monday.com/v2'){const item={id:'101',name:'Example test job',state:'active',board:{id:'100'},column_values:[{id:'e2',text:'00000'},{id:'files',type:'file',value:JSON.stringify({files})}]}; return Response.json({data:{items_page_by_column_values:{cursor:null,items:ambiguous?[item,item]:[item]}}})}
 if(url==='https://api.monday.com/v2/file'){uploads++;const file=opt.body.get('pdf');assert.ok(file.name.startsWith('TEST-CylinderIQ-'));files.push({name:file.name,assetId:102});return Response.json({data:{add_file_to_column:{id:'102',name:file.name}}})}
 if(url.endsWith('/token'))return Response.json({access_token:'fake'});
 if(url.endsWith('/sendMail')){outbound++;const v=JSON.parse(opt.body);assert.equal(v.message.toRecipients.length,4);assert.equal(v.message.toRecipients[0].emailAddress.address,'test@clmw.ca');assert.equal(v.message.attachments.length,1);return new Response(null,{status:202})}
 throw Error('Unexpected external endpoint');
};
const app=service(cfg,fake);
assert.throws(()=>settings({}),/incomplete/);
await assert.rejects(app.auth(''),e=>e.status===401);
await assert.rejects(app.fileTest({...sample,e2:'99999'}),e=>e.status===400);
ambiguous=true; await assert.rejects(app.fileTest(sample),e=>e.status===409);ambiguous=false;
assert.equal((await app.fileTest(sample)).status,'filed');
assert.equal((await app.fileTest(sample)).status,'already-filed');
assert.equal(uploads,1);
const u={oid:'demo'};
await assert.rejects(app.sendInternalTest(sample,u),e=>e.status===503);
const sender=service({...cfg,sender:'inspections@clmw.ca',sendEnabled:true,mailClient:'ffffffff-ffff-ffff-ffff-ffffffffffff',mailSecret:'dummy-only'},fake);
await assert.rejects(sender.sendInternalTest(sample,u),e=>e.status===400);
const email={...sample,confirmation:'SEND INTERNAL TEST'};
assert.equal((await sender.sendInternalTest(email,u)).status,'accepted-by-outlook');
assert.equal((await sender.sendInternalTest(email,u)).status,'accepted-by-outlook');
assert.equal(outbound,1);
console.log('PASS: auth/config defaults, exact matches, Files receipts, retries, guarded fixed-recipient app-mailbox pilot.');

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const journal=await mkdtemp(join(tmpdir(),'cylinderiq-pilot-'));
try{
 const enabled={...cfg,journal,sender:'inspections@clmw.ca',sendEnabled:true,mailClient:'ffffffff-ffff-ffff-ffff-ffffffffffff',mailSecret:'dummy-only'};
 const payload={e2:cfg.job,confirmation:'RUN INTERNAL TEST',receiptId:'10000000-0000-4000-8000-000000000001',pdfBase64:'untrusted ignored',recipients:['customer@example.com']};
 const before=[uploads,outbound];
 await assert.rejects(service({...enabled,mailTo:['customer@example.com']},fake).submitTest(payload,u),e=>e.status===503);
 await assert.rejects(service(enabled,fake).submitTest({...payload,e2:'12345'},u),e=>e.status===400);
 const result=await service(enabled,fake).submitTest(payload,u);
 assert.equal(result.monday.status,'filed');
 assert.equal(result.email.status,'accepted-by-outlook');
 assert.deepEqual(await service(enabled,fake).submitTest(payload,{oid:'another authorized tester'}),result);
 assert.deepEqual([uploads,outbound],before.map(x=>x+1));
 const broken=async (url,opt)=>{if(url.endsWith('/sendMail'))throw Error('Timeout after write');return fake(url,opt)};
 const second={...payload,receiptId:'10000000-0000-4000-8000-000000000002'};
 assert.equal((await service(enabled,broken).submitTest(second,u)).email.status,'verify-before-retry');
 assert.equal((await service(enabled,fake).submitTest(second,u)).email.status,'verify-before-retry');
 assert.equal(outbound,before[1]+1);
 const rosterApp=service({...enabled,enforceRoster:true,mailTo:['dtaylor@clmw.ca'],rosterAdmins:['demo'],verifiedExtraStaff:['verifiedstaff@clmw.ca']},fake);
 await assert.rejects(rosterApp.manageRoster({}, {oid:'outsider'},false),e=>e.status===403);
 const initial=await rosterApp.manageRoster({},u,false);
 assert.ok(initial.allowed.includes('verifiedstaff@clmw.ca'));
 await assert.rejects(rosterApp.manageRoster({selected:['customer@clmw.ca'],version:initial.version},u,true),e=>e.status===400);
 await assert.rejects(rosterApp.manageRoster({selected:['customer@example.com'],version:initial.version},u,true),e=>e.status===400);
 const saved=await rosterApp.manageRoster({selected:['verifiedstaff@clmw.ca'],version:initial.version},u,true);
 assert.deepEqual((await rosterApp.manageRoster({},u,false)).selected,['verifiedstaff@clmw.ca']);
 await assert.rejects(rosterApp.manageRoster({selected:['dtaylor@clmw.ca'],version:initial.version},u,true),e=>e.status===409);
 assert.notEqual(saved.version,initial.version);
 console.log('PASS: one-action fixture delivery, customer exclusion, independent results, durable no-replay after restart or ambiguous mail.');
}finally{await rm(journal,{recursive:true,force:true})}

const otherE2='12345';
const forPicker=async (url,opt)=>{
 if(url==='https://api.monday.com/v2'){
   const q=JSON.parse(opt.body);
   assert.equal(q.variables.columns[0].column_values[0],otherE2);
   return Response.json({data:{items_page_by_column_values:{cursor:null,items:[{id:'543',name:'Another approved internal job',state:'active',board:{id:'100'},column_values:[{id:'e2',text:otherE2},{id:'files',type:'file',value:null}]}]}}});
 }
 throw Error('Unexpected request');
};
assert.equal((await service({...cfg,boardPicker:true},forPicker).job(otherE2)).id,'543');
await assert.rejects(service({...cfg,boardPicker:true},forPicker).job('invalid'),e=>e.status===404);
await assert.rejects(service(cfg,forPicker).job(otherE2),e=>e.status===404);
console.log('PASS: picker honors verified board, exact E2 and disabled default.');

const historyDir=await mkdtemp(join(tmpdir(),'cylinderiq-history-'));
try{
 const {writeFile}=await import('node:fs/promises');
 const historyPath=join(historyDir,'verified.json');
 await writeFile(historyPath,JSON.stringify([{from:'GoCanvas',e2:'00000',previousE2:'12345',serial:'DEMO-A9X',assetId:'456',flags:['rod scoring','unreviewed claim']}]));
 const historyConfig={...cfg,historyPath,mondayOrigin:'https://example-team.monday.com'};
 const historyProvider=async (url,opt)=>{
  if(url.includes('monday.com')){
   const [e2]=JSON.parse(opt.body).variables.columns[0].column_values;
   const previous=e2==='12345';
   return Response.json({data:{items_page_by_column_values:{cursor:null,items:[{id:previous?'777':'999',name:'Fictional cylinder',state:'active',board:{id:'100'},column_values:[{id:'e2',text:e2},{id:'files',type:'file',value:JSON.stringify({files:previous?[{assetId:456,name:'Sample-GoCanvas.pdf'}]:[]})}]}]}}});
  }
  throw Error('unexpected provider');
 };
 const history=service(historyConfig,historyProvider);
 const args={e2:'00000',previousE2:'12345',serial:'demo-a9x'};
 assert.deepEqual((await history.lookupHistory(args)).flags,['rod scoring']);
 await assert.rejects(history.lookupHistory({...args,serial:'not-the-same'}),e=>e.status===404);
 await assert.rejects(service({...historyConfig,mondayOrigin:'https://example.com'},historyProvider).lookupHistory(args),e=>e.status===503);
 console.log('PASS: history requires a verified exact serial, prior Files PDF and tenant link.');
}finally{await rm(historyDir,{recursive:true,force:true})}

const reportDir=await mkdtemp(join(tmpdir(),'cylinderiq-report-test-'));
try {
 const report={e2:'12345',matchedItem:'543',kind:'disassembly',revision:1,receiptId:'c1000000-0000-4000-8000-100000000001',pdf:Buffer.from('%PDF-1.4\nTest only\n%%EOF\n')};
 const options={...cfg,job:'12345',journal:reportDir,outlookReport:{sender:'inspections@clmw.ca'},production:true};
 await assert.rejects(service({...options,production:false},forPicker).submitProduction(report),e=>e.status===503);
 await assert.rejects(service(options,forPicker).submitProduction({...report,e2:'00000'}),e=>e.status===400);
 await assert.rejects(service(options,forPicker).submitProduction({...report,matchedItem:'100'}),e=>e.status===409);
 await assert.rejects(service(options,forPicker).submitProduction({...report,pdf:Buffer.alloc(4)}),e=>e.status===400);
 console.log('PASS: production disabled by default, rejects fixture job, changed item, and invalid PDF.');
} finally { await rm(reportDir,{recursive:true,force:true}) }
