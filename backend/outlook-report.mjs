// Optional internal report transport for a dedicated CLHM Exchange Online mailbox.
// Mount it only behind authenticated production authorization and a durable receipt journal.
// Official contracts:
// - https://learn.microsoft.com/en-us/graph/outlook-large-attachments
// - https://learn.microsoft.com/en-us/graph/api/message-send?view=graph-rest-1.0
// - https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac
export const MAX_OUTLOOK_REPORT_PDF_BYTES = 12 * 1024 * 1024;
const GRAPH_UPLOAD_FROM = 3 * 1024 * 1024;
const CHUNK_BYTES = 8 * 320 * 1024;
const STAFF = /^[a-z0-9._%+-]{1,64}@clmw\.ca$/;
const MAILBOX = /^[a-z0-9][a-z0-9._-]{0,63}@clmw\.ca$/;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const E2 = /^\d{5}(?:-\d{2})?$/;
const GRAPH_ID = /^[A-Za-z0-9_+/=-]{1,1024}$/;
const DEFAULT_STAFF = Object.freeze(['dtaylor@clmw.ca', 'rbortanog@clmw.ca', 'klee@clmw.ca', 'mwalsh@clmw.ca']);
const LABELS = Object.freeze({ disassembly: 'Disassembly inspection', assembly: 'Assembly inspection', package: 'Completed inspection package' });
const exact = (value, re) => typeof value === 'string' && re.exec(value)?.[0] === value;
const fail = (status, message, stage, draftId) => Object.assign(new Error(message), { status, stage, ...(draftId ? { draftId } : {}) });
const configured = cfg => cfg?.enabled === true && exact(cfg.tenant, UUID) && exact(cfg.clientId, UUID) &&
  exact(cfg.mailbox, MAILBOX) && !DEFAULT_STAFF.includes(cfg.mailbox) && exact(cfg.clientSecret, /^[!-~]{1,4096}$/);

export function outlookReportConfig(env) {
  if (env.ENABLE_OUTLOOK_REPORT_MAIL !== 'true') return null;
  const config = {
    enabled: true,
    tenant: env.ENTRA_TENANT_ID,
    clientId: env.OUTLOOK_REPORT_CLIENT_ID,
    clientSecret: env.OUTLOOK_REPORT_CLIENT_SECRET,
    mailbox: env.OUTLOOK_REPORT_MAILBOX?.trim().toLowerCase(),
  };
  if (!configured(config) || config.clientId.toLowerCase() === env.ENTRA_API_CLIENT_ID?.toLowerCase() ||
      config.clientId.toLowerCase() === env.ENTRA_MOBILE_CLIENT_ID?.toLowerCase()) {
    throw fail(503, 'Outlook report delivery needs a separate, scoped app and dedicated CLHM mailbox.', 'configuration');
  }
  return Object.freeze(config);
}

function validPdf(buffer) {
  return Buffer.isBuffer(buffer) && buffer.length >= 64 && buffer.length <= MAX_OUTLOOK_REPORT_PDF_BYTES &&
    /^%PDF-(?:1\.[0-7]|2\.0)(?:\n|\r)/.test(buffer.subarray(0, 16).toString('latin1')) &&
    /%%EOF[\x00\x09\x0a\x0c\x0d\x20]*$/.test(buffer.subarray(-1024).toString('latin1'));
}

function expectedRange(session, offset, total) {
  const ranges = session?.nextExpectedRanges ?? session?.NextExpectedRanges;
  return Array.isArray(ranges) && ranges.length === 1 && (
    ranges[0] === String(offset) || ranges[0] === offset + '-' || ranges[0] === offset + '-' + (total - 1)
  );
}

function outlookUrl(value, option) {
  if (typeof value !== 'string' || value.length < 20 || value.length > 8192) return false;
  try {
    const url = new URL(value);
    return url.origin === 'https://outlook.office.com' && !url.username && !url.password && !url.hash &&
      /^\/api\/(?:v2\.0|gv1\.0)\/users\([^)]+\)\/messages\([^)]+\)\//i.test(url.pathname) &&
      (option === 'session'
        ? /\/attachmentsessions\([^)]+\)$/i.test(url.pathname) && url.search.length > 1
        : /\/attachments\([^)]+\)$/i.test(url.pathname));
  } catch { return false; }
}

function matchRecipients(values, expected) {
  if (!Array.isArray(values) || values.length !== expected.length) return false;
  const addresses = values.map(r => r?.emailAddress?.address?.toLowerCase());
  return new Set(addresses).size === expected.length && addresses.every(e => expected.includes(e));
}

export async function sendOutlookReport(config, input, request = fetch) {
  if (!configured(config)) throw fail(503, 'Outlook report transport is not configured.', 'configuration');
  // The caller owns the authorization, verified job/revision, validation/rasterization
  // of the PDF, and the approved recipient roster. None may come from an arbitrary client choice.
  const { e2, receiptId, kind, revision, pdf, recipients, verifiedExtraStaff = [], isTest = false } = input ?? {};
  if (!exact(e2, E2) || !exact(receiptId, UUID) ||
      typeof kind !== 'string' || !Object.hasOwn(LABELS, kind) || !Number.isSafeInteger(revision) || revision < 1 || revision > 10000 ||
      !validPdf(pdf)) {
    throw fail(400, 'A verified inspection revision and a PDF up to 12 MiB are required.', 'input');
  }
  if (!Array.isArray(verifiedExtraStaff) || !verifiedExtraStaff.every(email => exact(email, STAFF))) {
    throw fail(400, 'Only a verified CLHM recipient roster may be used.', 'input');
  }
  const roster = new Set([...DEFAULT_STAFF, ...verifiedExtraStaff]);
  if (roster.has(config.mailbox) || !Array.isArray(recipients) || recipients.length < 1 || recipients.length > 8 ||
      new Set(recipients).size !== recipients.length || !recipients.every(email => exact(email, STAFF) && roster.has(email))) {
    throw fail(400, 'Select only approved CLHM staff email addresses.', 'input');
  }

  const selected = [...recipients];
  const report = Buffer.from(pdf);
  const id = receiptId.toLowerCase();
  const name = `${isTest ? "TEST-" : ""}CylinderIQ-${e2}-${kind}-r${revision}.pdf`;
  // Full receipt is visible in the shared mailbox for human reconciliation after interruption.
  const subject = `${isTest ? "[TEST] " : ""}CylinderIQ | ${LABELS[kind]} | E2 ${e2} | Rev ${revision} | ${id}`;
  const graphBase = 'https://graph.microsoft.com/v1.0/users/' + encodeURIComponent(config.mailbox) + '/messages';
  const tokenEndpoint = 'https://login.microsoftonline.com/' + config.tenant + '/oauth2/v2.0/token';
  const call = (url, options) => request(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(25_000) });
  let access;
  try {
    const response = await call(tokenEndpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret,
        grant_type: 'client_credentials', scope: 'https://graph.microsoft.com/.default' }),
    });
    if (!response.ok) throw new Error();
    const token = await response.json();
    if (!exact(token?.access_token, /^[A-Za-z0-9._~+/-]{1,16384}={0,2}$/) ||
        (token.token_type !== undefined && (typeof token.token_type !== 'string' || token.token_type.toLowerCase() !== 'bearer'))) {
      throw new Error();
    }
    access = token.access_token;
  } catch {
    throw fail(503, 'The scoped Outlook app could not authorize.', 'authorization');
  }

  const graph = (url, options = {}) => call(url, { ...options, headers: {
    Authorization: 'Bearer ' + access, Prefer: 'IdType="ImmutableId"',
    ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
  } });
  let draftId;
  let stage = 'draft';
  try {
    const response = await graph(graphBase, {
      method: 'POST', body: JSON.stringify({
        subject,
        body: { contentType: 'Text', content: `${isTest ? "Fictional test report. Do not use for production.\n\n" : ""}The attached ${LABELS[kind].toLowerCase()} is for internal CLHM use only. E2 ${e2}, revision ${revision}.` },
        toRecipients: selected.map(address => ({ emailAddress: { address } })),
        ccRecipients: [], bccRecipients: [],
      }),
    });
    if (response.status !== 201) throw new Error();
    const draft = await response.json();
    if (!exact(draft?.id, GRAPH_ID) || draft.isDraft !== true) throw new Error();
    draftId = draft.id;
    const draftUrl = graphBase + '/' + encodeURIComponent(draftId);
    const attachments = draftUrl + '/attachments';
    stage = 'attachment';
    if (report.length < GRAPH_UPLOAD_FROM) {
      const response = await graph(attachments, {
        method: 'POST', body: JSON.stringify({ '@odata.type': '#microsoft.graph.fileAttachment',
          name, contentType: 'application/pdf', isInline: false, contentBytes: report.toString('base64') }),
      });
      if (response.status !== 201 || !exact((await response.json())?.id, GRAPH_ID)) throw new Error();
    } else {
      const response = await graph(attachments + '/createUploadSession', {
        method: 'POST', body: JSON.stringify({ AttachmentItem: {
          attachmentType: 'file', name, size: report.length, contentType: 'application/pdf', isInline: false,
        } }),
      });
      if (response.status !== 201) throw new Error();
      const session = await response.json();
      const expiry = Date.parse(session?.expirationDateTime ?? session?.ExpirationDateTime);
      const uploadUrl = session?.uploadUrl ?? session?.UploadUrl;
      if (!outlookUrl(uploadUrl, 'session') || !expectedRange(session, 0, report.length) ||
          !Number.isFinite(expiry) || expiry <= Date.now()) throw new Error();

      for (let offset = 0; offset < report.length; offset += CHUNK_BYTES) {
        const endExclusive = Math.min(offset + CHUNK_BYTES, report.length);
        if (Date.now() >= expiry) throw new Error();
        const chunk = report.subarray(offset, endExclusive);
        const put = await call(uploadUrl, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(chunk.length),
            'Content-Range': `bytes ${offset}-${endExclusive - 1}/${report.length}` },
          body: chunk,
        });
        // Upload URLs are already authenticated. Never attach the Graph bearer token,
        // follow redirects, log the URL, retry a PUT, or proceed on an uncertain range.
        if (endExclusive === report.length) {
          if (put.status !== 201 || !outlookUrl(put.headers.get('Location'), 'attachment')) throw new Error();
        } else {
          if (put.status !== 200 || !expectedRange(await put.json(), endExclusive, report.length)) throw new Error();
        }
      }
    }

    stage = 'verification';
    const [messageResult, listResult] = await Promise.all([
      graph(draftUrl + '?$select=id,isDraft,subject,toRecipients,ccRecipients,bccRecipients,hasAttachments', { method: 'GET' }),
      graph(attachments + '?$select=id,name,contentType,size,isInline&$top=2', { method: 'GET' }),
    ]);
    if (messageResult.status !== 200 || listResult.status !== 200) throw new Error();
    const [message, list] = await Promise.all([messageResult.json(), listResult.json()]);
    if (message?.id !== draftId || message.subject !== subject || message.isDraft !== true || message.hasAttachments !== true ||
        !matchRecipients(message.toRecipients, selected) || !matchRecipients(message.ccRecipients, []) ||
        !matchRecipients(message.bccRecipients, []) || !Array.isArray(list?.value) ||
        list.value.length !== 1 || list['@odata.nextLink']) throw new Error();
    const attachment = list.value[0];
    if (!exact(attachment?.id, GRAPH_ID) || attachment.name !== name || attachment.contentType?.toLowerCase() !== 'application/pdf' ||
        attachment.size !== report.length || attachment.isInline !== false) throw new Error();

    stage = 'send';
    const sent = await graph(draftUrl + '/send', { method: 'POST' });
    if (sent.status !== 202) throw new Error();
    return { status: 'accepted-by-outlook', recipientCount: selected.length, receiptId: id, providerDraftId: draftId };
  } catch {
    // Never retry, delete an uncertain draft, or switch providers. Search the CLHM
    // shared mailbox by subject/receipt before a human authorizes any retry.
    const message = stage === 'send'
      ? 'Outlook acceptance was not confirmed. Check the shared mailbox Sent Items before any retry.'
      : 'The Outlook draft or attachment was not verified. Check the shared mailbox Drafts before any retry.';
    throw fail(502, message, stage, draftId);
  }
}
