import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../frontend/matching-api.js',import.meta.url),'utf8');
const {radarRadius,createMatchingClient}=await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
test('radar maps unified scores to documented radii',()=>{
  for(const [s,r] of [[90,38],[70,74],[40,128],[0,200],[100,20]]) assert.equal(radarRadius(s),r);
  for(const s of [-1,101,NaN,'90']) assert.throws(()=>radarRadius(s),RangeError);
  assert.throws(()=>radarRadius(90,30,20),RangeError);
});
test('matching client shares authenticated requester and never uses device paths',async()=>{
  const calls=[];const api=createMatchingClient({workspaceRequest:async(...args)=>{calls.push(args);return {};}});
  await api.profile();await api.nearby();await api.saveQuestion(4,{revision:1});await api.feedback(2,'useful');
  assert.deepEqual(calls.map(c=>c[0]),['/me/matching-profile','/nearby-matches','/questions/4/matching','/matching-feedback']);
  assert.equal(calls[2][1].method,'PUT');assert.equal(calls[3][1].method,'POST');
});
