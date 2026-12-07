// Two test-only transports. They use the same send-only authorization; the saved PDF route uses a fixed recipient list and durable deduplication.
import { randomUUID } from 'node:crypto';

export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
const STAFF = /^[a-z0-9._%+-]{1,64}@clmw\.ca$/;
export const CLHM_GMAIL_SENDER = 'clmwglobal@gmail.com';
const E2 = /^\d{5}(?:-\d{2})?$/;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const DEFAULT_STAFF = Object.freeze(['dtaylor@clmw.ca', 'rbortanog@clmw.ca', 'klee@clmw.ca', 'mwalsh@clmw.ca']);
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';

const fail = (status, message) => Object.assign(new Error(message), { status });
const exact = (value, re) => typeof value === 'string' && re.exec(value)?.[0] === value;
const safeCredential = (value) => typeof value === 'string' && value.length <= 4096 && exact(value, /^[!-~]+$/);
const configured = (cfg) => cfg?.enabled === true && cfg.sender === CLHM_GMAIL_SENDER &&
  [cfg.clientId, cfg.clientSecret, cfg.refreshToken].every(safeCredential);

export function gmailPilotConfig(env) {
  if (env.ENABLE_GMAIL_PILOT_MAIL !== 'true') return null;
  const requested = env.GMAIL_PILOT_SENDER?.trim().toLowerCase();
  if (requested && requested !== CLHM_GMAIL_SENDER) {
    throw fail(503, 'Gmail test transport must use the approved dedicated account.');
  }
  const config = {
    enabled: true,
    sender: CLHM_GMAIL_SENDER,
    clientId: env.GMAIL_PILOT_CLIENT_ID,
    clientSecret: env.GMAIL_PILOT_CLIENT_SECRET,
    refreshToken: env.GMAIL_PILOT_REFRESH_TOKEN,
  };
  if (!configured(config)) throw fail(503, 'Gmail test transport needs a dedicated account and OAuth setup.');
  return Object.freeze(config);
}

// A fixed, synthetic PDF. Only routing metadata is interpolated, both from bounded
// ASCII formats verified here. Never accept email subjects, text, PDFs or media for this routing fixture.
export function fixturePdf(e2, receiptId) {
  if (!exact(e2, E2) || !exact(receiptId, UUID)) throw fail(400, 'Invalid Gmail pilot reference.');
  const label = 'CYLINDERIQ - INTERNAL DELIVERY TEST ONLY';
  const body = 'BT /F1 20 Tf 45 740 Td ('+label+') Tj /F1 12 Tf 0 -32 Td (Routing test for E2 '+e2+'. No equipment inspected.) Tj 0 -24 Td (Receipt '+receiptId+') Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length '+body.length+' >>\nstream\n'+body+'\nendstream',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  for (const [i, object] of objects.entries()) {
    offsets.push(pdf.length);
    pdf += (i+1)+' 0 obj\n'+object+'\nendobj\n';
  }
  const xref = pdf.length;
  pdf += 'xref\n0 6\n0000000000 65535 f \n'+offsets.map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
  return Buffer.from(pdf).toString('base64');
}

function mimeMessage(sender, e2, receiptId, addresses, pdfBase64, reportLabel = null) {
  const boundary = 'cylinderiq-test-' + randomUUID();
  const short = receiptId.slice(0, 8);
  const name = 'TEST-CylinderIQ-' + e2 + '-' + receiptId + '.pdf';
  const senderDomain = sender.slice(sender.indexOf('@') + 1);
  return [
    'From: CylinderIQ Test <' + sender + '>',
    'To: ' + addresses.join(',\r\n '),
    'Subject: TEST ONLY: CylinderIQ report delivery | E2 ' + e2 + ' | ' + short,
    'Date: ' + new Date().toUTCString(),
    'Message-ID: <cylinderiq-test-' + e2 + '-' + receiptId + '@' + senderDomain + '>',
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="' + boundary + '"',
    '',
    '--' + boundary,
    'Content-Type: text/plain; charset=us-ascii',
    'Content-Transfer-Encoding: 7bit',
    '',
    reportLabel ? 'Fictional shop-workspace ' + reportLabel + ' PDF attached. Not a production record.' :
      'Internal delivery test only. The PDF is a generated routing fixture.',
    'No action needed. This message was sent only to approved CLHM staff.',
    '',
    '--' + boundary,
    'Content-Type: application/pdf; name="' + name + '"',
    'Content-Transfer-Encoding: base64',
    'Content-Disposition: attachment; filename="' + name + '"',
    '',
    ...(pdfBase64.match(/.{1,76}/g) ?? []),
    '--' + boundary + '--',
    '',
  ].join('\r\n');
}

export async function sendGmailPilotTest(config, input, request = fetch) {
  if (!configured(config)) throw fail(503, 'Gmail test transport is not configured.');
  // verifiedExtraStaff must come from operator config, not the authenticated request body.
  const { e2, receiptId, recipients, verifiedExtraStaff = [] } = input ?? {};
  if (!exact(e2, E2) || !exact(receiptId, UUID) ||
      !Array.isArray(verifiedExtraStaff) || !verifiedExtraStaff.every(e => exact(e, STAFF))) {
    throw fail(400, 'Invalid Gmail pilot reference or recipient configuration.');
  }
  const allowed = new Set([...DEFAULT_STAFF, ...verifiedExtraStaff]);
  if (!Array.isArray(recipients) || recipients.length < 1 || recipients.length > 8 ||
      new Set(recipients).size !== recipients.length || !recipients.every(e => exact(e, STAFF) && allowed.has(e))) {
    throw fail(400, 'Gmail test delivery requires approved CLHM staff recipients.');
  }

  const pdf = fixturePdf(e2, receiptId.toLowerCase());
  const raw = Buffer.from(mimeMessage(config.sender, e2, receiptId.toLowerCase(), recipients, pdf)).toString('base64url');
  return gmailSendRaw(config, receiptId, recipients.length, raw, request);
}

export async function sendGmailSavedPdf(config, input, request = fetch) {
  if (!configured(config)) throw fail(503, 'Gmail test transport is not configured.');
  const {e2,receiptId,kind,revision,pdf}=input??{};
  const kinds={disassembly:'disassembly',assembly:'assembly',package:'combined job package'};
  if(!exact(e2,/^91[0-9]{3}-[0-9]{2}$/)||!exact(receiptId,UUID)||
     !Object.hasOwn(kinds,kind)||!Number.isSafeInteger(revision)||revision<1||revision>999||
     !Buffer.isBuffer(pdf)||pdf.length>12*1024*1024||pdf.subarray(0,5).toString()!=='%PDF-'||
     !pdf.subarray(-4096).includes(Buffer.from('%%EOF'))) {
    throw fail(400,'Choose an archived fictional CLHM PDF under 12 MiB.');
  }
  // No client, editable roster, or environment override may specify recipients.
  const raw=Buffer.from(mimeMessage(config.sender,e2,receiptId.toLowerCase(),DEFAULT_STAFF,
     pdf.toString('base64'),kinds[kind]+' (revision '+revision+')')).toString('base64url');
  return gmailSendRaw(config,receiptId,DEFAULT_STAFF.length,raw,request);
}

async function gmailSendRaw(config, receiptId, recipientCount, raw, request) {
  let token;
  try {
    const response = await request(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        refresh_token: config.refreshToken,
        grant_type: 'refresh_token',
      }),
    });
    if (!response.ok) throw new Error();
    token = await response.json();
  } catch {
    throw fail(503, 'The dedicated Gmail OAuth grant could not be verified.');
  }
  // Google may omit scope on refresh. During consent, authorize gmail.send only.
  if (!exact(token?.access_token, /^[A-Za-z0-9._~+-]{1,4096}$/) ||
      (token.token_type !== undefined && (typeof token.token_type !== 'string' || token.token_type.toLowerCase() !== 'bearer')) ||
      (token.scope !== undefined && token.scope !== GMAIL_SEND_SCOPE)) {
    throw fail(503, 'The dedicated Gmail grant is not the expected send-only authorization.');
  }

  // Exact mailbox endpoint checks that the grant corresponds to the configured sender.
  // One attempt only: if there's a timeout or unclear acceptance, check Sent manually.
  // Do not retry from this provider; the outer durable receipt journal prevents replay.
  try {
    const endpoint = 'https://gmail.googleapis.com/gmail/v1/users/' + encodeURIComponent(config.sender) + '/messages/send';
    const response = await request(endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: { Authorization: 'Bearer ' + token.access_token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw }),
    });
    if (!response.ok) throw new Error();
    const accepted = await response.json();
    if (!exact(accepted?.id, /^[A-Za-z0-9_-]{1,160}$/)) throw new Error();
    return { status: 'accepted-by-gmail', recipientCount, receiptId: receiptId.toLowerCase(), providerMessageId: accepted.id };
  } catch {
    throw fail(502, 'Gmail acceptance is not confirmed. Check the dedicated mailbox Sent folder before retrying.');
  }
}
