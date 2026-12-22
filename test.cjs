const vm=require('vm'), fs=require('fs'),assert=require('node:assert/strict');
const html=fs.readFileSync('index.html','utf8');
const nodes={},handlers={}, disk={};
const doc={getElementById:id=>nodes[id]??=( {innerHTML:'',focus(){this.focused=true}}),addEventListener:(k,f)=>handlers[k]=f,querySelector:()=>null};
const ctx=vm.createContext({document:doc,localStorage:{getItem:k=>disk[k],setItem:(k,v)=>disk[k]=v},window:{confirm:()=>true,print:()=>{}}});
vm.runInContext(html.match(/<script>([\s\S]+)<\/script>/)[1],ctx);
const run=(s)=>vm.runInContext(s,ctx);
run("act('sampleAll')");
assert.equal(run('allIssues().length'),3);assert.match(nodes.main.innerHTML,/3 things left/);
run("act('submit')");assert.equal(run('data.revisions.length'),0);
run("act('fix:0')");assert.equal(run('index'),4);assert.match(nodes.main.innerHTML,/NDT results[\s\S]*Rod thread-end result[\s\S]*Rod-eye weld result[\s\S]*Rod-eye weld #2 \(NDT\)/);
run("act('go:8')");assert.doesNotMatch(nodes.main.innerHTML,/weld|NDT results/);
run("act('review');act('fix:1')");assert.equal(run('index'),5);assert.match(nodes.main.innerHTML,/Head-flange weld result/);assert.equal(nodes['f-tubeY'].focused,true);
handlers.input({target:{dataset:{val:'tubeY'},value:'140.047'}});
run("act('review');act('fix:0');act('sample:8-3');act('review');act('fix:0')");
assert.equal(run('index'),9);
handlers.input({target:{dataset:{qty:'0'},value:'1'}});
run("act('review');hold=true;act('submit')");
assert.equal(run('data.revisions.length'),1);assert.equal(run('data.revisions[0].monday'),'Needs job match');assert.doesNotMatch(nodes.main.innerHTML,/SharePoint/);assert.match(nodes.main.innerHTML,/Filing waits for a verified job match/);
run("act('retry');act('edit')");assert.equal(run('data.values.tech'),'');assert.equal(run('allIssues().length'),2);
run("data.values.tech='Morgan Sample';data.reason='Adjusted seal kit count';data.parts[0]='2';act('submit')");
assert.equal(run('data.revisions.length'),2); assert.equal(run('data.revisions[0].record.parts[0]'),'1');assert.equal(run('data.revisions[1].record.parts[0]'),'2');assert.match(nodes.main.innerHTML,/Superseded/);
run("act('print')");assert.doesNotMatch(nodes.print.innerHTML,/Adjusted seal kit count|revision/i);
run("act('reset')");assert.equal(run('data.revisions.length'),0);assert.ok(run('allIssues().length')>3);
console.log('PASS: sample workflow, direct missing-field navigation, failed submit, Monday filing hold and retry, revision snapshots, report and reset.');
assert.match(nodes.main.innerHTML,/Job workspace/);
run("act('job')");
assert.equal(run('view'),'form');
assert.equal(run('allIssues().length'),3);
run("act('go:4')");
assert.match(nodes.main.innerHTML,/Compare with prior inspection/);
assert.match(nodes.main.innerHTML,/-0.009/);
run("data.values.rodUnit='in';render()");
assert.doesNotMatch(nodes.main.innerHTML,/-0.009/);
run("data.values.rodUnit='mm';data.values.serial='OTHER';render()");
assert.match(nodes.main.innerHTML,/No verified previous job link/);
run("data.values.serial='DEMO-EX17-001';data.values.tubeY='140.047';data.photos['8-3']='Photo';data.parts[0]='1';act('review');act('submit')");
assert.match(nodes.main.innerHTML,/Repair scope for quoting/);
assert.match(run('scope(data.revisions[0])'),/1 × Seal kit/);
assert.match(run('scope(data.revisions[0])'),/Not a JobBOSS quote/);
run("data.parts[0]='9'");
assert.match(run('scope(data.revisions[0])'),/1 × Seal kit/);
console.log('PASS: job launch, comparison identity/unit safeguards, and repair scope from submitted revision.');
run("act('go:0')");
assert.match(nodes.main.innerHTML,/Previous job #/);
assert.match(nodes.main.innerHTML,/00001-01/);
run("act('prior')");
assert.match(nodes.main.innerHTML,/E2 00001-01/);
run("data.values.priorJob='54321';act('go:0')");
assert.match(nodes.main.innerHTML,/No verified match/);
run("data.values.priorJob='00001'");
assert.equal(run('priorMatches(data.values)'),true);
assert.match(run('data.revisions[0].record.values.priorJob'),/00001-01/);
console.log('PASS: optional previous job entry, exact sample link and mismatch handling.');
run("act('go:0')");
assert.match(nodes.main.innerHTML,/Watch points from previous job/);
assert.match(nodes.main.innerHTML,/Repeat finding/);
run("act('print')");
assert.doesNotMatch(nodes.print.innerHTML,/00001-01|Watch points|Repeat finding/);
assert.match(nodes.print.innerHTML,/Longitudinal scoring/);
console.log('PASS: work history and repeat-failure flags stay in the app, not on the current PDF.');
run("act('reset');act('tag')");
assert.match(nodes.main.innerHTML,/Print sample QR tag/);
run("act('printTag')");assert.match(nodes.print.innerHTML,/sample-job-tag-qr.svg/);
run("act('scan')");assert.match(nodes.main.innerHTML,/Confirm the tagged job/);
run("act('openTag')");
assert.equal(run('data.values.job'),'00000-01');assert.equal(run('data.values.serial'),'DEMO-EX17-001');assert.equal(run('data.values.cyl'),'Bucket');
run("act('manual');manualNumber='12345';act('lookup')");
assert.match(nodes.main.innerHTML,/No verified job found/);
run("act('unlinked')");assert.equal(run('data.values.job'),'00000-01'); // preserve existing draft
run("act('reset');act('manual');manualNumber='12345';act('unlinked')");
assert.equal(run('data.values.job'),'12345');assert.equal(run('data.values.customer'),undefined);
run("act('reset');act('manual');manualNumber='00000';act('lookup')");
assert.match(nodes.main.innerHTML,/Sample job found/);
run("act('openTag')");assert.equal(run('data.values.customer'),'Sample Mining');
assert.match(html, /if\(taggedRoute\(\)\)view='scan'/);
console.log('PASS: coordinator tag, QR confirmation and prefill, manual lookup and unlinked draft, existing-draft protection.');
run("act('reset');act('sampleAll');data.values.tubeY='140.047';data.photos['8-3']='Photo';data.parts[0]='1';act('submit')");
assert.match(nodes.main.innerHTML,/Start assembly/);
const reopenedNodes={};
const reopenedDoc={getElementById:id=>reopenedNodes[id]??={innerHTML:'',focus(){}},addEventListener(){},querySelector:()=>null};
const reopenedDisk={...disk};
const reopened=vm.createContext({document:reopenedDoc,localStorage:{getItem:k=>reopenedDisk[k],setItem:(k,v)=>reopenedDisk[k]=v},window:{confirm:()=>true,print:()=>{}}});
const resume=code=>vm.runInContext(code,reopened);
resume(html.match(/<script>([\s\S]+)<\/script>/)[1]);
assert.equal(resume('currentInspection().record.values.job'),run('currentInspection().record.values.job'));
const submittedSource=resume('currentInspection().rev');
resume("act('assembly')");
assert.match(reopenedNodes.main.innerHTML,/1 × Seal kit/);
resume("act('sampleAsm');act('submitAsm')");
assert.equal(resume('latestAssembly().sourceRev'),submittedSource);
resume("act('package')");
assert.match(reopenedNodes.print.innerHTML,/Complete cylinder job package/);
assert.match(reopenedNodes.print.innerHTML,/Hydraulic Cylinder Assembly Report/);
assert.match(reopenedNodes.print.innerHTML,/Rod outside diameter/);
console.log('PASS: reopened an already-submitted disassembly after app restart and completed its linked package.');
run("act('assembly')");
assert.match(nodes.main.innerHTML,/Counter-verify parts/);
assert.match(nodes.main.innerHTML,/1 × Seal kit/);
assert.equal(run('Object.keys(data.assembly.values).length'),0);
run("act('submitAsm')");
assert.equal(run('data.assembly.submitted'),false);
assert.match(nodes.main.innerHTML,/Complete the required assembly fields/);
run("act('asstep:0');act('sampleAsm');data.assembly.values.leak='Leakage observed';act('submitAsm')");
assert.equal(run('data.assembly.submitted'),false);
assert.match(nodes.main.innerHTML,/Record a hold disposition/);
run("data.assembly.values.leak='No leakage observed';act('submitAsm')");
assert.equal(run('data.assembly.submitted'),true);
assert.match(nodes.main.innerHTML,/Print full job package/);
run("act('printAsm')");
assert.match(nodes.print.innerHTML,/Hydraulic Cylinder Assembly Report/);
assert.doesNotMatch(nodes.print.innerHTML,/Rod outside diameter/);
run("act('package')");
assert.match(nodes.print.innerHTML,/Complete cylinder job package/);
assert.match(nodes.print.innerHTML,/Rod outside diameter/);
assert.match(nodes.print.innerHTML,/Hydraulic Cylinder Assembly Report/);
assert.doesNotMatch(nodes.print.innerHTML,/00001-01|Repeat finding/);
run("act('review');act('edit');act('assembly')");
assert.match(nodes.main.innerHTML,/Submit the current disassembly revision/);
run("act('home');act('sound')");
assert.equal(run('data.sound'),true);
console.log('PASS: independent assembly records, physical parts handoff, exception hold, separate and combined reports, sound opt-in.');
run("act('reset');act('designer')");
nodes.designerLabel={value:'Coordinator check'};
nodes.designerRequired={checked:true};
run("act('publishForm');act('home');act('job')");
assert.equal(run('data.draftTemplate.rev'),2);
assert.ok(run("allIssues().some(x=>x.id==='f-extra')"));
run("act('designer')");
nodes.designerLabel.value='New label';
run("act('publishForm');act('go:10')");
assert.match(nodes.main.innerHTML,/Coordinator check/);
assert.doesNotMatch(nodes.main.innerHTML,/New label/);
run("delete data.parts[6];partPicked('6',false);act('review')");
assert.match(nodes.main.innerHTML,/rechrome is in the notes/);
run("act('queue')");
assert.match(nodes.main.innerHTML,/Disassembly is still a draft/);
console.log('PASS: template versions, advisory review and exception queue.');
const shares=[];
ctx.window.webkit={messageHandlers:{shareCylinderIQ:{postMessage:value=>shares.push(value)}}};
run("act('reset');act('sampleAll');data.values.tubeY='140.047';data.photos['8-3']='Photo';data.parts[0]='1';act('submit');act('shareDis')");
assert.equal(shares.length,1);
assert.match(shares[0],/Disassembly inspection/);
assert.match(nodes.main.innerHTML,/Internal email on submit/);
console.log('PASS: native PDF share bridge uses the submitted report.');
run("act('home');act('recipients')");
nodes.addRecipient={value:'person@example.com'};
run("act('addRecipient')");assert.match(nodes.main.innerHTML,/Only CLHM addresses/);assert.equal(run('data.mailRoster'),undefined);
nodes.addRecipient.value='sample.name@clmw.ca';
run("act('addRecipient')");assert.match(nodes.main.innerHTML,/sample.name@clmw.ca/);
run("act('removeRecipient:4')");assert.doesNotMatch(nodes.main.innerHTML,/sample.name@clmw\.ca .*Remove/);
console.log('PASS: internal-only recipient preview; no outbound email trigger in prototype.');

let archives=[];
ctx.archiveRecorder=message=>archives.push(message);
run("window.webkit.messageHandlers.archiveCylinderIQ={postMessage:archiveRecorder};act('reset');act('job')");
assert.match(nodes.main.innerHTML,/Manual start/);
run("window.openCylinderJob('59024');act('unlinked')");
assert.equal(run("data.values.job"),"59024");
run("act('reset');act('sampleAll');data.values.tubeY='140.047';data.photos['8-3']='Photo';data.parts[0]='1';act('submit')");
assert.equal(archives.length,1);
assert.equal(archives[0].isSample,true);
assert.equal(archives[0].kind,"disassembly");
assert.equal(archives[0].arrival,"2026-12-03");
assert.match(archives[0].html,/TRAINING SAMPLE/);
assert.doesNotMatch(archives[0].html,/Previous job #|Observations from previous/);
const firstKey=archives[0].key;
assert.equal(archives[0].emailOnSubmit,true);
run("act('archiveDis')");
assert.equal(archives.length,1);
assert.equal(archives[0].exportToFiles,true);
ctx.archiveKey=firstKey;
run("window.archiveCylinderIQResult(archiveKey,true)");
assert.match(nodes.main.innerHTML,/Saved disassembly PDF to Reports/);
console.log('PASS: native workbench manual/voice entry, report archive payload, stable retry identity, and local save receipt.');
ctx.snapshotToTest=archives[0].editorSnapshot;
run("act('newJob');window.reopenCylinderInspection(snapshotToTest)");
assert.equal(run("currentInspection().rev"),1);
assert.equal(run("locked()"),true);
run("act('edit');data.values.tech='Morgan Sample';data.reason='Corrected observation';act('submit')");
assert.equal(run("currentInspection().rev"),2);
assert.equal(archives.at(-1).revision,2);
assert.notEqual(archives.at(-1).key,firstKey);
console.log('PASS: archived revisions can reopen and resubmit without overwriting the previous PDF.');
ctx.archiveKey2=archives.at(-1).key;
ctx.mondayExample={job:'59024',received:'2026-11-10',cyl:'Blade Tip',customer:'Example'};
run("window.archiveCylinderIQResult(archiveKey2,true);act('newJob');window.startCylinderFromMonday(mondayExample)");
assert.equal(run("data.values.received"),"2026-11-10");
assert.equal(run("data.values.cyl"),"Blade Tip");
assert.equal(run("data.values.unit"),undefined);
run("data.values.cyl='Tech entered';window.startCylinderFromMonday(mondayExample)");
assert.equal(run("data.values.cyl"),"Tech entered");
console.log('PASS: explicit Monday prefill never invents empty fields or overwrites active inspection notes.');
run("act('reset');act('sampleAll');act('review')");
assert.match(nodes.main.innerHTML,/Submit & Save PDF/);
const beforeInvalid=archives.length;
run("act('submit')");
assert.equal(archives.length,beforeInvalid);
run("data.values.tubeY='140.047';data.photos['8-3']='Photo';data.parts[0]='1';act('submit')");
const dis=archives.at(-1);
assert.equal(dis.exportToFiles,true);
assert.match(nodes.main.innerHTML,/Save PDF to Files/);
ctx.disKey=dis.key;ctx.disSnapshot=dis.editorSnapshot;
run("window.archiveCylinderIQResult(disKey,false);act('newJob')");
assert.match(nodes.main.innerHTML,/finish saving this inspection/);
run("act('exportDis')");
assert.equal(archives.at(-1).key,dis.key);
assert.equal(archives.at(-1).exportToFiles,true);
assert.equal(dis.emailOnSubmit,true);
assert.equal(archives.at(-1).emailOnSubmit,false); // saving a copy never emails
run("window.archiveCylinderIQResult(disKey,true);act('home')");
assert.match(nodes.main.innerHTML,/Start assembly/);
run("act('newJob');window.reopenCylinderInspection(disSnapshot,true)");
assert.equal(run('view'),'assembly');
assert.match(nodes.main.innerHTML,/E2 00000-01/);
run("act('asstep:2');data.assembly.values.torqueRef='Sample controlled reference';act('review');window.reopenCylinderInspection(disSnapshot,true)");
assert.equal(run('assemblyStep'),2);
assert.equal(run('data.assembly.values.torqueRef'),'Sample controlled reference');
run("act('review');act('edit');act('newJob')");
assert.equal(run('data.editing'),false);
assert.match(nodes.main.innerHTML,/Finish the assembly draft/);
run("act('assembly');act('discardAsm');act('assembly');act('sampleAsm');act('submitAsm')");
const pkg=archives.at(-1), asm=archives.at(-2);
assert.equal(asm.kind,'assembly');
assert.equal(asm.exportToFiles,false);
assert.equal(pkg.kind,'package');
assert.equal(pkg.exportToFiles,true);
assert.equal(asm.emailOnSubmit,false);assert.equal(pkg.emailOnSubmit,true); // the finished job emails the whole package
assert.equal(asm.job,dis.job);
assert.equal(asm.revision,dis.revision);
assert.match(pkg.html,/Complete cylinder job package/);
assert.match(pkg.html,/Hydraulic Cylinder Assembly Report/);
assert.match(pkg.html,/Disassembly inspection/);
console.log('PASS: Submit opens Files after archive, retry keeps the same immutable ID, exact linked assembly resumes with progress, and package saves without a second prompt.');
const checkpoints=[];
ctx.checkpointRecorder=message=>checkpoints.push(message);
run("window.webkit.messageHandlers.checkpointCylinderIQ={postMessage:checkpointRecorder};act('reset');act('sampleAll');data.values.tubeY='140.047';data.photos['8-3']='Photo';data.parts[0]='1';act('submit')");
const anchor=archives.at(-1);ctx.anchor=anchor.key;
run("act('assembly');act('pauseAsm')");
assert.equal(checkpoints.length,0);
assert.match(nodes.main.innerHTML,/Save the submitted disassembly PDF before pausing/);
run("window.archiveCylinderIQResult(anchor,true);act('asstep:2');data.assembly.values.torqueRef='Fictional reference';act('pauseAsm')");
assert.equal(checkpoints.length,1);
assert.equal(checkpoints[0].job,'00000-01');
assert.equal(checkpoints[0].revision,1);
assert.equal(checkpoints[0].action,'save');
ctx.checkpoint=checkpoints[0];
run("act('home');window.assemblyCheckpointResult('old-key',true)");
assert.equal(run('view'),'assembly');
run("window.assemblyCheckpointResult(checkpoint.key,false)");
assert.match(nodes.main.innerHTML,/remains open/);
assert.equal(run('data.assembly.values.torqueRef'),'Fictional reference');
run("act('pauseAsm');window.assemblyCheckpointResult(checkpoint.key,true)");
assert.equal(run('view'),'home');
assert.equal(run('hasDraft()'),false);
run("window.reopenCylinderInspection(checkpoint.snapshot,true)");
assert.equal(run('view'),'assembly');
assert.equal(run('assemblyStep'),2);
assert.equal(run('data.assembly.values.torqueRef'),'Fictional reference');
run("act('discardAsm')");
assert.equal(checkpoints.at(-1).action,'discard');
run("window.assemblyCheckpointResult(checkpoint.key,true)");
assert.equal(run('data.assembly'),null);
assert.equal(run('currentInspection().record.values.job'),'00000-01');
console.log('PASS: pause drafts are anchored to a saved inspection, fail safely, reopen on the last stage, and discard independently.');
const testNodes={},testDisk={},testArchives=[],testDrafts=[],testOpens=[];
let testDiskFull=false;
const docShop={getElementById:id=>testNodes[id]??={innerHTML:'',focus(){}},addEventListener(){},querySelector:()=>null};
const built=html.match(/<script>([\s\S]+)<\/script>/)[1];
function launchShop(){
 const ctx=vm.createContext({document:docShop,localStorage:{getItem:k=>testDisk[k]??null,setItem:(k,v)=>{if(testDiskFull)throw Error('No local storage');testDisk[k]=v},removeItem:k=>delete testDisk[k]},
  window:{localShopTest:true,confirm:()=>true,print(){},webkit:{messageHandlers:{
   archiveCylinderIQ:{postMessage:p=>testArchives.push(p)},checkpointCylinderIQ:{postMessage:p=>testDrafts.push(p)},
   openShopReport:{postMessage:p=>testOpens.push(p)}}}}});
 const run=s=>vm.runInContext(s,ctx);run(built);return run;
}
let shop=launchShop();
assert.match(testNodes.main.innerHTML,/All jobs \(\d/);
shop("act('homeAll')");assert.match(testNodes.main.innerHTML,/PRACTICE 91001-01/);shop("act('homeAll')");assert.doesNotMatch(testNodes.main.innerHTML,/PRACTICE 91001-01/);
shop("act('shopIntake')");
for(const [k,v] of Object.entries({customer:'Fictional mine',unit:'TEST-33',serial:'SIM-33',brand:'Test press',cyl:'Hoist',received:'2026-12-04',carrier:'Test carrier'}))testNodes['shop-'+k]={value:v};
shop("act('shopAdd');act('shopOpen:91003-01')");
assert.equal(shop('data.values.customer'),'Fictional mine');
assert.equal(shop('data.values.job'),'91003-01');
shop("data.values.receiveNote='Practice receiving notes';go(1);act('shopPark')");
assert.match(testNodes.main.innerHTML,/is saved\. Open it any time/);
shop=launchShop();
shop("act('shopOpen:91003-01')");
assert.equal(shop('data.values.receiveNote'),'Practice receiving notes');
assert.equal(shop('index'),1);
shop("window.startCylinderFromMonday({job:'59024',customer:'Live'})");
assert.equal(shop('data.values.job'),'91003-01');
shop("act('shopPark');act('shopOpen:91001-01');act('review');act('submit')");
assert.equal(testArchives.length,0);
shop("data.values.tubeY='140.05';data.photos['8-3']='Practice photo';data.parts[0]='1';act('submit')");
const tdis=testArchives.at(-1);
assert.equal(tdis.exportToFiles,true);
assert.match(testNodes.main.innerHTML,/Saving…/);
shop=launchShop(); // lost the web view before the archive receipt was delivered
const recoveredDis=testArchives.at(-1);
assert.equal(recoveredDis.key,tdis.key);
assert.equal(recoveredDis.exportToFiles,false);
assert.equal(tdis.emailOnSubmit,true);assert.equal(recoveredDis.emailOnSubmit,false); // reopening never emails
assert.equal(recoveredDis.html,tdis.html);
assert.match(testNodes.main.innerHTML,/Resuming local report saving/);
assert.equal(tdis.job,'91001-01');assert.equal(tdis.isSample,true);
assert.match(tdis.html,/TRAINING SAMPLE/);
shop("window.archiveCylinderIQResult("+JSON.stringify(tdis.key)+",true);act('shopPartsHold');act('assembly')");
assert.equal(shop("shopRow('91001-01').stage"),'parts');
assert.match(testNodes.main.innerHTML,/Clear the local parts hold/);
assert.equal(shop('data.assembly'),undefined);
shop("act('shopClearParts');act('assembly');act('sampleAsm');act('pauseAsm')");
const paused=testDrafts.at(-1);
shop("window.assemblyCheckpointResult("+JSON.stringify(paused.key)+",true);act('shopOpen:91001-01')");
assert.equal(shop("shopRow('91001-01').stage"),'assembly');
assert.deepEqual([testOpens.at(-1).job,testOpens.at(-1).assembly],['91001-01',true]);
shop("window.reopenCylinderInspection("+JSON.stringify(paused.snapshot)+",true)");
// Opening another job from the queue saves the open assembly at its step, then switches.
shop("act('asstep:2');view='home';act('shopOpen:91003-01')");
const auto=testDrafts.at(-1);assert.equal(auto.job,'91001-01');assert.equal(shop('data.values.job'),'91001-01');
shop("window.assemblyCheckpointResult("+JSON.stringify(auto.key)+",false)");
assert.equal(shop('data.values.job'),'91001-01');assert.match(testNodes.main.innerHTML,/could not be paused/);
shop("act('shopOpen:91003-01');window.assemblyCheckpointResult("+JSON.stringify(auto.key)+",true)");
assert.equal(shop('data.values.job'),'91003-01');assert.equal(shop('data.values.receiveNote'),'Practice receiving notes');
// An open inspection is parked the same way.
shop("data.values.receiveNote='Edited';view='home';act('shopOpen:91002-01')");
assert.equal(shop('data.values.job'),'91002-01');
shop("act('shopOpen:91003-01')");assert.equal(shop('data.values.receiveNote'),'Edited');
shop("act('shopOpen:91001-01')");assert.equal(testOpens.at(-1).job,'91001-01');assert.equal(testOpens.at(-1).assembly,true);
shop("window.reopenCylinderInspection("+JSON.stringify(auto.snapshot)+",true)");
assert.equal(shop('assemblyStep'),2);assert.equal(shop('view'),'assembly');
shop("view='home';act('shopOpen:91001-01')");assert.equal(shop('view'),'assembly');
shop("act('asstep:4');act('submitAsm')");
const tasm=testArchives.at(-1);
assert.equal(tasm.kind,'assembly');
assert.equal(tasm.exportToFiles,false);
assert.equal(testArchives.filter(p=>p.kind==='package').length,0);
const ack=(p,ok)=>shop("window.archiveCylinderIQResult("+JSON.stringify(p.key)+","+ok+")");
ack(tasm,false);
assert.match(testNodes.main.innerHTML,/assembly PDF: <strong>Needs retry/);
assert.match(testNodes.main.innerHTML,/full package: <strong>Waiting to save/);
shop("view='home';act('shopOpen:91002-01')");assert.equal(shop('data.values.job'),'91001-01');assert.match(testNodes.main.innerHTML,/tap Retry report saving first/);
shop("act('shopReturn')");
assert.equal(shop('data.values.job'),'91001-01');
shop("act('shopRetry')");
assert.equal(testArchives.at(-1).key,tasm.key);
ack(tasm,true);
const tpack=testArchives.at(-1);
assert.equal(tpack.kind,'package');
assert.equal(tpack.exportToFiles,true);assert.equal(tpack.emailOnSubmit,true); // still emails after a retried save
assert.equal(tpack.sourceID,tdis.sourceID);
assert.equal(tpack.job,tdis.job);
assert.equal(JSON.parse(tpack.editorSnapshot).archived[tasm.key],true);
assert.equal(shop("shopRow('91001-01').stage"),'assembled');
shop=launchShop(); // full package existed but its receipt was lost
assert.equal(testArchives.at(-1).key,tpack.key);
assert.equal(testArchives.at(-1).exportToFiles,false);
assert.equal(testArchives.at(-1).html,tpack.html);
ack(tpack,true);
assert.equal(shop("shopRow('91001-01').stage"),'complete');
assert.equal(shop("shopRow('91003-01').stage"),'disassembly');
assert.match(testNodes.main.innerHTML,/full package: <strong>Saved on device/);
shop("act('edit');data.values.tech='Sample';data.reason='Practice edit'");
testDiskFull=true;
const beforeStorageFailure=testArchives.length;
shop("act('submit')");
assert.equal(testArchives.length,beforeStorageFailure);
assert.equal(shop('data.revisions.length'),1);
assert.equal(shop('data.editing'),true);
assert.match(testNodes.main.innerHTML,/Your draft is still open/);
testDiskFull=false;
console.log('PASS: standalone offline intake, parked jobs, staged parts hold, checkpoint reopening, ordered PDF saves, retry, relaunch and storage-full protection.');

const disPrint=tdis.html, asmPrint=tasm.html, bothPrint=tpack.html;
assert.match(disPrint,/Disassembly inspection/);
assert.match(disPrint,/<h2><span>1[01]<\/span>Parts &amp; repairs<\/h2><table class="rTable/);
assert.match(asmPrint,/rKicker">Assembly</);
assert.match(asmPrint,/Verified OEM document \/ revision/);
assert.equal((bothPrint.match(/class="rNext"/g)??[]).length,2);
for (const p of [tdis,tasm,tpack]) {
 assert.doesNotMatch(p.archivalIdentityHTML,/class="clhmReport"/);
 assert.match(p.archivalIdentityHTML,/CLHM ·/);
 assert.match(p.html,/NOT A PRODUCTION OR RELEASE RECORD/);
}
assert.equal(recoveredDis.archivalIdentityHTML,tdis.archivalIdentityHTML);
assert.equal(shop("reportChunks('🛠'.repeat(451)).join('')"),'🛠'.repeat(451));
assert.ok(shop("reportChunks('line\\n'.repeat(70)).every(x=>x.split('\\n').length<=7)"));
const revised=shop(`(() => {
 const src=snapshot(currentInspection()), v=src.record.values;
 v.findings='<script>NOT EXECUTABLE</script>';
 v.receiveNote='x'.repeat(1250)+' Last recorded line.';
 src.record.photos={'1-0':'Illustrative photo','video-1':'test.mp4'};
 src.record.photoImages={'1-0':'data:image/jpeg;base64,AAAA','video-1':'https://example.invalid/media'};
 src.record.none=false;
 src.record.parts={0:1,1:'',2:0,22:2};
 src.record.other='Shim & washer';
 return styledReport('disassembly',src);
})()`);
assert.match(revised,/&lt;script&gt;NOT EXECUTABLE&lt;\/script&gt;/);
assert.match(revised,/rHero/);
assert.match(revised,/Last recorded line/);
assert.match(revised,/Shim &amp; washer/);
assert.doesNotMatch(revised,/Gland bushing|example\.invalid/);
assert.equal((revised.match(/<img /g)??[]).length,1);
const holdPrint=shop(`(() => {const a=snapshot(latestAssembly());a.outcome='Hold for correction';return styledReport('assembly',null,a)})()`);
assert.match(holdPrint,/HOLD FOR CORRECTION · NOT RELEASED/);
const picture='data:image/jpeg;base64,'+'QUJD'.repeat(50);
ctx.picture=picture;
const photoReport=JSON.parse(run(`(()=>{
 const x=snapshot(currentInspection());
 Object.assign(x.record,{photos:{'4-0':'Photo','4-x1':'Photo'},photoImages:{'4-0':picture,'4-x1':picture},photoNotes:{'4-x1':'Score <2 in> from the eye'},photoDamage:{'4-0':[{type:'Scoring',note:'Deep <310 mm>',closeup:picture}]},videos:{4:[{id:'clip',seconds:18.2,frames:[picture,picture,picture,picture]}]}});
 const text=encodeSnapshot({a:picture,b:[picture]});
 return JSON.stringify({html:styledReport('disassembly',x),files:reportVideoFiles('disassembly',x),copies:text.split(picture).length-1,back:decodeSnapshot(text),plain:decodeSnapshot('{"a":1}')});
})()`));
assert.match(photoReport.html,/Score &lt;2 in&gt; from the eye/);
assert.match(photoReport.html,/Video DV-01<\/span> Rod inspection, 0:18/);
assert.match(photoReport.html,/Damage found[\s\S]*D-001[\s\S]*Deep &lt;310 mm&gt;[\s\S]*let oil leak/);
assert.ok(photoReport.html.indexOf('Damage found')<photoReport.html.indexOf('Rod inspection'));
assert.match(photoReport.html,/Scoring, close up/);
assert.match(photoReport.html,/Missing: Overall as received, Ports and unit tag/);
assert.deepEqual(photoReport.files,[{id:'clip',name:'DV-01 Rod inspection'}]);
assert.equal(photoReport.copies,1); // one stored copy, however many times it is used
assert.deepEqual(photoReport.back,{a:picture,b:[picture]});
assert.deepEqual(photoReport.plain,{a:1});
const helper=JSON.parse(run(`(()=>{
 const keep={data,limits};
 const checks=(values,parts={},more={})=>{data={...blank(),values,parts,...more};return shopChecks().map(c=>c.text)};
 const out={
  fine:checks({rodUnit:'mm',rodOD:'90',rodX:'76.011',rodY:'76.03',rodOAL:'820',chromeL:'620',headUnit:'mm',headX:'90.12',headY:'90.15',critUnit:'mm',stroke:'480',retracted:'860',extended:'1340',rodNote:'Reuse seals. No scoring.'}),
  inch:checks({rodUnit:'in',rodOD:'3.5',headUnit:'mm',headX:'88.95',headY:'88.98'}),
  typo:checks({tubeUnit:'mm',tubeX:'140.03',tubeY:'104.03',critUnit:'mm',stroke:'480',retracted:'860',extended:'1304'}),
  parts:checks({findings:'Replace seal kit and spherical bearing.'},{0:'1'}),
  chrome:checks({rodNote:'Threads good. Rod scored near eye.',headNote:'Grooves intact.'}),
  chromeMark:checks({headNote:'Grooves intact.'},{},{photoMarks:{'4-0':{marks:[{tool:'damage',type:'Scoring'}]}}}),
  chromeDone:checks({rodNote:'Rod scored near eye.',headNote:'Gland bushing has light scoring.'}),
  chromeNone:checks({rodNote:'No scoring on chrome. Threads pitted.'}),
  bent:checks({rodNote:'Rod bent at mid-stroke.'}),
bentIn:checks({rodUnit:'in',runout:'0.015',pistonNote:'Wear on one side.'}),
  bentMm:checks({rodUnit:'mm',runout:'0.015',pistonNote:'Wear on one side.',headNote:'Bushing checked.'}),
  straight:checks({rodUnit:'in',runout:'0.014'}).concat(checks({rodUnit:'mm',runout:'0.014'})),
  bushing:checks({headNote:'Gland bushing worn.'}),
  bore:checks({tubeNote:'Scored along bore.'}),
  piston:checks({pistonNote:'Scoring on OD.'}),
  dirt:checks({tearNote:'Metal shavings in oil.'}),
  linksDone:checks({tubeNote:'Bore scored.',pistonNote:'Wear rings scored.',tearNote:'Metal in oil.',headNote:'Bushing worn.',rodNote:'Chrome clean. Not bent.',findings:'Hone bore. Flush system.'}),
  linksNone:checks({tubeNote:'No scoring in bore.',pistonNote:'Not scored.',tearNote:'No debris.',rodNote:'Threads scored.'}),
  crack:checks({ndtRod:'Crack at toe of weld',ndtHead:'No reportable indications recorded',findings:'Reseal.'})
 };
 limits={tubeOval:'0.05',rodGap:'0.1'};
 out.limit=checks({tubeUnit:'mm',tubeX:'140.03',tubeY:'140.13'});
 out.limitInch=checks({tubeUnit:'in',tubeX:'5.513',tubeY:'5.516'});
 out.gap=checks({rodUnit:'mm',rodOD:'90',headUnit:'mm',headX:'90.12',headY:'90.15'});
 data=keep.data;limits=keep.limits;
 const f=(a,b,all=true)=>sameFacts(a,b,all);
 out.facts={
  tidy:f('rod has scorring 310 mm frm eye, crome is chiped','The rod has scoring 310 mm from the eye. The chrome is chipped.'),
  number:f('scoring 310 mm from eye','Scoring 301 mm from the eye.'),
  unit:f('runout 0.03 mm','Runout is 0.03 in.'),
  added:f('rod scored','The rod is scored and pitted.'),
  flipped:f('no cracks found in rod','Cracks were found in the rod.'),
  kept:f('no cracks found in rod','No cracks were found in the rod.'),
  dropped:f('rod scored. gland leaking','The rod is scored.'),
  safe:f('rod polished','The rod was polished and is safe.'),
  plain:f('No noteable damage','There is no notable damage.'),
  undamaged:f('No noteable damage','The cylinder is undamaged.'),
  places:f('No noteable damage','No damage was found on the rod or tube.'),
  doubt:f('Maybe some scraping on tube','There may be some scraping on the tube.'),
  certain:f('Maybe some scraping on tube','There is some scraping on the tube.'),
  basic:basicTidy('no noteable damage')+basicTidy('Cylinder looks like it’s in ok shape. maybe some scraping on tube'),
  shorter:f('Rod: Scoring.\\nTube: Light polish.','The rod has scoring.',false)
 };
 return JSON.stringify(out);
})()`));
assert.deepEqual(helper.fine,[]);assert.deepEqual(helper.inch,[]);
assert.match(helper.typo.join('|'),/Tube bore: X and Y are 36 mm apart/);assert.doesNotMatch(helper.typo.join('|'),/but the stroke/);
assert.deepEqual(helper.parts,['Spherical bearing is in the notes but not selected in Parts & Repairs.']);
for(const x of [helper.chrome,helper.chromeMark])assert.deepEqual(x,['Chrome damage is recorded on the rod. Inspect the gland bushing for scoring and note its condition.']);
assert.deepEqual(helper.chromeDone,[]);assert.deepEqual(helper.chromeNone,[]);
assert.equal(helper.bent.length,2);assert.match(helper.bent.join(),/gland bushing.*piston/);assert.match(helper.bentIn.join('|'),/Runout is 0.015 in\. .*bent rod\.\|The rod looks bent. Inspect the gland bushing/);
assert.equal(helper.bentMm.length,1);assert.match(helper.bentMm[0],/Runout is 0.015 in\. The shop treats 0.015 in or more/);assert.deepEqual(helper.straight,[]);
assert.match(helper.bushing.join(),/Inspect the rod chrome/);assert.match(helper.bore.join(),/wear rings/);assert.match(helper.piston.join(),/Inspect the tube bore/);assert.match(helper.dirt.join(),/Contamination was found/);
for(const x of [helper.bushing,helper.piston])assert.equal(x.length,1);
assert.equal(helper.bore.length,2);assert.match(helper.bore[1],/After honing/);assert.equal(helper.dirt.length,2);assert.match(helper.dirt[1],/flush the system/);
assert.deepEqual(helper.linksDone,[]);assert.deepEqual(helper.linksNone,[]);
assert.equal(helper.crack.length,1);assert.match(helper.crack[0],/Rod-eye weld has an NDT result/);
assert.match(helper.limit.join(),/out of round by 0.1 mm. Your limit is 0.05 mm/);assert.match(helper.limitInch.join(),/out of round by 0.003 in. Your limit is 0.002 in/);
assert.match(helper.gap.join(),/clearance is 0.15 mm. Your limit is 0.1 mm/);
assert.deepEqual(helper.facts,{tidy:true,number:false,unit:false,added:false,flipped:false,kept:true,dropped:false,safe:false,plain:true,undamaged:true,places:false,doubt:true,certain:false,basic:'No notable damage.Cylinder looks like it’s in ok shape. Maybe some scraping on tube.',shorter:true});
console.log('PASS: shop assistant checks readings, limits, units and parts; drafts that change a fact are refused.');
const watch=JSON.parse(run(`(()=>{
 const keep={data,jobHistory,watchNotes};
 const job=(key,serial,cyl,rodNote,chosen,sample)=>historyRow({record:{values:{job:key,serial,cyl,brand:'EX 300',rodNote,findings:'F'+key},parts:chosen,photoDamage:{'5-0':[{type:'Pitting'}]},sampleData:sample}},key);
 jobHistory=[job('1','A-1001','Bucket','Scoring near eye. No cracks.',{0:'1',2:'1'}),job('2','a1001','Bucket cylinder','Scored again',{}),job('3','B2','Bucket','Scored',{}),job('4','C3','bucket','Clean',{}),job('5','A-1001','Boom','Bent rod',{}),job('6','A-1001','Bucket','Bent rod',{},true)];
 watchNotes=[{id:'n',cyl:'Bucket',brand:'ex-300',i:6,text:'Check wiper'},{id:'m',cyl:'Boom',brand:'',i:4,text:'Other'}];
 data={...blank(),localID:'now',values:{job:'9',serial:'A1001',cyl:'Bucket',brand:'EX-300'}};
 const out=watchFor();const page=watchUI(4),card=historyUI();
 ({data,jobHistory,watchNotes}=keep);
 return JSON.stringify({items:out.items.map(x=>x.text+'|'+x.why+(x.again?'|again':'')),card,page});
})()`));
assert.deepEqual(watch.items.filter(x=>!/Shop history/.test(x)),['Check wiper|Shop note for ex-300 Bucket cylinders','Tube: pitting|Found on 2 of 2 past jobs for this cylinder|again','Rod: scoring|Found on 2 of 2 past jobs for this cylinder|again','Rod-eye bushing needed|Found on 1 of 2 past jobs for this cylinder','Tube: pitting|Found on 2 of 2 past jobs for similar cylinders|again']);
assert.match(watch.card,/2 past jobs<|2 past jobs for bucket/);assert.match(watch.card,/1 other past job on this machine/);assert.match(watch.card,/Rod: scoring<\/b> <span class="count">2 of 2/);assert.doesNotMatch(watch.card,/Practice/);assert.match(watch.page,/Rod: scoring/);assert.doesNotMatch(watch.page,/pitting|wiper/);
assert.ok(run('jobHistory.length')>0); // submitting a job adds it to the history
const lessons=JSON.parse(run(`JSON.stringify([['Bucket','CAT 6015B'],['Bucket','349F'],['bucket cylinder',''],['Stick','390F'],['Hoist','777F'],['Bucket','PC 2000'],['Boom','349'],['Boom truck','390'],['Boom lift',''],['Steering','777G'],['Steering','988K'],['Steering','938'],['Front suspension','775'],['Blade lift','D8T'],['Lift','D155'],['Ripper lift','D9'],['Forklift','D8'],['','6015']].map(([cyl,brand])=>shopLessons({cyl,brand}).map(x=>x.i+' '+x.text.slice(0,22)).join('|')))`));
assert.deepEqual(lessons,['3 The nut often seizes o|4 Check the rod threads |6 Check the gland bushin','4 Check runout first. Ex|6 Check the gland bushin','4 Check the chrome and r|6 Check the gland bushin','3 Check the piston nut. |4 Check runout first.','4 Check the bushings or ','4 Check runout first. Ex|6 Check the gland bushin','','4 Check the bushings or ','4 Check the bushings or ','4 Check the ball studs a','3 Check that the piston ','','3 Check the charge valve|4 Check the chrome close','4 Check runout first. Ne','','','','']);
run("act('watch')");assert.match(nodes.main.innerHTML,/6015 bucket/);run("act('go:0')");
console.log('PASS: watch-for uses shop notes and past jobs, keeps practice jobs apart, and flags recurring issues.');
const ndt=JSON.parse(run(`(()=>{const jpg='data:image/jpeg;base64,AAAA',d={...blank(),values:{job:'1',ndtRod:'Rod NDT text',ndtEye:'Eye NDT text'},photos:{'4-0':'a','8-3':'b','8-7':'c','8-x9':'d'},photoImages:{'4-0':jpg,'8-3':jpg,'8-7':jpg,'8-x9':jpg}};
 const html=styledDisassembly({rev:1,reason:'',record:d},false),part=(a,b)=>html.slice(html.indexOf('>'+a+'<'),b?html.indexOf('>'+b+'<'):undefined);
 return JSON.stringify({rod:part('Rod inspection','Tube inspection'),tube:part('Tube inspection','Head / gland'),dims:part('Critical dimensions'),n:html.split(jpg).length-1})})()`));
assert.match(ndt.rod,/Rod NDT text/);assert.match(ndt.rod,/Rod-eye weld #2 \(NDT\)/);assert.doesNotMatch(ndt.rod,/Eye flange/);
assert.match(ndt.tube,/Eye NDT text/);assert.match(ndt.tube,/Eye flange #2 \(NDT\)/);
assert.match(ndt.dims,/Extra photo/);assert.doesNotMatch(ndt.dims,/NDT text/);assert.equal(ndt.n,4); // every photo once
console.log('PASS: extra photos, notes and video stills in the report; missing photos listed; each photo stored once.');
console.log('PASS: branded disassembly, assembly and package; parts filtering, long notes, photo guards, revision identity and QC hold presentation.');
if(process.env.INSPECTS_RENDER_FIXTURES) {
  const out=process.env.INSPECTS_RENDER_FIXTURES;
  fs.mkdirSync(out,{recursive:true});
  for(const [name,payload] of Object.entries({disassembly:tdis,assembly:tasm,package:tpack})) {
    fs.writeFileSync(out+'/'+name+'.html','<!doctype html><meta charset="utf-8">'+payload.html);
    fs.writeFileSync(out+'/'+name+'-legacy.html',payload.archivalIdentityHTML);
  }
}

// Dashboard queries preserve the local register, scope results, and prioritize holds.
const queueFixtures = Object.freeze([
 {job:'91025-01',customer:'Sample A',unit:'DEMO-A',serial:'PIN-25',cyl:'Steering',stage:'parts'},
 {job:'91015-01',customer:'Sample B',unit:'DEMO-B',serial:'PIN-15',cyl:'Bucket',stage:'held'},
 {job:'91005-01',customer:'Sample A',unit:'DEMO-C',serial:'PIN-05',cyl:'Bucket',stage:'complete'}
]);
const q = (query,category) => shop('JSON.stringify(shopResults('+JSON.stringify(queueFixtures)+','+JSON.stringify(query)+','+JSON.stringify(category)+').map(x=>x.job))');
assert.deepEqual(JSON.parse(q('','all')),['91015-01','91025-01','91005-01']);
assert.deepEqual(JSON.parse(q('sample a','handoff')),['91025-01']);
assert.deepEqual(JSON.parse(q('PIN-05','filed')),['91005-01']);
assert.deepEqual(JSON.parse(q(' BUCKET   DEMO-B ','hold')),['91015-01']);
assert.deepEqual(JSON.parse(q('DEMO-B','filed')),[]);
const originalRows = shop('JSON.stringify(readShop())');
shop("view='home';act('shopFilter:hold')");
assert.match(testNodes.main.innerHTML,/class="shopHub"/);
assert.match(testNodes.main.innerHTML,/aria-pressed="true"/);
assert.match(testNodes.main.innerHTML,/Made-up jobs for trying things out/);
assert.equal(shop('JSON.stringify(readShop())'),originalRows);
console.log('PASS: dashboard searches, accurate stage classification, hold-first order, and no register mutations.');

/* Jobs saved by earlier builds must open, edit and submit in this one. Add a file per storage change; never edit an old one. */
for(const file of fs.readdirSync('ios/tests').filter(f=>/^saved-jobs-build-\d+\.json$/.test(f))){
 const saved=JSON.parse(fs.readFileSync('ios/tests/'+file,'utf8')),store={...saved.storage},page={},out=[],opened=[];
 const c=vm.createContext({document:{getElementById:i=>page[i]??={innerHTML:'',focus(){},classList:{add(){},remove(){}}},addEventListener(){}},
  localStorage:{getItem:k=>store[k]??null,setItem:(k,v)=>{store[k]=String(v)},removeItem:k=>delete store[k]},
  window:{localShopTest:true,confirm:()=>true,print(){},webkit:{messageHandlers:{archiveCylinderIQ:{postMessage:p=>out.push(p)},checkpointCylinderIQ:{postMessage:p=>out.push(p)},openShopReport:{postMessage:p=>opened.push(p)}}}}});
 vm.runInContext(html.match(/<script>([\s\S]+)<\/script>/)[1],c);const r=s=>vm.runInContext(s,c);
 assert.deepEqual(JSON.parse(r("JSON.stringify(readShop().map(x=>x.job+' '+x.stage).sort())")),['91001-01 assembly','91002-01 disassembly','91003-01 disassembly','91395-01 intake','91396-01 intake']);
 // The job that was open is still open, with its photo.
 assert.equal(r('data.values.job'),'91002-01');assert.equal(r('data.values.tearNote'),'Oil was contaminated.');assert.match(r("data.photoImages['3-0']"),/^data:image/);
 // The parked draft.
 r("act('shopOpen:91003-01')");assert.equal(r('data.values.receiveNote'),'No noteable damage');assert.equal(r('data.values.ndtRod'),'Pass');assert.equal(r('data.values.cyl'),'Bucket cylinder');
 // The submitted job: assembly step, photo, note and damage kept, then corrected and resubmitted.
 r("act('shopOpen:91001-01')");assert.equal(opened.at(-1).job,'91001-01');
 r('window.reopenCylinderInspection('+JSON.stringify(saved.checkpoint)+',true)');assert.equal(r('assemblyStep'),2);assert.ok(r('data.assembly.values.boreNotes'));
 r("act('discardAsm')");r('window.assemblyCheckpointResult('+JSON.stringify(out.at(-1).key)+',true)');
 // A correction waits while another job is open, comes back as it was, and can be cancelled without touching the report.
 r("act('edit');data.values.tearNote='Corrected';act('home');act('shopOpen:91002-01')");assert.equal(r('data.values.job'),'91002-01');assert.equal(r("correcting('91001-01')"),true);
 r("act('home');act('shopOpen:91001-01')");assert.equal(r('data.editing&&data.values.tearNote'),'Corrected');
 const marks=r('JSON.stringify(data.photoMarks)');assert.match(marks,/Near eye/);
 r("data.photoMarks={};act('cancelEdit')");assert.equal(r('JSON.stringify(data.photoMarks)'),marks);assert.equal(r("'beforeEdit' in data"),false);
 r("act('edit');delete data.beforeEdit;act('cancelEdit')");assert.equal(r('JSON.stringify(data.photoMarks)'),marks);
 assert.equal(r('locked()&&data.revisions.length===1&&data.values.tearNote===currentInspection().record.values.tearNote'),true);
 r("act('edit');data.reason='Resubmitted';data.values.tech='Me';data.parts[0]='2';act('submit')");
 assert.equal(r('data.revisions.length'),2);
 const sent=out.at(-1);assert.equal(sent.kind,'disassembly');assert.match(sent.html,/Weld note/);assert.match(sent.html,/Near eye/);assert.equal(sent.html.includes(Buffer.from('saved photo weld').toString('base64')),true);
}
/* Where the app keeps its data on the device. Changing any of these would hide every saved job. */
const nativeApp=fs.readFileSync('ios/CylinderIQ/CylinderIQApp.swift','utf8');
assert.match(nativeApp,/0x25,0xd6,0x83,0x8c,0x81,0x11,0x46,0x36,0xb0,0x35,0x44,0xf3,0x87,0x06,0xd4,0x92/);assert.match(nativeApp,/InspectionWorkspaces/);assert.match(nativeApp,/StandaloneShopTest/);
assert.match(fs.readFileSync('ios/CylinderIQ.xcodeproj/project.pbxproj','utf8'),/PRODUCT_BUNDLE_IDENTIFIER = "?ca\.clmw\.cylinderiq"?;/);
assert.match(html,/clhm-inspect-photos-v1/);
console.log('PASS: jobs saved by earlier builds open, edit and resubmit; storage locations are unchanged.');
/* Typing "Bucket cylinder" as the type must not print "Bucket cylinder cylinder" anywhere. */
assert.equal(/v\.cyl\+' cylinder/.test(html),false);

/* Readings, notes, photos and parts that do not agree. The first case is what a real test job contained. */
const flags=JSON.parse(run(`(()=>{
 const keep={data,limits};limits={};
 const mark=(type,note='')=>({marks:[{tool:'damage',type,note}]});
 const check=(values,more={})=>{data={...blank(),values,...more};return shopChecks().filter(c=>c.entry).map(c=>c.text)};
 const job={rodUnit:'in',rodOD:'3',rodOAL:'22',chromeL:'19',runout:'0.015',rodRa:'0.02',rodX:'1.6',rodY:'1.599',rodBX:'1.5',rodBY:'1.5',rodNote:'Chrome not damaged, threads need to be repaired, rod is bent',ndtThread:'Threads are ok',ndtRod:'Eyes are good',
  tubeUnit:'in',tubeOD:'7',tubeX:'5',tubeY:'4.99',tubeEyeX:'0',tubeEyeY:'0',tubeBX:'0',tubeBY:'0',tubeNote:'Tube in great shape - no damage noted.',headUnit:'in',headX:'3',headY:'3',headNote:'Gland in good shape',
  pistonUnit:'in',pistonX:'5',pistonY:'5',pistonNote:'Grooves are damaged',critUnit:'in',stroke:'20',retracted:'12',extended:'19',findings:'Recommend full repair.'};
 const more={parts:{0:'1',1:'1',6:'1'},photoNotes:{'4-0':'Recommend rechrome','7-0':'Damaged threads'},photoMarks:{'4-0':mark('Scoring','Light scoring')}};
 const out={real:check(job,more)};
 data.photoMarks=more.photoMarks;const {photoMarks,...record}=data;record.photoDamage={'4-0':[{type:'Scoring',note:'Light scoring'}]};
 out.report=styledDisassembly({rev:1,reason:'Test',record});
 out.clean=check({rodNote:'Chrome scored, threads good.',ndtThread:'No reportable indications recorded',tubeNote:'Bore scored.',pistonNote:'Grooves good. Threads damaged.',headNote:'No damage noted'},{parts:{6:'1'},photoNotes:{'4-0':'Scoring near eye','7-0':'Damaged threads'},photoMarks:{'4-0':mark('Scoring'),'5-0':mark('Bore damage')}});
 out.mixed=check({rodNote:'Chrome good near eye. Chrome chipped at gland end.'},{parts:{6:'1'}});
 out.all=check({tubeNote:'No damage noted.'},{photoMarks:{'5-0':mark('Bore damage')}});
 out.weld=check({ndtHead:'No reportable indications recorded',findings:'Crack at weld.'},{photoMarks:{'8-4':mark('Crack')}});
 const av={glandSpec:'100',glandActual:'60',glandUnit:'ft-lb',tech:'A',qcBy:'a'};out.asm=assemblyChecks(av).map(c=>c.text);
 out.asmReport=styledAssembly({sourceRev:1,identity:job,parts:[],entry:{values:av,parts:{},notes:{},photoImages:{}},sampleData:true,outcome:'Meets recorded QC criteria'});
 out.answers=styledDisassembly({rev:1,reason:'',record:{...blank(),values:{...job,plugs:'No'}}});
 data=keep.data;limits=keep.limits;return JSON.stringify(out)})()`));
for(const x of [/Chrome not damaged”, but scoring is marked on a photo, a photo note says “Recommend rechrome” and Rod rechrome is selected/,/threads need to be repaired”, but the NDT result for the rod thread end is “Threads are ok”/,/^Eye bore X, Eye bore Y, Bearing ID X and Bearing ID Y are recorded as 0\. If you couldn’t measure, tap Can’t measure instead\.$/,/“Damaged threads”, but the piston note does not mention the threads/,/Rod outside diameter .* not smaller/,/Piston .* not smaller/])assert.ok(flags.real.some(t=>x.test(t)),String(x));
// The customer sees the entries, never the app's opinion of them. An answer of No is a finding, so it stays.
for(const text of [flags.report,flags.asmReport]){assert.doesNotMatch(text,/Items to look at|does not mention|not smaller than|recorded as 0|but the|The rod note says|% below|same person/)}
assert.match(flags.answers,/Items to look at/);assert.match(flags.answers,/Ports plugged as received\?/);assert.doesNotMatch(flags.answers,/The shop treats|stroke is/);
assert.deepEqual(flags.clean,[]);assert.deepEqual(flags.mixed,[]);
assert.deepEqual(flags.all,['The tube note says “No damage noted”, but bore damage is marked on a photo.']);
assert.ok(flags.weld.some(t=>/head-flange weld .* crack is marked/.test(t)));
assert.equal(flags.asm.length,2);
console.log('PASS: entries that do not agree are flagged to the technician only, never in a report.');

/* Whatever is sent out never says that a report was corrected. */
const quiet=JSON.parse(run(`(()=>{const keep=data;data=blank();view='form';review=false;act('sampleAll');data.values.received='2026-12-04';data.values.tubeY='140.047';data.photos['8-3']='Photo';data.parts[0]='1';const x={record:snapshot(data),rev:7,reason:'Changed the bore size'};
 const a={sourceRev:7,identity:x.record.values,parts:[],entry:{values:{},parts:{},notes:{},photoImages:{}},sampleData:true,outcome:'Meets recorded QC criteria'};
 const out=[styledReport('disassembly',x,a),styledReport('assembly',x,a),styledReport('package',x,a),scope(x)];data=keep;return JSON.stringify(out)})()`));
for(const text of quiet){const words=text.replace(/<style>[\s\S]*?<\/style>/g,'').replace(/<[^>]+>/g,' ').replace('Verified OEM document / revision','');assert.doesNotMatch(words,/\brev(ision|ised)?s?\b|Changed the bore size|correction/i)}
const mail=fs.readFileSync('ios/CylinderIQ/ReportEmailView.swift','utf8').split('private extension ArchivedReport')[1].split(/^}/m)[0],names=/var exportFilename[\s\S]*?\n    }/.exec(fs.readFileSync('ios/CylinderIQ/ReportLibrary.swift','utf8'))[0];
assert.doesNotMatch(mail,/revision/i);assert.doesNotMatch(names,/revision/i);assert.doesNotMatch(fs.readFileSync('ios/CylinderIQ/ReportPDF.swift','utf8'),/revision \\\(/);
console.log('PASS: reports, emails and file names never mention revisions.');

/* The first page answers the main questions: photo, recommendation, reported problem, repairs. */
const first=JSON.parse(run(`(()=>{const make=(values,more={})=>styledDisassembly({rev:1,reason:'',record:{...blank(),values,photoImages:{'1-0':'data:image/jpeg;base64,/9j/AAAA'},photos:{'1-0':'Photo'},...more}});
 return JSON.stringify([make({cyl:'Bucket cylinder',findings:'Recommend full repair.',symptom:'Leaking.',rodUnit:'in',rodX:'1.6',rodY:'1.599',rodBX:'1.5'},{parts:{0:'1',1:'1',4:'2'}}),make({findings:'Long. '.repeat(120)}),make({findings:'Weld cracked.'},{photoDamage:{'1-0':[{type:'Crack',note:''}]}})])})()`));
assert.ok(first[0].indexOf('rTop')<first[0].indexOf('Parts &')&&first[0].includes('Recommend full repair.')&&first[0].includes('Leaking.'));
assert.match(first[0],/Rod-eye bore, X \/ Y<\/small><b>1\.6 \/ 1\.599 in/);assert.match(first[0],/Bearing ID, X \/ Y<\/small><b>1\.5 \/ — in/);
assert.equal(first[0].match(/Overall as received/g).length>=1&&!first[0].includes('>As received<'),true);
for(const x of first.slice(1)){assert.doesNotMatch(x,/class="rTop/);assert.match(x,/>As received</);assert.match(x,/class="rFinding"/)}
console.log('PASS: the report opens with the photo, recommendation and repairs; long findings and marked photos keep their full space.');

/* Old seals: optional, one tap each, reminders for the technician and plain words in the report. */
const seals=JSON.parse(run(`(()=>{const keep=data,out={};data=blank();data.sampleData=true;index=3;
 const need=missing(3).length;out.view=sealsView();const legacy=disassemblyHTML({rev:1,record:data});
 pickSeal('sealRod',0);pickSeal('sealRod',1);pickSeal('sealRod',5);out.rod=data.values.sealRod;
 pickSeal('sealPiston',2);out.same=missing(3).length===need;
 const seen=()=>shopChecks().filter(c=>c.from===3);out.checks=seen().map(c=>c.i+c.text);out.entry=seen().some(c=>c.entry);
 out.report=styledDisassembly({rev:1,reason:'',record:data});out.legacyHas=disassemblyHTML({rev:1,record:data}).includes('Worn or squeezed on one side');
 Object.assign(data.values,{runout:'0',headNote:'Bushing worn.',tubeNote:'Bore not bulged.',findings:'Oil ran hot.'});out.done=seen().length;
 pickSeal('sealRod',0);out.normal=data.values.sealRod;pickSeal('sealRod',0);out.cleared='sealRod' in data.values;
 const texts=(values)=>{data={...blank(),values};return shopChecks().filter(c=>c.from===3).map(c=>c.i)};
 out.stay=[texts({sealRod:'Swollen or soft',findings:'Rod seal leaking oil.'}),texts({sealRod:'Scratched or grooved',rodNote:'Threads scored.'}),texts({sealRod:'Rolled or twisted'}),texts({sealPiston:'Rolled or twisted'})];
 out.bent=texts({sealRod:'Worn or squeezed on one side',sealPiston:'Worn or squeezed on one side',rodUnit:'in',runout:'0.02'});out.told=texts({sealRod:'Swollen or soft',findings:'Wrong oil used.'});data=blank();data.sampleData=true;
 pickSeal('sealPiston',2);out.back=(()=>{data.values={};return disassemblyHTML({rev:1,record:data})===legacy})();
 pickSeal('job',1);pickSeal('sealRod',99);data.values.sealRod='<b>x</b>; Cut or nicked';out.odd=sealFacts(data.values);data=keep;return JSON.stringify(out)})()`));
assert.equal(seals.rod,'Worn or squeezed on one side; Hard or dark all over');assert.equal(seals.same,true);assert.equal(seals.view.match(/data-act="seal:/g).length,18);
assert.deepEqual(seals.checks.map(x=>parseInt(x)),[4,6,5,10]);assert.equal(seals.entry,false);assert.equal(seals.done,0);
assert.match(seals.report,/Rod seal, as removed<\/small><b>Worn or squeezed on one side; Hard or dark all over/);assert.doesNotMatch(seals.report,/side loading|too much clearance|ran too hot|can mean/);
assert.deepEqual(seals.stay,[[10],[4],[6],[7]]);assert.deepEqual(seals.bent,[]);assert.deepEqual(seals.told,[]);
assert.equal(seals.legacyHas,true);assert.equal(seals.back,true);assert.equal(seals.normal,'Normal wear');assert.equal(seals.cleared,false);assert.equal(seals.odd.length,1);assert.equal(seals.odd[0].value,'Cut or nicked');
console.log('PASS: old seals are optional, remind the technician what to check, and show the customer only what was seen.');

/* Repair guidance: reminders only, cleared once dealt with, quiet on a healthy cylinder, and never in a report. */
const guide=JSON.parse(run(`(()=>{const keep=[data,limits];limits={};const c=(values,parts={},more={})=>{data={...blank(),values,parts,...more};return shopChecks().map(x=>x.text).join('|')};
 const out={smooth:c({rodRa:'0.02'}),rough:c({tubeRa1:'0.9'}),fine:c({rodRa:'0.2',tubeRa1:'0.05',tubeRa2:'0.4',tubeNote:'No scoring in bore. Not bulged.',tearNote:'Gland not stuck. No contamination.',symptom:'Slow.',rodNote:'Chrome good.'}),
 bulge:c({tubeNote:'Tube is bulged near port.'}),bulgeDone:c({tubeNote:'Tube is bulged.'},{11:'1'}),bore:c({tubeNote:'Bore pitted.'}),eye:c({tubeNote:'Eye bushing scored.'}),bored:c({tubeNote:'Bore pitted, needs honing.'}),
 stuck:c({tearNote:'Gland seized in tube.'}),dirty:c({tearNote:'Oil was contaminated.'}),dirtyDone:c({tearNote:'Oil was contaminated.',findings:'Flush system.'}),drift:c({symptom:'Boom drifts down.'}),driftDone:c({symptom:'Boom drifts down.',findings:'Check holding valve.'}),
 crack:c({},{},{photoMarks:{'4-0':{marks:[{tool:'damage',type:'Crack'}]}}})};
 data={...blank(),values:{rodRa:'0.02',tubeNote:'Bulged.',tearNote:'Gland seized. Oil contaminated.',symptom:'Drifts.'}};data.sampleData=true;out.report=styledDisassembly({rev:1,reason:'',record:data});
 limits={rodRa:'0.6'};out.own=c({rodRa:'0.5'});[data,limits]=keep;return JSON.stringify(out)})()`));
assert.match(guide.smooth,/micro-inches/);assert.match(guide.rough,/0\.4 µm or less/);assert.equal(guide.fine,'');assert.equal(guide.own,'');
assert.match(guide.bulge,/does not fix a bulge/);assert.doesNotMatch(guide.bulgeDone,/bulge\./);assert.match(guide.bore,/0\.010 in/);assert.doesNotMatch(guide.eye+guide.bored,/0\.010 in/);
assert.match(guide.stuck,/shop air/);assert.match(guide.dirty,/flush the system/);assert.doesNotMatch(guide.dirtyDone,/flush the system/);assert.match(guide.drift,/valves/);assert.equal(guide.driftDone,'');assert.match(guide.crack,/magnetic particle/);
assert.doesNotMatch(guide.report,/micro-inches|does not fix|shop air|flush the system|control valves/);
console.log('PASS: repair guidance reminds the technician, clears when dealt with, and stays out of reports.');

/* Easier answers: one tap for common ones, the unit asked once, and an honest way to say a size could not be measured. */
const easy=JSON.parse(run(`(()=>{const keep=[data,index,view,review],out={};data=blank();data.sampleData=true;view='form';review=false;index=4;
 const left=()=>missing(4).length,start=left();answer('pick','rodUnit~1');out.units=UNITS.map(u=>data.values[u]);
 data.values.tubeUnit='mm';answer('pick','rodUnit~0');out.kept=[data.values.rodUnit,data.values.tubeUnit,data.values.critUnit];answer('pick','rodUnit~1');
 out.unitLeft=start-left();answer('measure','rodX');answer('measure','rodY');answer('measure','rodBX');data.values.rodBY='1.5';answer('measure','runout');out.skipped=start-left();
 out.view=input(steps[4][2].find(f=>f.id==='rodX'));out.yes=input(steps[4][2].find(f=>f.id==='rodGrease'));
 answer('quick','ndtThread~0');answer('quick','rodNote~0');answer('quick','rodNote~9');answer('pick','rodGrease~7');data.values.rodGrease='No';out.oldNo=input(steps[4][2].find(f=>f.id==='rodGrease'));const look=g=>{const h=styledDisassembly({rev:1,record:{...blank(),values:{rodGrease:g}}});return [/Items to look at/.test(h),h.includes(g)]};out.grease=['Yes','Needs cleaning','Needs repair'].map(look);delete data.values.rodGrease;answer('measure','rodNote');answer('pick','runout~0');out.v={...data.values};
 out.checks=shopChecks().map(c=>c.text).filter(x=>/NaN|recorded as 0|Runout/.test(x));out.report=styledDisassembly({rev:1,reason:'',record:data});
 answer('measure','runout');out.undone='runout' in data.values;data=blank();out.groups=reviewGaps(allIssues());out.total=allIssues().length;
 [data,index,view,review]=keep;return JSON.stringify(out)})()`));
assert.deepEqual(easy.units,['in','in','in','in','in']);assert.deepEqual(easy.kept,['mm','mm','in']);assert.equal(easy.unitLeft,1);assert.equal(easy.skipped,6);assert.equal(easy.undone,false);
assert.match(easy.view,/Not measured/);assert.doesNotMatch(easy.view,/<input/);assert.equal(easy.yes.match(/<button/g).length,3);
assert.equal(easy.v.ndtThread,'No indications found');assert.equal(easy.v.rodNote,'No damage seen.');assert.equal('rodGrease' in easy.v,false);assert.match(easy.oldNo,/aria-pressed="true">No</);assert.deepEqual(easy.grease,[[false,true],[false,true],[true,true]]);assert.equal(easy.v.runout,'Not measured');
assert.deepEqual(easy.checks,[]);assert.match(easy.report,/Rod-eye bore, X \/ Y<\/small><b>Not measured<\/b>/);assert.match(easy.report,/Bearing ID, X \/ Y<\/small><b>Not measured \/ 1\.5 in/);assert.match(easy.report,/Runout<\/small><b>Not measured<\/b>/);
assert.ok(easy.total>70&&easy.groups.match(/data-act="gaps:/g).length===10);
console.log('PASS: units are asked once, a size can be marked not measured, and the review list is grouped by section.');

/* Assembly answers are taps too. The saved words stay the same, and one torque unit fills the other only when it is empty. */
const taps=JSON.parse(run(`(()=>{const keep=[data,view,assemblyStep],out={};data=blank();data.revisions=[{rev:1,reason:'',record:blank()}];view='assembly';data.assembly={sourceRev:1,values:{},parts:{},notes:{}};
 assemblyStep=2;asmAnswer('as','glandUnit~1');out.both=[data.assembly.values.glandUnit,data.assembly.values.pistonUnit];asmAnswer('as','pistonUnit~0');out.own=[data.assembly.values.glandUnit,data.assembly.values.pistonUnit];
 asmAnswer('as','torqueRef~0');asmAnswer('as','holdResult~0');asmAnswer('as','glandUnit~9');out.values=Object.keys(data.assembly.values);out.html=asmField(asmFields[2].find(f=>f[0]==='glandUnit'));
 [data,view,assemblyStep]=keep;return JSON.stringify(out)})()`));
assert.deepEqual(taps.both,['lb-ft','lb-ft']);assert.deepEqual(taps.own,['lb-ft','N·m']);assert.deepEqual(taps.values,['glandUnit','pistonUnit']);assert.equal(taps.html.match(/<button/g).length,3);assert.match(taps.html,/aria-pressed="true" >lb-ft/);
console.log('PASS: assembly answers are single taps with the same saved words.');

/* Close is good enough: ordinary measuring differences stay quiet, real mismatches and the bent-rod rule do not. */
const close=JSON.parse(run(`(()=>{const keep=[data,limits];limits={};const c=v=>{data={...blank(),values:{rodUnit:'in',tubeUnit:'in',headUnit:'in',pistonUnit:'in',critUnit:'in',...v}};return shopChecks().map(x=>x.text).join('|')};
 const out={near:c({rodOD:'2.998',headX:'3',headY:'3.004',tubeX:'5',tubeY:'5.03',pistonX:'4.995',pistonY:'4.99',stroke:'10',retracted:'20',extended:'30.12',runout:'0.014',chromeL:'30.1',rodOAL:'30'}),
 thou:c({rodOD:'3.002',headX:'3',headY:'3'}),fit:c({rodOD:'3.006',headX:'3',headY:'3'}),xy:c({tubeX:'5',tubeY:'5.2'}),len:c({stroke:'10',retracted:'20',extended:'30.2'}),bent:c({runout:'0.015'})};[data,limits]=keep;return JSON.stringify(out)})()`));
assert.equal(close.near,'');assert.match(close.thou,/within a few thou/);assert.match(close.fit,/not smaller/);assert.doesNotMatch(close.fit,/few thou/);assert.match(close.xy,/apart/);assert.equal(close.len,'');assert.match(close.bent,/bent rod/);
assert.equal(close.len,'','the stroke is no longer asked for or compared');
console.log('PASS: small measuring differences are allowed for, and real mismatches still show.');

/* Smart parts list: clear statements add parts, damage that needs a decision only suggests, and the technician has the last word. */
const smart=JSON.parse(run(`(()=>{const keep=data,out={};const names=o=>Object.keys(o).map(k=>parts[k]);
 const ideas=(values,more={})=>{const r=partIdeas({...blank(),values,...more});return [names(r.add),names(r.maybe)]};
 out.cases=[
  [{rodNote:'Rod bearing needs replacement.'},'Spherical bearing',''],[{rodNote:'Needs a rechrome'},'Rod rechrome',''],[{rodNote:'Rod needs to be rechromed'},'Rod rechrome',''],
  [{rodNote:'Bearing worn, threads good, chrome good.'},'Spherical bearing',''],[{rodNote:'Bearing good and chrome scored.'},'','Rod rechrome'],[{rodNote:'Replace rod-eye bushing and spherical bearing.'},'Rod-eye bushing|Spherical bearing',''],
  [{headNote:'Bushing worn. Threads good.'},'Gland bushing',''],[{headNote:'Replace bushing, wear rings and bolts'},'Gland bushing|Gland wear rings / guide bands',''],[{headNote:'Light wear on bushing.'},'','Gland bushing'],[{headNote:'Bushing may need replacing'},'','Gland bushing'],
  [{headNote:'Wear rings good.'},'',''],[{headNote:'Wear rings'},'',''],[{headNote:'No wear on bushing.'},'',''],[{headNote:'Bushing doesn’t need replacing.'},'',''],[{headNote:'Bushing was replaced last year.'},'',''],
  [{tubeNote:'Bearing seized, grease zerk missing.'},'Spherical bearing|Grease fittings',''],[{tubeNote:'Bushing worn'},'Tube-eye bushing',''],[{tubeNote:'Bore scored, hone.'},'',''],[{tubeNote:'Tube is bulged near the port.'},'','Cylinder tube / barrel'],
  [{findings:'Recommend new rod and new gland bushing.'},'Gland bushing|New rod',''],[{findings:'Replace the rod.'},'New rod',''],[{findings:'Replace rod seals.'},'',''],[{findings:'New bushing in rod eye.'},'',''],[{findings:'New piston, reuse gland.'},'Piston',''],[{findings:'Replace piston seals.'},'',''],[{findings:'Tube must be replaced'},'Cylinder tube / barrel',''],
  [{pistonNote:'Lock nut damaged.'},'Piston locknut / retaining bolt',''],[{pistonNote:'Grooves good.'},'',''],[{rodNote:'Nut seized on the rod because of a set screw'},'Piston locknut / retaining bolt',''],[{pistonNote:'Piston bolt came loose.'},'Piston locknut / retaining bolt',''],[{rodNote:'Nut is good'},'',''],[{rodNote:'Rod bushing needs dust seals'},'Pin dust seals',''],[{findings:'Piston became unscrewed from the rod'},'','Piston locknut / retaining bolt'],
  [{tearNote:'Gland bolt hole damaged'},'',''],[{tubeNote:'Snap ring groove damaged'},'',''],[{rodNote:'Will require rechrome on next visit'},'','Rod rechrome'],[{rodNote:'Rod will require replacement due to chrome damage'},'New rod',''],[{rodNote:'Rod will need to be re chromed'},'Rod rechrome',''],[{rodNote:'Rod eye will require replacement'},'Rod eye / clevis',''],[{rodUnit:'in',runout:'0.02'},'','New rod'],[{rodUnit:'in',runout:'0.01'},'',''],[{findings:'No parts needed.'},'',''],[{rodUnit:'mm',runout:'0.045'},'','New rod'],[{rodUnit:'mm',runout:'0.002'},'',''],
  [{tubeNote:'Bushing is in new condition.'},'',''],[{rodNote:'Bearing is in like new condition'},'',''],[{tubeNote:'Bearing is welded in so cannot be replaced.'},'',''],[{tubeNote:'Bushing shows minimal wear requires new wiper seals'},'Pin dust seals',''],
  [{rodNote:'Poor condition, will require rechrome, Rod is straight'},'Rod rechrome',''],[{tubeNote:'Will require honing, tube eye is in fair shape'},'',''],[{rodNote:'Rod is bent recommend replacement'},'New rod',''],[{rodNote:'Rod is scrap'},'New rod',''],[{rodNote:'Bearing is bad recommend replacement'},'Spherical bearing',''],
  [{rodNote:'Will require rechrome due to minor chrome damage that was found'},'Rod rechrome',''],[{rodNote:'Needs rechrome, recommend new rod'},'New rod',''],[{rodNote:'Bushing optional for replacement'},'','Rod-eye bushing'],[{rodNote:'Rod is 0.015 out, bearing is shot'},'Spherical bearing',''],[{rodNote:'Rod bent. Recommend new rod'},'New rod','']
 ].map(([v,add,maybe])=>{const r=ideas(v),want=x=>x?x.split('|'):[];return [JSON.stringify(v),r[0].sort().join('|'),want(add).sort().join('|'),r[1].filter(x=>x!=='Seal kit').sort().join('|'),want(maybe).sort().join('|')]});
 out.kit=ideas({headNote:'Bushing worn'})[1];out.mark=ideas({},{photoMarks:{'6-0':JSON.stringify([{type:'Bushing wear',note:''}])},photoDamage:{'6-0':[{type:'Bushing wear'}]}})[0];
 data=blank();data.values.rodNote='Bearing worn.';syncParts();out.added={...data.parts};data.values.headNote='Bushing worn.';syncParts();out.one=data.parts[1];
 data.values.headNote='Bushing good.';syncParts();out.gone=Object.hasOwn(data.parts,1);data.parts[14]='2';data.values.rodNote='Bearing good.';syncParts();out.kept=data.parts[14];
 data=blank();data.values.rodNote='Bearing worn.';syncParts();delete data.parts[14];partPicked('14',false);syncParts();out.removed=Object.hasOwn(data.parts,14);
 data=blank();data.parts={0:'1'};data.values.rodNote='Bearing worn.';syncParts();out.old=Object.keys(data.parts);
 data=blank();data.values={job:'91001-01',cyl:'Stick',rodUnit:'mm',rodOD:'90',runout:'0.045'};syncParts();const facts=v=>sectionFacts(4,v).filter(x=>/Runout|diameter/.test(x.label)).map(x=>x.value);out.thou=[facts(data.values),facts({rodUnit:'mm',rodOD:'90',runout:'0.045'})];
 data.values.runout='24';syncParts();out.typed=shopChecks().map(c=>c.text).filter(x=>/^Runout/.test(x));
 data=blank();data.values.findings='Recommend new rod.';syncParts();const says=()=>shopChecks().filter(c=>/added to the parts list/.test(c.text)).map(c=>c.text);out.tell=says();Object.values(data.smart.why).forEach(w=>w.seen=1);out.told=says();
 data=blank();data.none=true;data.values.rodNote='Bearing worn.';syncParts();out.none=Object.keys(data.parts);
 data=blank();data.values={job:'91001-01',cyl:'Bucket',rodNote:'Bearing worn.'};syncParts();out.view=partsView();data.parts[14]='2';const html=styledDisassembly({rev:1,record:{...blank(),values:{...data.values,findings:'Rod is worn.'},parts:data.parts}});out.order=['Piston inspection','Photo and video record','<span>09</span>Findings<','<span>10</span>Parts &amp; repairs','Technician sign-off'].map(x=>html.indexOf(x));out.listed=html.split('>Spherical bearing<').length-1;
 data=keep;return JSON.stringify(out)})()`));
for(const [v,add,wantAdd,maybe,wantMaybe] of smart.cases){assert.equal(add,wantAdd,'adds for '+v);assert.equal(maybe,wantMaybe,'suggests for '+v)}
assert.deepEqual([smart.kit,smart.mark],[['Seal kit'],['Gland bushing']]);assert.deepEqual([smart.added,smart.one,smart.gone,smart.kept,smart.removed,smart.old,smart.none],[{14:''},'1',false,'2',false,['0'],[]]);
assert.deepEqual([smart.tell,smart.told],[['New rod was added to the parts list from your notes. Check the list before you submit.'],[]]);
assert.deepEqual(smart.thou,[['90 mm','0.045 in'],['90 mm','0.045 mm']],'runout is in inches on a metric job, and an older report reads as it did');assert.deepEqual(smart.typed,['Runout is entered as 24 in. If that is 24 thou, enter 0.024.']);
assert.match(smart.view,/1 part was added from your notes/);assert.match(smart.view,/Rod note: “Bearing worn”/);assert.ok(smart.order.every((x,n,a)=>x>(n?a[n-1]:0)),'the report ends with findings, parts and sign-off '+smart.order);assert.equal(smart.listed,1,'one parts list');
console.log('PASS: smart parts list adds, suggests and removes parts from the notes, and leaves the technician’s choices alone.');
/* Connected to the admin site: shop settings win, and the person's own name is one tap. */
const joined=JSON.parse(run(`(()=>{const keep=[data,index,view,assemblyStep,shopAccess,limits,watchNotes],out={};limits={tubeOval:'9'};watchNotes=[{id:'own',cyl:'',brand:'',i:4,text:'Own note'}];
 data=blank();data.values={cyl:'Bucket',job:'91001-01',tubeUnit:'mm',tubeX:'100',tubeY:'100.5'};const over=()=>shopChecks().some(c=>/out of round/.test(c.text));out.before=over();
 shopAccess={person:{id:'1',name:'Sam',role:'technician',roleName:'Technician'},settings:{recipients:null,limits:{tubeOval:'0.2'},watch:[{id:'n',cyl:'bucket',brand:'',i:4,text:'Shop note'}],offlineDays:7}};out.over=over();out.watch=watchFor().items.map(x=>x.text);out.kept=limits.tubeOval;
 index=10;out.name=input(steps[10][2].find(f=>f.id==='tech'));
 data.revisions=[{rev:1,reason:'',record:{...blank(),values:{job:'91001-01'}}}];view='assembly';assemblyStep=4;data.assembly={sourceRev:1,values:{tech:'Sam',assemblyDate:'2026-12-22',qcBy:'Kris',date:'2026-12-22',qcNotes:'ok'},parts:{},notes:{}};
 asmAnswer('as','qcResult~0');out.issues=asmIssues(4);out.qcBy=data.assembly.values.qcBy;
 [data,index,view,assemblyStep,shopAccess,limits,watchNotes]=keep;return JSON.stringify(out)})()`));
assert.equal(joined.before,false);assert.equal(joined.over,true);assert.deepEqual(joined.watch.slice(0,2),['Shop note','Own note']);assert.equal(joined.kept,'9');assert.match(joined.name,/data-act="quick:tech~0"[^>]*>Sam</);
assert.deepEqual(joined.issues,[]);assert.equal(joined.qcBy,'Kris');
console.log('PASS: shop settings follow the admin site, and anyone can complete the QC sign-off.');
const lb=JSON.parse(run(`(()=>{const keep=data;data=blank();const got={tubeEye:{unit:'mm',x:'76.4',y:'76.1'}},work={bore:[{id:'a',bores:['tubeEye'],back:true,by:'Mac',at:'2026-12-22T12:00:00Z',note:'',line:{tubeEye:'Yes'},got}]};
 const rec=(w,none)=>({rev:1,reason:'',record:recordOf({...blank(),values:{job:'91001-01'},none,parts:none?{}:{0:'1'},work:w})}),again={bore:[...work.bore,{...work.bore[0],id:'b',line:{tubeEye:'No'}}]},old={bore:[{id:'a',bores:['tube'],back:true,by:'Mac',at:'2026-12-22T12:00:00Z',note:'Fine'}]};
 const out={none:styledDisassembly(rec(work,true)),plain:disassemblyHTML(rec(work,true)),asm:asmParts(rec(work,false)).map(l=>l.k+' '+l.name),again:asmParts(rec(again,false)).length,old:styledDisassembly(rec(old,false)),none0:asmParts(rec(undefined,true)).length,steps:stepOrder().includes(8)};
 data.values={retracted:'860'};out.kept=stepOrder().includes(8);data=keep;return JSON.stringify(out)})()`));
assert.match(lb.none,/Line boring: tube-eye bore/);assert.match(lb.none,/76\.4 mm/);assert.ok(lb.none.indexOf('>Tube inspection<')<lb.none.indexOf('Bore inspection: tube-eye bore')&&lb.none.indexOf('Bore inspection: tube-eye bore')<lb.none.indexOf('>Head / gland<'),'with its own section');assert.match(lb.plain,/Line boring: tube-eye bore/);assert.doesNotMatch(lb.none,/Critical dimensions|No replacement parts were selected/);assert.match(lb.none,/<span>10<\/span>Parts/);
assert.deepEqual(lb.asm,['0 Seal kit','line-tubeEye Line boring: tube-eye bore']);assert.equal(lb.again,1,'a later inspection replaces the answer');assert.match(lb.old,/Bore inspection: Tube bore/);assert.equal(lb.none0,0);assert.deepEqual([lb.steps,lb.kept],[false,true]);
console.log('PASS: line boring the machinist confirms is always in the report, the parts list and the assembly check.');
