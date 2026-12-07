import test from 'node:test';
import assert from 'node:assert/strict';
import {acceptsPreferenceReceipt} from '../src/services/preference-receipt.ts';
test('old responses after logout or account switch cannot hydrate preferences',()=>{
 assert.equal(acceptsPreferenceReceipt(null,'a',null,7),false);
 assert.equal(acceptsPreferenceReceipt('b','a',null,7),false);
 assert.equal(acceptsPreferenceReceipt('b','b',null,0),true);
});
test('a late optional read cannot overwrite a newer confirmed save',()=>{
 assert.equal(acceptsPreferenceReceipt('a','a',8,7),false);
 assert.equal(acceptsPreferenceReceipt('a','a',8,8),true);
 assert.equal(acceptsPreferenceReceipt('a','a',8,9),true);
 assert.equal(acceptsPreferenceReceipt('a','a',null,NaN),false);
});
