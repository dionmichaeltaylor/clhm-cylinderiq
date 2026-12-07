import assert from 'node:assert/strict';
import { fixturePdf, CLHM_GMAIL_SENDER, GMAIL_SEND_SCOPE, gmailPilotConfig, sendGmailPilotTest } from './gmail-pilot.mjs';

const sender = CLHM_GMAIL_SENDER;
const testEnv = {
  ENABLE_GMAIL_PILOT_MAIL: 'true',
  GMAIL_PILOT_SENDER: sender,
  GMAIL_PILOT_CLIENT_ID: 'mock-client-id',
  GMAIL_PILOT_CLIENT_SECRET: 'mock-client-secret',
  GMAIL_PILOT_REFRESH_TOKEN: 'mock-refresh-token',
};
const approved = ['dtaylor@clmw.ca', 'rbortanog@clmw.ca', 'klee@clmw.ca', 'mwalsh@clmw.ca'];
const input = { e2: '59024', receiptId: 'D040B279-5993-4E24-8AC5-1432D1CB9A11', recipients: approved };
assert.equal(gmailPilotConfig({}), null);
assert.equal(gmailPilotConfig({ ...testEnv, ENABLE_GMAIL_PILOT_MAIL: 'false' }), null);
assert.throws(() => gmailPilotConfig({ ...testEnv, GMAIL_PILOT_REFRESH_TOKEN: '' }), /OAuth setup/);
assert.throws(() => gmailPilotConfig({ ...testEnv, GMAIL_PILOT_REFRESH_TOKEN: 'test\n' }), /OAuth setup/);
assert.throws(() => gmailPilotConfig({ ...testEnv, GMAIL_PILOT_SENDER: 'd.ionmichaeltaylor@gmail.com' }), /dedicated account/);
assert.throws(() => gmailPilotConfig({ ...testEnv, GMAIL_PILOT_SENDER: 'cylinderiq.pilot.sample+alias@gmail.com' }), /dedicated account/);
const config = gmailPilotConfig(testEnv);
assert.equal(config.sender, 'clmwglobal@gmail.com');
assert.equal(gmailPilotConfig({...testEnv,GMAIL_PILOT_SENDER:undefined}).sender, sender);
assert.throws(() => gmailPilotConfig({...testEnv,GMAIL_PILOT_SENDER:'another.workspace@gmail.com'}), /approved dedicated account/);
const events = [];
const tokenOk = () => Response.json({ access_token: 'mock-access-token', token_type: 'Bearer', scope: GMAIL_SEND_SCOPE });

function fakeRequest(expectedRecipients, expectedE2 = input.e2) {
  return async (url, options) => {
    assert.equal(options.redirect, 'error');
    assert.equal(options.method, 'POST');
    events.push(url);
    if (url === 'https://oauth2.googleapis.com/token') {
      assert.equal(options.body.get('grant_type'), 'refresh_token');
      assert.equal(options.body.get('refresh_token'), testEnv.GMAIL_PILOT_REFRESH_TOKEN);
      return tokenOk();
    }
    assert.equal(url, 'https://gmail.googleapis.com/gmail/v1/users/' + encodeURIComponent(sender) + '/messages/send');
    assert.equal(options.headers.Authorization, 'Bearer mock-access-token');
    const parsed = JSON.parse(options.body);
    assert.match(parsed.raw, /^[a-zA-Z0-9_-]+$/);
    const mime = Buffer.from(parsed.raw, 'base64url').toString('utf8');
    const headers = mime.split('\r\n\r\n', 1)[0].replace(/\r\n /g, ' ');
    assert.ok(headers.includes('From: CylinderIQ Test <' + sender + '>'));
    assert.ok(headers.includes('To: ' + expectedRecipients.join(', ')));
    assert.ok(headers.includes('Subject: TEST ONLY: CylinderIQ report delivery | E2 ' + expectedE2));
    assert.doesNotMatch(headers, /^Cc:|^Bcc:/mi);
    assert.doesNotMatch(mime, /private findings|attacker@example\.org|mock-refresh-token|mock-access-token/);
    const pdfBody = /Content-Disposition: attachment;[^\r\n]+\r\n\r\n([\sA-Za-z0-9+/=]+)\r\n--cylinderiq-test-/.exec(mime)?.[1];
    assert.equal(pdfBody?.replace(/\s/g, ''), fixturePdf(expectedE2, input.receiptId.toLowerCase()));
    return Response.json({ id: 'TEST_ACCEPTED_12345' });
  };
}

assert.deepEqual(await sendGmailPilotTest(config, { ...input, body: 'private findings', pdfBase64: 'private findings', bcc: ['attacker@example.org'] }, fakeRequest(approved)), {
  status: 'accepted-by-gmail',
  recipientCount: 4,
  receiptId: input.receiptId.toLowerCase(),
  providerMessageId: 'TEST_ACCEPTED_12345',
});
assert.equal(events.length, 2);
const bytes = Buffer.from(fixturePdf(input.e2, input.receiptId.toLowerCase()), 'base64').toString('ascii');
assert.match(bytes, /^%PDF-1\.4/);
assert.match(bytes, /CYLINDERIQ - INTERNAL DELIVERY TEST ONLY/);
assert.match(bytes, /No equipment inspected/);
const start = Number(/startxref\n(\d+)\n%%EOF/.exec(bytes)?.[1]);
assert.equal(bytes.slice(start, start + 4), 'xref');
assert.throws(() => fixturePdf('59024) Tj', input.receiptId), /Invalid Gmail pilot reference/);
assert.throws(() => fixturePdf(input.e2, 'foo'), /Invalid Gmail pilot reference/);
assert.throws(() => fixturePdf(input.e2 + '\n', input.receiptId), /Invalid Gmail pilot reference/);

const failIfNetwork = async () => { throw new Error('Unexpected network request'); };
for (const recipients of [
  [], ['client@another.example'], ['unvetted@clmw.ca'],
  ['dtaylor@clmw.ca\r\nBcc: attacker@example.org'],
  ['dtaylor@clmw.ca', 'dtaylor@clmw.ca'],
  [...approved, 'a@clmw.ca', 'b@clmw.ca', 'c@clmw.ca', 'd@clmw.ca', 'e@clmw.ca'],
]) await assert.rejects(sendGmailPilotTest(config, { ...input, recipients }, failIfNetwork), { status: 400 });
await assert.rejects(sendGmailPilotTest(null, input, failIfNetwork), { status: 503 });
await assert.rejects(sendGmailPilotTest({...config,sender:'another.workspace@gmail.com'},input,failIfNetwork), { status:503 });
await assert.rejects(sendGmailPilotTest(config, { ...input, e2: 'job raw title' }, failIfNetwork), { status: 400 });
await assert.rejects(sendGmailPilotTest(config, { ...input, verifiedExtraStaff: ['client@another.example'] }, failIfNetwork), { status: 400 });
const extra = ['vettedtest@clmw.ca'];
assert.equal((await sendGmailPilotTest(config, { ...input, e2:'59025-02', recipients: extra, verifiedExtraStaff: extra }, fakeRequest(extra,'59025-02'))).recipientCount, 1);

let calls = 0;
await assert.rejects(sendGmailPilotTest(config, input, async () => {
  calls++;
  return Response.json({ access_token: 'mock-access-token', scope: 'https://mail.google.com/' });
}), { status: 503 });
assert.equal(calls, 1);
calls = 0;
await assert.rejects(sendGmailPilotTest(config, input, async () => {
  calls++;
  if (calls === 1) return tokenOk();
  throw new Error('Ambiguous loss of connection');
}), { status: 502, message: /acceptance is not confirmed/ });
assert.equal(calls, 2);
calls = 0;
await assert.rejects(sendGmailPilotTest(config, input, async () => {
  calls++;
  if (calls === 1) return tokenOk();
  return Response.json({ payload: 'unexpected successful response' });
}), { status: 502, message: /acceptance is not confirmed/ });
assert.equal(calls, 2);

console.log('PASS: dedicated Gmail configuration, send-only scope, verified staff allowlist, fixture-only MIME, exact sender, and no transport retries.');

const {settings,service}=await import('./server.mjs');
const {mkdtemp,rm}=await import('node:fs/promises');
const {tmpdir}=await import('node:os');
const {join}=await import('node:path');
const journal=await mkdtemp(join(tmpdir(),'clhm-gmail-pdf-'));
try {
  const env={...testEnv,CYLINDERIQ_MODE:'email-test',ENABLE_SAVED_PDF_EMAIL_TEST:'true',
    ENTRA_TENANT_ID:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    ENTRA_API_CLIENT_ID:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    ENTRA_MOBILE_CLIENT_ID:'cccccccc-cccc-cccc-cccc-cccccccccccc',
    PILOT_USER_OBJECT_IDS:'dddddddd-dddd-dddd-dddd-dddddddddddd',PILOT_RECEIPT_DIR:journal};
  const cfg=settings(env);
  assert.equal(cfg.monday,undefined);
  assert.equal(cfg.emailOnly,true);
  assert.throws(()=>settings({...env,MONDAY_API_TOKEN:'should-not-be-configured'}),/must not include other services/);
  const e2='91001-01',receiptId=input.receiptId.toLowerCase();
  const pdf=Buffer.from('%PDF-1.4\nFictional archived CLHM letterhead & evidence sample\n%%EOF\n');
  const requestLog=[];
  const fake=async (url,opt)=>{
    requestLog.push(url);
    if(url==='https://oauth2.googleapis.com/token')return tokenOk();
    assert.equal(url,'https://gmail.googleapis.com/gmail/v1/users/'+encodeURIComponent(sender)+'/messages/send');
    const mime=Buffer.from(JSON.parse(opt.body).raw,'base64url').toString();
    const headers=mime.split('\r\n\r\n')[0].replace(/\r\n /g,' ');
    assert.match(headers,/From: CylinderIQ Test <clmwglobal@gmail\.com>/);
    const recipients=/^To: (.*)$/m.exec(headers)[1].split(', ');
    assert.deepEqual(recipients,approved);
    assert.doesNotMatch(headers,/^Cc:|^Bcc:/mi);
    assert.doesNotMatch(mime,/outsider@example.org|unapproved@clmw.ca/);
    const attachment=/Content-Disposition: attachment;[^\r\n]+\r\n\r\n([\sA-Za-z0-9+/=]+)\r\n--cylinderiq-test-/.exec(mime)[1];
    assert.deepEqual(Buffer.from(attachment,'base64'),pdf);
    return Response.json({id:'FAKE_GMAIL_ACCEPTED'});
  };
  const a=service(cfg,fake);
  const probe=async url=>{
    const result={};
    await a.handle({url,method:'POST',headers:{}},{
      setHeader(){},set statusCode(v){result.status=v},end(text){result.body=JSON.parse(text)}
    });
    return result.status;
  };
  assert.equal(await probe('/v1/job/lookup'),404);
  assert.equal(await probe('/v1/delivery/report'),404);
  assert.equal(await probe('/v1/delivery/saved-pdf-test'),401);
  const archived={e2,receiptId,kind:'disassembly',revision:3,pdf,recipients:['outsider@example.org','unapproved@clmw.ca']};
  await assert.rejects(a.emailSavedSample({...archived,e2:'59024'}),{status:400});
  const accepted={receiptId,email:{status:'accepted-by-gmail'}};
  assert.deepEqual(await a.emailSavedSample(archived),accepted);
  assert.deepEqual(await service(cfg,fake).emailSavedSample(archived),accepted);
  assert.equal(requestLog.length,2);
  console.log('PASS: Gmail-only mode requires no Monday, authenticates the mail route, sends the exact archived test PDF to four fixed addresses, and prevents replay.');
} finally { await rm(journal,{recursive:true,force:true}); }
