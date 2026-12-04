// This module has no authority to sign, set specifications, approve work, or write a report.
const observations = Object.freeze({
  'rod-scoring': 'Rod scoring was observed',
  'chrome-damage': 'Chrome damage was observed',
  'gland-leakage': 'Leakage at the gland was observed',
  'wiper-damage': 'Wiper damage was observed',
  'tube-bore-wear': 'Tube bore wear was observed',
  'piston-wear': 'Piston wear was observed',
  'bushing-wear': 'Bushing wear was observed',
  'seal-damage': 'Seal damage was observed',
  'no-defect-observed': 'No defect was noted in the selected observations'
});

const checklist = Object.freeze({
  identity: 'Complete cylinder identification.',
  measurements: 'Complete the applicable measurements and units.',
  photos: 'Add the required photo evidence.',
  findings: 'Record the confirmed inspection findings.',
  parts: 'Complete the parts list or record that no parts were identified.',
  'tech-signoff': 'Record technician sign-off.'
});

const scope = Object.freeze({
  rod: 'Review the rod condition and available repair or replacement options for the quote.',
  sealing: 'Review the gland, wiper and seal condition for the quote.',
  tube: 'Review the tube bore condition for the quote.',
  piston: 'Review the piston condition for the quote.',
  bushing: 'Review the bushing condition for the quote.'
});

const related = Object.freeze({
  'rod-scoring': 'rod',
  'chrome-damage': 'rod',
  'gland-leakage': 'sealing',
  'wiper-damage': 'sealing',
  'tube-bore-wear': 'tube',
  'piston-wear': 'piston',
  'bushing-wear': 'bushing',
  'seal-damage': 'sealing'
});

const noteStyles = ['compact', 'list'];
const known = (dict, key) => Object.hasOwn(dict, key);
const inputError = () => Object.assign(new Error('Select only supported inspection findings and checklist sections.'), {status:400});

function validCodes(values, dict) {
  return Array.isArray(values) && values.length <= Object.keys(dict).length &&
    values.every(value => typeof value === 'string' && known(dict,value)) &&
    new Set(values).size === values.length;
}

function normalize(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).length !== 2 || !known(input,'findings') || !known(input,'completed') ||
      !validCodes(input.findings, observations) || !validCodes(input.completed, checklist) ||
      (input.findings.length > 1 && input.findings.includes('no-defect-observed'))) throw inputError();
  return {
    findings: Object.keys(observations).filter(code => input.findings.includes(code)),
    missing: Object.keys(checklist).filter(code => !input.completed.includes(code) ||
      (code === 'findings' && !input.findings.length))
  };
}

function permutation(value, expected) {
  return Array.isArray(value) && value.length === expected.length &&
    new Set(value).size === expected.length && value.every(x => expected.includes(x));
}

function validatedLayout(response, findings, scopes) {
  if (response?.status !== 'completed' || !Array.isArray(response.output)) return null;
  const messages = response.output.filter(item => item?.type === 'message');
  if (messages.length !== 1 || messages[0].role !== 'assistant' || messages[0].content?.length !== 1) return null;
  const content = messages[0].content[0];
  if (content?.type !== 'output_text' || typeof content.text !== 'string' || content.text.length > 2048) return null;
  const parsed = JSON.parse(content.text);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).length !== 3 ||
      !permutation(parsed.findingOrder, findings) || !permutation(parsed.scopeOrder, scopes) ||
      !noteStyles.includes(parsed.noteStyle)) return null;
  return parsed;
}

function render(layout, missing, mode) {
  const notes = layout.findingOrder.map(code => observations[code]);
  return {
    mode,
    noteDraft: notes.length ? layout.noteStyle === 'list' ?
      notes.map(note => '• '+note+'.').join('\n') : notes.join('; ')+'.' : '',
    missing: missing.map(code => checklist[code]),
    scopeDraft: layout.scopeOrder.map(code => scope[code])
  };
}

/**
 * When explicitly enabled, model-assisted ordering sends only fixed finding and quote-scope codes.
 * The model can only return permutations and a layout choice: it cannot author report prose,
 * receive dictated text, invent findings, set a value, or suppress a required checklist item.
 * No customer, asset, report, job, photo, user or serial identifiers are sent.
 * The output remains draft-only; do not treat it as approval or item completeness.
 */
export function createAdvisory(env = process.env, request = fetch) {
  const key = env.OPENAI_API_KEY;
  const model = env.PILOT_AI_MODEL;
  const live = env.PILOT_ENABLE_AI === 'true' && typeof key === 'string' && key.length > 0 &&
    typeof model === 'string' && /^[a-z0-9][a-z0-9._:-]{0,95}$/i.test(model);
  const timestamps = [];
  let active = 0;
  return async function advisory(input) {
    const {findings, missing} = normalize(input);
    const scopes = [...new Set(findings.filter(code => known(related,code)).map(code => related[code]))];
    const baseline = {findingOrder:findings, scopeOrder:scopes, noteStyle:'compact'};
    const fallback = () => render(baseline, missing, 'local');
    if (!live || findings.length < 2 || active >= 3) return fallback();
    const now = Date.now();
    while (timestamps.length && timestamps[0] <= now - 60000) timestamps.shift();
    if (timestamps.length >= 20) return fallback();
    timestamps.push(now);
    active++;
    try {
      const response = await request('https://api.openai.com/v1/responses', {
        method:'POST', redirect:'error', signal:AbortSignal.timeout(7000),
        headers:{'Authorization':'Bearer '+key,'Content-Type':'application/json'},
        body:JSON.stringify({
          model, store:false, max_output_tokens:512,
          instructions:'Organize fixed verified component finding and quotation review codes for a concise human-readable draft. Output each input code exactly once in its original list, grouped logically. Do not add, suppress, infer severity, prescribe work, or make decisions. Use compact for short notes and list for longer notes.',
          input:JSON.stringify({findingCodes:findings, scopeCodes:scopes}),
          text:{format:{type:'json_schema',name:'inspection_draft_layout',strict:true,schema:{
            type:'object',additionalProperties:false,required:['findingOrder','scopeOrder','noteStyle'],
            properties:{
              findingOrder:{type:'array',items:{type:'string',enum:Object.keys(observations)}},
              scopeOrder:{type:'array',items:{type:'string',enum:Object.keys(scope)}},
              noteStyle:{type:'string',enum:noteStyles}
            }
          }}}
        })
      });
      if (!response.ok) return fallback();
      const layout = validatedLayout(await response.json(), findings, scopes);
      return layout ? render(layout, missing, 'ai-assisted') : fallback();
    } catch {
      // The provider is optional. Never expose provider errors, response bodies, or secrets.
      return fallback();
    } finally {
      active--;
    }
  };
}
