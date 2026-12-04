import assert from 'node:assert/strict';
import {createAdvisory} from './advisory.mjs';

const input = {findings:['rod-scoring','bushing-wear','chrome-damage'], completed:['identity','photos','findings']};
const sample = {findingOrder:['bushing-wear','rod-scoring','chrome-damage'], scopeOrder:['bushing','rod'], noteStyle:'list'};
const key = 'synthetic-only';
const enabled = {PILOT_ENABLE_AI:'true', PILOT_AI_MODEL:'test-model', OPENAI_API_KEY:key};
const stub = layout => Response.json({status:'completed', output:[
  {type:'reasoning'},
  {type:'message', role:'assistant', content:[{type:'output_text', text:JSON.stringify(layout)}]}
]});

let requests=0;
const never = () => { requests++; throw new Error('Unexpected network request'); };
const local = createAdvisory({}, never);
const fallback = await local(input);
assert.equal(fallback.mode, 'local');
assert.match(fallback.noteDraft, /Rod scoring was observed/);
assert.equal(fallback.scopeDraft.length, 2, 'same component should appear once');
assert.equal(fallback.missing.length, 3);
assert.ok(fallback.missing.includes('Record technician sign-off.'));
assert.equal((await createAdvisory({...enabled,PILOT_ENABLE_AI:'false'},never)(input)).mode,'local');
assert.equal((await createAdvisory({...enabled,OPENAI_API_KEY:undefined},never)(input)).mode,'local');

for (const bad of [
  null, [], {}, {findings:'rod-scoring',completed:[]},
  {findings:['__proto__'],completed:[]}, {findings:[{}],completed:[]},
  {findings:['rod-scoring','no-defect-observed'],completed:[]},
  {findings:['rod-scoring','rod-scoring'],completed:[]},
  {...input,rawNotes:'sensitive customer text'}, {...input,photos:['data:image/png;base64,A']},
  {...input,completed:['sign-off-approved']}
]) await assert.rejects(createAdvisory(enabled,never)(bad),{status:400});
assert.equal(requests,0);
const blank = await local({findings:[],completed:['findings']});
assert.equal(blank.noteDraft,'');
assert.deepEqual(blank.scopeDraft,[]);
assert.ok(blank.missing.includes('Record the confirmed inspection findings.'));

const online = createAdvisory(enabled,async (url,opts) => {
  requests++;
  assert.equal(url,'https://api.openai.com/v1/responses');
  assert.equal(opts.headers.Authorization,'Bearer '+key);
  assert.equal(opts.redirect,'error');
  const request=JSON.parse(opts.body);
  assert.equal(request.store,false);
  assert.equal(request.text.format.type,'json_schema');
  assert.equal(request.text.format.strict,true);
  assert.deepEqual(JSON.parse(request.input),{
    findingCodes:['rod-scoring','chrome-damage','bushing-wear'],scopeCodes:['rod','bushing']
  });
  assert.ok(!opts.body.includes('tech-signoff')&&!opts.body.includes(key));
  return stub(sample);
});
const draft = await online(input);
assert.equal(draft.mode,'ai-assisted');
assert.match(draft.noteDraft,/^• Bushing wear was observed/);
assert.match(draft.scopeDraft[0],/bushing/);
assert.deepEqual(draft.missing,fallback.missing,'provider cannot alter completeness');
assert.equal(requests,1);

for(const invalid of [
  {...sample,findingOrder:['bushing-wear','rod-scoring','tube-bore-wear']},
  {...sample,findingOrder:['rod-scoring','rod-scoring','bushing-wear']},
  {...sample,findingOrder:['rod-scoring','bushing-wear']},
  {...sample,scopeOrder:['bushing','piston']},
  {...sample,noteStyle:'passed'},
  {...sample,pressure:1000}
]) assert.deepEqual(await createAdvisory(enabled,async()=>stub(invalid))(input),fallback);

const failing = [
  async()=>Response.json({status:'incomplete'}),
  async()=>Response.json({status:'completed',output:[{type:'message',role:'assistant',content:[{type:'refusal',refusal:'no'}]}]}),
  async()=>new Response(null,{status:429}),
  async()=>{throw new Error('network down');},
];
for(const request of failing) assert.deepEqual(await createAdvisory(enabled, request)(input),fallback);
assert.equal((await createAdvisory(enabled,never)({findings:['rod-scoring'],completed:[]})).mode,'local');
assert.equal(requests,1,'single findings do not leave the device/backend boundary');
console.log('PASS: advisory inputs, local drafting, evidence-only provider ordering, and safe fallback.');
