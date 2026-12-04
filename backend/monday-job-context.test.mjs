import assert from 'node:assert/strict';
import {mondayContext,parseMondayContext} from './monday-job-context.mjs';
const rows=[{id:'10',e2:'e2',arrival:'arr',customerLabel:'Example internal recipient',cylinder:'type',unit:'unit'}];
const board={contextBoards:parseMondayContext({MONDAY_READ_BOARD_MAP:JSON.stringify(rows)}),mondayOrigin:'https://example-team.monday.com'};
const item=(number,id,name,state='active')=>({id,name,state,board:{id:'10'},column_values:[{id:'e2',text:number},{id:'arr',type:'date',text:'Dec 1',value:'{"date":"2026-12-01"}'},{id:'unit',text:'UNIT-2'}]});
const transport=async(query,vars)=>{
 if(vars.cursor)return {data:{next_items_page:{items:[item('12345-02','22','Stick cylinder'),item('12345-03','23','Other','archived')],cursor:null}}};
 assert.deepEqual(vars.value,['12345']);
 return {data:{boards:[{id:'10',items_page:{items:[item('912345','99','Unrelated'),item('12345-01','21','Bucket cylinder (copy)')],cursor:'next'}}]}};
};
const service=mondayContext(board,transport);
const all=await service('12345');
assert.deepEqual(all.records.map(x=>[x.jobNumber,x.cylinderType,x.arrivalDate,x.cylinderSource]),[
 ['12345-01','Bucket','2026-12-01','Monday item title'],['12345-02','Stick','2026-12-01','Monday item title']
]);
assert.equal((await service('12345-02')).records.length,1);
assert.equal(all.records[0].serial,null);
await assert.rejects(service('00000'),e=>e.status===400);
await assert.rejects(mondayContext({...board,contextBoards:[]},transport)('12345'),e=>e.status===503);
await assert.rejects(mondayContext(board,async()=>({data:{boards:[]}}))('12345'),e=>e.status===502);
assert.throws(()=>parseMondayContext({MONDAY_READ_BOARD_MAP:'[{"id":"10","e2":"bad input"}]'}),/not valid/);
console.log('PASS: Monday context is read-only, bounded, exact E2 or suffix, retains distinct cylinders and source fields.');
