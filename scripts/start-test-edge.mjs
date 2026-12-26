import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { open, unlink } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { processIdentity, reservePort } from './browser-process.mjs'
import {
  checkDirectory, edgeArguments, findEdge, option, pidPath, profilePath,
  readRecord, root, stopEdge, testPort, verifiedCdp,
} from './test-edge.mjs'

const port = testPort()
const profile = profilePath(port, option('profile', process.env.EDGE_TEST_PROFILE))
const executable = await findEdge()
const previous = await readRecord(port)
if (previous) {
  if (await processIdentity(previous.pid)) throw new Error('Test Edge is already running on port ' + port)
  await stopEdge(port, previous.pid)
}

// Never probe an existing browser or a different service for CDP readiness.
await reservePort(port)
await checkDirectory(path.join(profile, 'Default'), true)
const args = edgeArguments(port, profile)
const file = pidPath(port)
const handle = await open(file, 'wx', 0o600)
let child, record
try {
  child = spawn(executable, args, { cwd: root, detached: true, stdio: 'ignore', windowsHide: true })
  await once(child, 'spawn')
  child.unref()
  record = { pid: child.pid, port, profile, executable, args, started_at: new Date().toISOString() }
  // Keep the PID recorded even if the first OS query fails. Readiness still requires ownership.
  const identity = await processIdentity(child.pid).catch(() => null)
  if (identity) record.created = identity.created
  await handle.writeFile(JSON.stringify(record, null, 2) + '\n')
} catch (error) {
  if (!child?.pid) await unlink(file)
  throw error
} finally {
  await handle.close()
}

async function waitForCdp() {
  const deadline = Date.now() + 20000
  let lastError
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error('Test Edge exited before CDP was ready')
    await sleep(250)
    try {
      return await verifiedCdp('http://127.0.0.1:' + port, record.pid)
    } catch (error) {
      lastError = error
    }
  }
  throw new Error('Edge CDP did not become ready on ' + port, { cause: lastError })
}

try {
  const cdp = await waitForCdp()
  console.log(JSON.stringify({ ...record, cdp }, null, 2))
} catch (error) {
  await stopEdge(port, record.pid)
  throw error
}
