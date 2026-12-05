import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeParticipantName,createParticipantNameMatcher} from '../worker/participant-names.mjs';

// Fabricated fixtures only; no staff identities, employee numbers or source roster.
const roster=[
 {id:'synthetic-01',name:'Αλέξης Δείγματος',aliases:['Alexis Deigmatos','Alexis Digmatos']},
 {id:'synthetic-02',name:'Ελένη Δείγματος',aliases:['Eleni Digmatos']},
 {id:'synthetic-03',name:'Μάριος Ψευδώνυμος',aliases:['Marios Pseudonymos']},
 {id:'synthetic-04',name:'Sample Person'}
];
const match=createParticipantNameMatcher(roster);
test('name eligibility normalizes Greek accents, case, decomposed Unicode and order',()=>{
 for(const value of ['ΑΛΕΞΗΣ ΔΕΙΓΜΑΤΟΣ','δείγματος αλέξης','  Αλέξης   Δείγματος  ','Αλέξης Δείγματος'.normalize('NFD')])
  assert.deepEqual(match(value),{status:'matched',participantId:'synthetic-01'});
});
test('Latin transliteration and reviewed aliases map to one stable participant reference',()=>{
 for(const value of ['Alexis Deigmatos','ALEXIS DIGMATOS','digmatos alexis','Marios Pseudonymos','Sample Person'.toUpperCase()])assert.equal(match(value).status,'matched');
 assert.equal(match('Alexis Deigmatos').participantId,match('Αλέξης Δείγματος').participantId);
});
test('shared surname does not merge different participants',()=>{
 assert.notEqual(match('Αλέξης Δείγματος').participantId,match('Ελένη Δείγματος').participantId);
 assert.deepEqual(match('Δείγματος'),{status:'not_matched'});
});
test('unlisted full names, fuzzy spellings, partial names and extra tokens are rejected',()=>{
 for(const value of ['Unknown Person','Alex Digmatos','A Digmatos','Alexis Digmato','Alexis Digmatos Other','Alexis','Sample'])assert.deepEqual(match(value),{status:'not_matched'});
});
test('ambiguous alias collision fails closed independent of roster order',()=>{
 const entries=[{id:'one',name:'Demo Alpha'},{id:'two',name:'Demo Beta',aliases:['Alpha Demo']},{id:'three',name:'Demo Gamma',aliases:['Alpha Demo']}];
 for(const values of [entries,[...entries].reverse()]){
  const lookup=createParticipantNameMatcher(values);
  assert.deepEqual(lookup('Demo Alpha'),{status:'ambiguous'});
  assert.equal(lookup('Demo Beta').participantId,'two');
 }
});
test('rejects malformed roster and unsafe input rather than silently broadening admission',()=>{
 for(const value of [null,1,{},'', 'a'.repeat(193),'Sample\u0000 Person','Sample\u202e Person','Sample 123','Sample Person<script>'])assert.equal(normalizeParticipantName(value),null);
 assert.throws(()=>createParticipantNameMatcher([]));
 assert.throws(()=>createParticipantNameMatcher([{id:'one',name:'One Name'},{id:'one',name:'Other Name'}]));
 assert.throws(()=>createParticipantNameMatcher([{id:'one',name:'One Name',aliases:['O']}]));
});
test('matching returns eligibility only, never session credentials, role or history',()=>{
 const result=match('Sample Person');
 assert.deepEqual(Object.keys(result).sort(),['participantId','status']);
 assert.deepEqual(match('Not Listed'),{status:'not_matched'});
});
