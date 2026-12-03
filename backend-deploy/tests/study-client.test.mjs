import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
const load = async name => {
  const source = await readFile(new URL('../frontend/' + name, import.meta.url), 'utf8');
  return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
};
const { createAuthClient } = await load('auth-api.js');
const { createStudyClient } = await load('study-api.js');

function fixture() {
  const data = new Map(), calls = [];
  let reply = () => Response.json({ ok: true });
  const auth = createAuthClient({ baseUrl: 'http://localhost:8000', now: () => 1000,
    storage: { getItem: k => data.get(k) ?? null, setItem: (k,v) => data.set(k,v), removeItem: k => data.delete(k) },
    fetchImpl: async (url, options) => {
      calls.push({url, ...options});
      return url.endsWith('/auth/login') ? Response.json({access_token:'test-only',token_type:'bearer',expires_in:3600}) : reply();
    } });
  return { auth, study: createStudyClient(auth), calls, data, reply: fn => { reply = fn; } };
}

test('study requests share authentication and preserve false/null/revision', async () => {
  const f = fixture(); await f.auth.login('u', 'test-password');
  await f.study.resource('tasks').update(7, { done: false, due_date: null, revision: 3 });
  const c = f.calls.at(-1);
  assert.equal(c.url, 'http://localhost:8000/api/v1/tasks/7');
  assert.equal(c.headers.Authorization, 'Bearer test-only');
  assert.deepEqual(JSON.parse(c.body), {done:false,due_date:null,revision:3});
  assert.equal(c.credentials, 'omit');
});

test('multipart sets browser boundary and download returns Blob', async () => {
  const f=fixture(); await f.auth.login('u','p');
  await f.study.upload(new File(['hello'],'note.txt',{type:'text/plain'}));
  assert.equal(f.calls.at(-1).headers['Content-Type'],undefined);
  assert.ok(f.calls.at(-1).body instanceof FormData);
  f.reply(() => new Response('file-content',{headers:{'Content-Type':'text/plain'}}));
  const blob=await f.study.download(4);
  assert.equal(await blob.text(),'file-content');
});

test('delete and restore carry revision and pagination is encoded', async () => {
  const f=fixture(); await f.auth.login('u','p');
  await f.study.groups.remove(5,2);
  assert.equal(f.calls.at(-1).method,'DELETE');
  assert.deepEqual(JSON.parse(f.calls.at(-1).body),{revision:2});
  await f.study.groups.restore(5,3);
  assert.ok(f.calls.at(-1).url.endsWith('/study-groups/5/restore'));
  await f.study.resource('mistakes').list(5,{status:'discussion',deleted:false,limit:20});
  assert.ok(f.calls.at(-1).url.endsWith('?status=discussion&deleted=false&limit=20'));
});

test('errors remain structured and expired session is cleared', async () => {
  const f=fixture(); await f.auth.login('u','p');
  f.reply(() => Response.json({error:{code:'REVISION_CONFLICT',message:'changed'}},{status:409}));
  await assert.rejects(f.study.groups.update(1,{name:'x',revision:1}),e=>e.status===409&&e.code==='REVISION_CONFLICT');
  assert.equal(f.data.size,1);
  f.reply(() => Response.json({error:{code:'USER_UNAUTHORIZED',message:'expired'}},{status:401}));
  await assert.rejects(f.study.summary(),e=>e.status===401);
  assert.equal(f.data.size,0);
});

test('invalid resource identifiers and paths are rejected locally', async () => {
  const f=fixture();
  assert.throws(()=>f.study.resource('unknown'));
  assert.throws(()=>f.study.groups.get('../x'));
  assert.throws(()=>f.auth.workspaceRequest('//evil.test'));
  assert.throws(()=>f.auth.workspaceRequest('/tasks/../me'));
});

test('import execution uses exactly the preview hash and explicit data', async () => {
  const f=fixture(); await f.auth.login('u','p');
  const data={schema_version:1,source_id:'test'};
  await f.study.importData(data,'abc');
  assert.deepEqual(JSON.parse(f.calls.at(-1).body),{data,expected_payload_hash:'abc'});
});
