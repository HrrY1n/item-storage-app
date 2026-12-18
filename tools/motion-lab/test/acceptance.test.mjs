import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { artifactRoot, motionLabRoot } from '../src/store.mjs'
import { detectAnomalies } from '../src/metrics.mjs'
import { visibleImageState } from '../src/page.mjs'
import { costSpec, layoutChecks } from '../src/scenarios/cost-disclosure.mjs'
import { scenarios } from '../src/scenarios/index.mjs'
import { matchesItem } from '../verification/app-edges.mjs'

test('A fixed dialog title, stale name, note or route cannot prove item identity', () => {
  const a = { id: 'a', name: 'A', note: 'blue' }
  const b = { id: 'b', name: 'B', note: 'orange' }
  const shown = { ...b, path: '/items/b', text: 'B orange' }
  assert.ok(matchesItem(shown, b, a))
  for (const change of [{ name: '物品详情' }, { name: 'A' }, { note: 'blue' }, { path: '/items/a' }, { text: 'B orange A blue' }])
    assert.equal(matchesItem({ ...shown, ...change }, b, a), false)
})

const image = () => ({
  isConnected: true, complete: true, naturalWidth: 32, currentSrc: '', src: '/icons/test.webp',
  getBoundingClientRect: () => ({ top: 10, bottom: 42, width: 32 }),
  decode: async () => {},
})
test('a visible lazy image must load before decoding and must actually decode', async () => {
  let calls = 0
  const img = { ...image(), complete: false, naturalWidth: 0, decode: async () => { calls++ } }
  assert.equal((await visibleImageState([img], 500)).state, 'loading')
  assert.equal(calls, 0)
  img.complete = true
  assert.equal((await visibleImageState([img], 500)).state, 'broken')
  img.naturalWidth = 32
  assert.deepEqual(await visibleImageState([img], 500), { state: 'ready', count: 1 })
  assert.equal(calls, 1)
  img.decode = async () => { throw new Error('corrupt') }
  assert.equal((await visibleImageState([img], 500)).state, 'invalid')
})
test('a detached or replaced image invalidates the snapshot and the new resource is checked', async () => {
  for (const mode of ['removed', 'swapped']) {
    const img = image()
    const live = [img]
    img.decode = async () => {
      if (mode === 'removed') { img.isConnected = false; live[0] = image() }
      else img.src = '/icons/new.webp'
      throw new Error('old decode interrupted')
    }
    assert.equal((await visibleImageState(live, 500)).state, 'replaced')
    live[0].decode = async () => { throw new Error('new decode failed') }
    assert.equal((await visibleImageState(live, 500)).state, 'invalid')
  }
})

function masonry(expand) {
  return { frames: [0, 5, 22, 39, 42].map((value, t) => {
    const h = expand ? value : 42-value
    return { t, tg: {
      details: { id: 'details', h }, card: { id: 'card', y: 100, h: 160+h },
      below: { id: 'below', y: 276+h }, beside: { id: 'right', y: 100 },
      oppositeBelow: { id: 'right2', y: 276 },
    } }
  }) }
}
for (const expand of [true, false]) {
  test('masonry detects drift, jumps, reversed movement and replacement on ' + (expand ? 'expand' : 'collapse'), () => {
    const passes = r => layoutChecks(r, expand).every(check => check.pass)
    assert.ok(passes(masonry(expand)))
    assert.equal(passes(masonry(!expand)), false)
    for (const mutate of [
      f => { f.beside.y += 30 }, f => { f.oppositeBelow.y -= 30 },
      f => { f.below.y += 15 }, f => { f.below = null }, f => { f.card.id = 'changed' },
    ]) {
      const r = masonry(expand)
      mutate(r.frames[2].tg)
      assert.equal(passes(r), false)
    }
    assert.equal(costSpec(expand).primary.declaredMs, expand ? 220 : 180)
  })
}

test('a completed animation with the wrong CSS duration still fails', () => {
  const nav = scenarios.find(s => s.id === 'bottom-nav-switch').spec
  const route = nav.secondary[0]
  assert.deepEqual([nav.primary.declaredMs, route.signal, route.eventProperty, route.declaredMs], [280,'o','content-in',160])
  const record = {
    meta: { sampler: '2', reducedMotion: false }, settledBy: 'stable',
    frames: [.82,.88,.92,.98,1].map((o, i) => ({ t: i*40, tg: {route: {id:'new', o}} })),
    animations: [{ t: 160, list: [{ id: 'fade', target: 'route', p: 'content-in', d: 160, s: 'finished' }] }],
  }
  const errors = () => detectAnomalies(record,{ primary: route }).map(a => a.code)
  assert.deepEqual(errors(), [])
  record.animations[0].list[0].d = 180
  assert.ok(errors().includes('duration-mismatch'))
  record.animations[0].list[0].p = 'route-forward'
  assert.ok(errors().includes('no-target-animation'))
})

test('the CMD launchers keep the complete acceptance entry and isolated output', async () => {
  assert.equal(artifactRoot, path.resolve(motionLabRoot, '../../.tmp/motion-lab'))
  for (const name of ['run-all.cmd','run-scenario.cmd']) {
    const cmd = await readFile(path.join(motionLabRoot, name), 'latin1')
    assert.ok(cmd.includes('node tools/motion-lab/verification/motion-acceptance.mjs'))
    assert.equal(cmd.match(/^node .+$/gm)?.length, 1)
  }
  const attributes = await readFile(path.join(motionLabRoot, 'verification/.gitattributes'), 'utf8')
  assert.match(attributes, /^motion-acceptance\.mjs -text whitespace=cr-at-eol$/m)
})
