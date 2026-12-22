'use strict';
/* Backup copies of shop jobs. An iPad can bring one back; this page shows what is safe and frees up room. */
let jobs=null,jobFind='';
const STAGES={intake:'Received',disassembly:'In disassembly',ready:'Inspection submitted',parts:'Waiting on parts',assembly:'In assembly',assembled:'Assembly recorded',held:'QC hold',complete:'Complete'};
async function loadJobs(){jobs=await call('backups/list')}
const jobRow=(b,i)=>'<div class="watch"><span><b>'+esc(b.job)+'</b> · '+esc([b.customer,b.unit,b.cyl].filter(Boolean).join(' · '))+'<br><small>'+esc(STAGES[b.stage]??'')+' · '+esc(b.person??'Someone')+'’s '+esc(b.pad??'iPad')+' · saved '+ago(b.at)+'</small></span>'+btn('Remove','jobremove','link danger',i)+'</div>';
function jobRows(){
 const words=jobFind.toLowerCase().split(/\s+/).filter(Boolean),found=jobs.backups.map((b,i)=>[b,i]).filter(([b])=>{const t=[b.job,b.customer,b.unit,b.serial,b.brand,b.cyl,b.person,b.pad].join(' ').toLowerCase();return words.every(w=>t.includes(w))});
 return found.length?found.slice(0,200).map(([b,i])=>jobRow(b,i)).join('')+(found.length>200?'<p class="muted">Showing 200 of '+found.length.toLocaleString()+'. Search to narrow it down.</p>':''):'<p class="muted">'+(jobs.backups.length?'No matching jobs.':'No jobs yet. A shop job shows up here soon after it’s started on a connected iPad.')+'</p>';
}
function jobsPage(){
 const part=jobs.bytes/jobs.room,gb=n=>(n/1e9).toFixed(n<1e8?2:1)+' GB';
 return '<div class="head"><div><h1>Job backups</h1><p>A copy of every shop job, saved from the iPads while they’re online.</p></div></div>'+
  (part>.8?'<div class="note"><b>The backup is almost full.</b> Remove old finished jobs you no longer need here.</div>':'')+
  '<section class="card"><div class="field"><label for="j-find">Find a job</label><input id="j-find" type="search" autocomplete="off" value="'+esc(jobFind)+'" placeholder="Job, customer, unit or person"></div><div id="j-rows">'+jobRows()+'</div></section>'+
  '<section class="card"><h2>Space</h2><p>'+gb(jobs.bytes)+' of '+gb(jobs.room)+' used.</p><meter min="0" max="1" high=".8" value="'+part+'" aria-label="Space used"></meter><p class="muted">To put a job on another iPad, open the app there and tap <b>Get a job from backup</b>.</p></section>';
}
function findJob(text){jobFind=text;$('#j-rows').innerHTML=jobRows()}
const jobDoing={
 jobremove(i){const b=jobs.backups[i];openBox('<h2>Remove the backup of '+esc(b.job)+'?</h2><p>The job stays on '+esc(b.person??'the')+'’s iPad. If that iPad is lost, this copy can’t be brought back.</p><p class="error" role="alert"></p><div class="row"><button class="primary" data-do="jobremovenow" data-id="'+i+'">Remove</button>'+btn('Cancel','closebox','link')+'</div>')},
 async jobremovenow(i){const {id,device}=jobs.backups[i];await call('backups/remove',{id,device});await loadJobs();closeBox();draw();toast('Backup removed')}
};
