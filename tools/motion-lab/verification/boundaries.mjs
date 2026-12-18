import assert from 'node:assert/strict'
import path from 'node:path'
import { readFile } from 'node:fs/promises'
import { parseArgs } from '../run.mjs'
import { ensureEnvironment } from '../src/env.mjs'
import { openMotionPage } from '../src/page.mjs'
import { ArtifactStore, sha256, writeNewJson } from '../src/store.mjs'
import { appEdges } from './app-edges.mjs'
import { sheetLifecycle } from './sheet-lifecycle.mjs'

const args = process.argv.slice(2)
if (args.some(arg => !/^--(port|dev-port|out)=/.test(arg))) throw new Error('Use --port, --dev-port or --out')
const { runId, port, devPort } = parseArgs(args)
const store = await new ArtifactStore(runId).prepare()
const results = []
const files = ['boundaries.mjs', 'app-edges.mjs', 'sheet-lifecycle.mjs', '../test/fixtures/sheet.html', '../test/fixtures/sheet.tsx']
const fingerprints = Object.fromEntries(await Promise.all(files.map(async file =>
  [file, sha256(await readFile(new URL(file, import.meta.url)))])))
let env, startupError
async function test(name, exercise) {
  let page
  const result = { name, checks: [], status: 'FAIL' }
  results.push(result)
  const check = (label, pass, evidence) => {
    result.checks.push({ label, pass: Boolean(pass), evidence })
    assert.ok(pass, label)
  }
  try {
    page = await openMotionPage(env)
    await page.setViewport({})
    await page.setReducedMotion(false)
    await exercise(page, check)
    assert.ok(result.checks.length > 0, 'No assertions')
  } catch (error) {
    result.error = String(error.stack ?? error)
    if (page) {
      const shot = await page.screenshot('failure').catch(() => null)
      if (shot) result.shot = store.relative(await store.writeShot(name, 1, 'failure', shot.data))
    }
  } finally {
    if (page) {
      result.errors = [...page.exceptions, ...page.session.errors, ...page.blocked]
      result.cleanup = await page.disposeContext()
      if (!result.error && !result.errors.length && result.cleanup.status === 'PASS') result.status = 'PASS'
    }
    console.log(result.status, name, result.checks.length, result.error?.split('\n')[0] ?? '')
  }
}
try {
  env = await ensureEnvironment({ port, devPort, log: console.log })
  await appEdges(test)
  await sheetLifecycle(test)
} catch (error) {
  startupError = String(error.stack ?? error)
  console.error(startupError)
} finally {
  const cleanup = env ? await env.cleanup() : []
  const pass = !startupError && results.length > 0 && results.every(r => r.status === 'PASS') &&
    cleanup.length === 2 && cleanup.every(r => r.status === 'PASS')
  const status = pass ? 'PASS' : 'FAIL'
  await writeNewJson(path.join(store.root, 'boundaries.json'), {
    runId, status, appFingerprint: env?.metadata.fingerprint, fingerprints, results, startupError, cleanup,
  })
  console.log('Boundaries', status, store.root)
  process.exitCode = pass ? 0 : 1
}
