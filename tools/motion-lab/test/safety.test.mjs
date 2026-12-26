import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { ArtifactStore, safeName, newRunId, motionLabRoot } from '../src/store.mjs'
import { availablePort, assertIdentity, cleanupResources } from '../src/env.mjs'
import { allowedRequest, createIsolatedPage, interceptRequests } from '../src/cdp.mjs'

test('F17 names reject traversal, separators and reserved Windows paths', () => {
  for (const value of ['../x', 'x/y', 'x\\y', 'C:x', '', 'CON', '.hidden']) assert.throws(() => safeName(value))
  assert.equal(safeName('audit-01'), 'audit-01')
  assert.notEqual(newRunId(), newRunId())
})
test('F17 existing output and files are never overwritten', async () => {
  const parent = path.resolve(motionLabRoot, '../../.tmp/motion-lab-tests')
  await mkdir(parent, { recursive: true })
  const name = newRunId('store')
  const store = await new ArtifactStore(name, parent).prepare()
  await store.writeRaw('sample', 1, { sentinel: true })
  await assert.rejects(() => new ArtifactStore(name, parent).prepare(), /EEXIST/)
  await assert.rejects(() => store.writeRaw('sample', 1, { sentinel: false }), /EEXIST/)
  assert.deepEqual(JSON.parse(await readFile(store.scenarioPaths('sample').raw)), { sentinel: true })
})
test('F07 occupied unknown HTTP service is neither contacted nor reused', async () => {
  let requests = 0
  const server = createServer((req, res) => { requests++; res.end('{}') })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    assert.notEqual(await availablePort(server.address().port), server.address().port)
    assert.equal(requests, 0)
    assert.equal(server.listening, true)
  } finally { await new Promise(resolve => server.close(resolve)) }
})
test('F07 stale PID, command and creation identity are rejected', () => {
  const actual = { pid: 10, exe: 'node.exe', command: '"node.exe" owned.mjs token', created: 'today' }
  assertIdentity(actual, { pid: 10, tokens: ['owned.mjs', 'token'], created: 'today' })
  assert.throws(() => assertIdentity(actual, { pid: 11, tokens: [] }))
  assert.throws(() => assertIdentity(actual, { pid: 10, tokens: ['other.mjs'] }))
  assert.throws(() => assertIdentity(actual, { pid: 10, tokens: [], created: 'yesterday' }))
})
test('F16 all resource cleanup continues after one failure', async () => {
  let second = false
  const results = await cleanupResources([
    { name: 'first', stop() { throw new Error('expected') } },
    { name: 'second', async stop() { second = true; return 'done' } },
  ])
  assert.equal(second, true)
  assert.deepEqual(results.map(result => result.status), ['INCONCLUSIVE', 'PASS'])
})
test('network allowlist denies API, remote and wrong local ports before navigation', async () => {
  const base = 'http://127.0.0.1:5555'
  assert.equal(allowedRequest(base + '/src/main.tsx', base), true)
  for (const url of ['https://example.invalid/', base + '/api/sync/push', 'http://127.0.0.1:5556/', 'file:///C:/secret', 'ws://example.invalid/'])
    assert.equal(allowedRequest(url, base), false)
  await assert.rejects(() => createIsolatedPage(base), /ownership/)
})

test('only a matching canceled local icon can lose its interception during navigation', async () => {
  const base = 'http://127.0.0.1:5555'
  const icon = { url: base + '/icons/items/pot.webp', method: 'GET' }
  const paused = { requestId: 'fetch-1', networkId: 'net-1', request: icon, resourceType: 'Image' }
  const canceled = { requestId: 'net-1', type: 'Image', canceled: true, errorText: 'net::ERR_ABORTED' }
  const expired = { code: -32602, message: 'Invalid InterceptionId.' }
  const listeners = {}, requests = [], blocked = []
  let failure = canceled, cause = expired, lastMethod
  interceptRequests({
    on(name, listener) { listeners[name] = listener },
    async send(method) {
      lastMethod = method
      if (failure) listeners['Network.loadingFailed'](failure)
      throw new Error('protocol failure', { cause })
    },
  }, base, requests, blocked)
  const pause = event => listeners['Fetch.requestPaused'](event)
  await pause(paused)
  assert.equal(lastMethod, 'Fetch.continueRequest')
  assert.equal(requests[0].canceled, true)
  assert.equal(requests[0].interceptionExpired, true)
  for (failure of [null, { ...canceled, requestId: 'net-2' }, { ...canceled, canceled: false },
    { ...canceled, type: 'Script' }, { ...canceled, errorText: 'net::ERR_FAILED' }]) {
    await assert.rejects(pause(paused), /protocol failure/)
  }
  failure = canceled
  await assert.rejects(pause({ ...paused, resourceType: 'Script' }), /protocol failure/)
  await assert.rejects(pause({ ...paused, request: { ...icon, url: base + '/api/sync/pull' } }), /protocol failure/)
  assert.equal(lastMethod, 'Fetch.failRequest')
  assert.equal(blocked.length, 1)
  cause = { ...expired, code: -32000 }
  await assert.rejects(pause(paused), /protocol failure/)
  cause = { ...expired, message: 'Invalid parameters' }
  await assert.rejects(pause(paused), /protocol failure/)
})
