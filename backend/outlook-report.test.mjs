import assert from 'node:assert/strict';
import {service} from './server.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import { fixturePdf } from './gmail-pilot.mjs';
import { MAX_OUTLOOK_REPORT_PDF_BYTES, outlookReportConfig, sendOutlookReport } from './outlook-report.mjs';

const e2 = '59024';
const receiptId = '64a91980-a405-4629-90da-6e7937cfe6ed';
const recipients = ['dtaylor@clmw.ca', 'rbortanog@clmw.ca', 'klee@clmw.ca', 'mwalsh@clmw.ca'];
const env = {
  ENABLE_OUTLOOK_REPORT_MAIL: 'true',
  ENTRA_TENANT_ID: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  OUTLOOK_REPORT_CLIENT_ID: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  OUTLOOK_REPORT_CLIENT_SECRET: 'example-not-a-secret',
  OUTLOOK_REPORT_MAILBOX: 'inspections@clmw.ca',
};
const config = outlookReportConfig(env);
const small = Buffer.from(fixturePdf(e2,receiptId),'base64');
function paddedPdf(targetBytes) {
  const index = small.lastIndexOf('startxref');
  return Buffer.concat([small.subarray(0, index), Buffer.concat([Buffer.from('%'), Buffer.alloc(targetBytes - small.length - 2, ' '), Buffer.from('\n')]), small.subarray(index)]);
}
const large = paddedPdf(12 * 1024 * 1024);
const baseInput = { e2, receiptId, kind: 'assembly', revision: 2, recipients, pdf: small };
const graph = 'https://graph.microsoft.com/v1.0/users/' + encodeURIComponent(config.mailbox) + '/messages';
const draft = graph + '/DRAFT001';
const sessionUrl = "https://outlook.office.com/api/v2.0/Users('holder')/Messages('DRAFT001')/AttachmentSessions('SESSION001')?authtoken=opaque";
const location = "https://outlook.office.com/api/v2.0/Users('holder')/Messages('DRAFT001')/Attachments('ATTACHMENT001')";
const name = 'CylinderIQ-59024-assembly-r2.pdf';
const token = 'https://login.microsoftonline.com/' + config.tenant + '/oauth2/v2.0/token';

function makeFake(pdf, flags = {}) {
  const calls = [];
  const expectedName = flags.sampleEmail ? 'TEST-CylinderIQ-91001-01-assembly-r2.pdf' : name;
  let requestMessage, nextOffset = 0, uploaded = false;
  const request = async (url, opt) => {
    calls.push({url, method:opt.method});
    assert.equal(opt.redirect, 'error');
    if (url === token) {
      assert.equal(opt.body.get('grant_type'), 'client_credentials');
      assert.equal(opt.body.get('scope'), 'https://graph.microsoft.com/.default');
      return Response.json({access_token:'mock-token',token_type:'Bearer'});
    }
    if (url === sessionUrl) {
      assert.equal(opt.method,'PUT');
      assert.equal(opt.headers.Authorization, undefined);
      assert.equal(opt.headers['Content-Type'], 'application/octet-stream');
      assert.equal(Number(opt.headers['Content-Length']),opt.body.length);
      const end = nextOffset + opt.body.length;
      assert.ok(opt.body.length < 4 * 1024 * 1024);
      assert.deepEqual(opt.body,pdf.subarray(nextOffset,end));
      assert.equal(opt.headers['Content-Range'],`bytes ${nextOffset}-${end-1}/${pdf.length}`);
      nextOffset = end;
      if (nextOffset === pdf.length) {
        uploaded = true;
        return new Response(null,{status:201,headers:{Location: flags.badLocation ? 'https://unapproved.invalid/file' : location}});
      }
      return Response.json({ NextExpectedRanges: [String(flags.wrongRange ? 1 : nextOffset)] });
    }
    assert.equal(opt.headers.Authorization,'Bearer mock-token');
    assert.equal(opt.headers.Prefer,'IdType="ImmutableId"');
    if (url === graph) {
      requestMessage = JSON.parse(opt.body);
      assert.match(requestMessage.subject,new RegExp(receiptId));
      if(flags.sampleEmail) assert.match(requestMessage.subject,/^\[TEST\]/);
      assert.deepEqual(requestMessage.toRecipients,recipients.map(address=>({emailAddress:{address}})));
      assert.deepEqual(requestMessage.bccRecipients,[]);
      assert.deepEqual(requestMessage.ccRecipients,[]);
      return Response.json({id:'DRAFT001',isDraft:true},{status:201});
    }
    if (url === draft+'/attachments') {
      assert.equal(opt.method,'POST');
      const att = JSON.parse(opt.body);
      assert.equal(att.name,expectedName);
      assert.equal(att.contentType,'application/pdf');
      assert.deepEqual(Buffer.from(att.contentBytes,'base64'),pdf);
      uploaded = true;
      return Response.json({id:'ATTACHMENT001'},{status:201});
    }
    if (url === draft+'/attachments/createUploadSession') {
      assert.equal(opt.method,'POST');
      assert.deepEqual(JSON.parse(opt.body),{AttachmentItem:{attachmentType:'file',name,size:pdf.length,contentType:'application/pdf',isInline:false}});
      return Response.json({uploadUrl:flags.badUpload ? 'https://outlook.office.com.evil.invalid/api/secret' : sessionUrl,
        expirationDateTime: new Date(Date.now() + (flags.expired ? -60_000 : 600_000)).toISOString(), nextExpectedRanges:['0-']},{status:201});
    }
    if (url.startsWith(draft+'?$select=')) {
      assert.equal(opt.method,'GET');
      assert.ok(uploaded);
      return Response.json({...requestMessage,id:'DRAFT001',isDraft:true,hasAttachments:true,
        bccRecipients: flags.changedRecipients ? [{emailAddress:{address:'outsider@example.org'}}] : []});
    }
    if (url.startsWith(draft+'/attachments?$select=')) {
      assert.equal(opt.method,'GET');
      assert.ok(uploaded);
      return Response.json({value:[{id:'ATTACHMENT001',name:expectedName,contentType:'application/pdf',size:pdf.length - (flags.wrongSize ? 1:0),isInline:false}]});
    }
    if (url === draft+'/send') {
      assert.equal(opt.method,'POST');
      assert.ok(uploaded);
      if (flags.ambiguousSend) throw new Error('response dropped after possible send');
      return new Response(null,{status:202});
    }
    throw new Error('Unexpected endpoint');
  };
  return {request,calls};
}

assert.equal(outlookReportConfig({}),null);
assert.throws(()=>outlookReportConfig({...env,OUTLOOK_REPORT_MAILBOX:'dtaylor@clmw.ca'}),{status:503});
assert.throws(()=>outlookReportConfig({...env,OUTLOOK_REPORT_MAILBOX:'approved@outside.example'}),{status:503});
assert.throws(()=>outlookReportConfig({...env,OUTLOOK_REPORT_CLIENT_SECRET:'foo\n'}),{status:503});
assert.throws(()=>outlookReportConfig({...env,ENTRA_API_CLIENT_ID:env.OUTLOOK_REPORT_CLIENT_ID}),{status:503});

for (const pdf of [small, paddedPdf(3*1024*1024-1), paddedPdf(3*1024*1024), large]) {
  const f=makeFake(pdf);
  const r=await sendOutlookReport(config,{...baseInput,pdf},f.request);
  assert.deepEqual(r,{status:'accepted-by-outlook',recipientCount:4,receiptId,providerDraftId:'DRAFT001'});
  const expectedPuts = pdf.length < 3*1024*1024 ? 0 : Math.ceil(pdf.length/(8*320*1024));
  assert.equal(f.calls.filter(v=>v.method==='PUT').length,expectedPuts);
  assert.equal(f.calls.filter(v=>v.url===draft+'/send').length,1);
}
for (const flag of ['badUpload','badLocation','expired','wrongRange','changedRecipients','wrongSize']) {
  const f=makeFake(large,{[flag]:true});
  await assert.rejects(sendOutlookReport(config,{...baseInput,pdf:large},f.request), {status:502,draftId:'DRAFT001'});
  assert.equal(f.calls.some(v=>v.url===draft+'/send'),false,flag);
  assert.equal(f.calls.some(v=>v.url.includes('.invalid')),false,flag);
}
const ambiguous=makeFake(small,{ambiguousSend:true});
await assert.rejects(sendOutlookReport(config,baseInput,ambiguous.request),{status:502,stage:'send',draftId:'DRAFT001',message:/Check the shared mailbox Sent/});
assert.equal(ambiguous.calls.filter(v=>v.url===draft+'/send').length,1);
const noNetwork=async()=>{ throw new Error('Unexpected network'); };
for (const changes of [
  {pdf:paddedPdf(MAX_OUTLOOK_REPORT_PDF_BYTES+1)}, {pdf:small.toString('base64')}, {pdf:Buffer.alloc(256)},
  {revision:'2'}, {kind:'unapproved'}, {e2:'59024\n'}, {receiptId:'some-id'},
  {recipients:['unvetted@clmw.ca']}, {recipients:['outsider@example.org'], verifiedExtraStaff:['outsider@example.org']},
  {recipients:[]}, {recipients:[...recipients, recipients[0]]},
]) await assert.rejects(sendOutlookReport(config,{...baseInput,...changes},noNetwork),{status:400});

console.log('PASS: Outlook scoped transport, small and 12 MiB paths, exact draft verification, no bearer on upload host, external recipient and redirect guards, and one-attempt send.');

const journal = await mkdtemp(join(tmpdir(),'clhm-saved-email-'));
try {
 const flags={sampleEmail:true};
 const f=makeFake(small,flags);
 const data={...baseInput,e2:'91001-01',recipients:['unapproved@clmw.ca','client@example.org']};
 const options={savedPdfEmailTest:true,outlookReport:config,journal,mailTo:['unapproved@clmw.ca']};
 const a=service(options,f.request);
 await assert.rejects(service({...options,savedPdfEmailTest:false},f.request).emailSavedSample(data),{status:503});
 await assert.rejects(a.emailSavedSample({...data,e2:'59024'}),{status:400});
 assert.equal(f.calls.length,0);
 assert.deepEqual(await a.emailSavedSample(data),{receiptId,email:{status:'accepted-by-outlook'}});
 assert.deepEqual(await service(options,f.request).emailSavedSample(data),{receiptId,email:{status:'accepted-by-outlook'}});
 const other='0f728d6c-3975-4c61-8c23-9c7f14571241';
 assert.deepEqual(await service(options,f.request).emailSavedSample({...data,receiptId:other}),{receiptId:other,email:{status:'accepted-by-outlook'}});
 await assert.rejects(a.emailSavedSample({...data,revision:3}),{status:409});
 assert.equal(f.calls.filter(v=>v.url===draft+'/send').length,1);
 assert.equal(f.calls.some(v=>v.url.includes('monday.com')),false);
 console.log('PASS: archived PDF test, exact fixed CLMW recipients despite attempted overrides, production-job rejection, and no Monday/double send.');
} finally { await rm(journal,{recursive:true,force:true}); }
