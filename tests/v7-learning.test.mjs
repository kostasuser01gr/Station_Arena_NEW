import test from 'node:test';
import assert from 'node:assert/strict';
import {recommendations} from '../src/engines/recommendations.ts';
const now=Date.parse('2026-12-06T12:00:00Z'),counts=[{category:'a',n:2},{category:'b',n:2},{category:'disabled',n:0}],mastered=[{id:'q2',category:'b'}];
const attempt=(id,questionId,categoryId,correct,days)=>({id,questionId,categoryId,correct,completedAt:new Date(now-days*86400000).toISOString(),points:0,responseMs:null});
test('recommendations are deterministic, bounded, and preserve unknown/disabled categories',()=>{
 const history=[attempt('1','q1','a',false,2),attempt('2','q2','b',true,0),attempt('3','q3','disabled',false,10)];
 const rows=recommendations(history,counts,mastered,now);assert.deepEqual(rows,recommendations([...history].reverse(),counts,mastered,now));
 assert.equal(rows[0].category,'a');assert.equal(rows[0].due,1);assert.equal(rows[1].coverage,50);assert.equal(rows.length,2);
 assert.equal(recommendations([],counts,[],now)[0].accuracy,null);
});
