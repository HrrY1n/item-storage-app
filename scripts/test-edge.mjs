import { constants } from 'node:fs'
import { access, lstat, mkdir, readFile, stat, unlink } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { homedir } from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { assertIdentity, processIdentity, verifyOwned } from './browser-process.mjs'

export const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)))
const tmp = path.join(root, '.tmp')
const isolation = ['--disable-sync', '--no-first-run', '--no-default-browser-check',
  '--disable-extensions', '--disable-features=ImportOnEachLaunch']

export function option(name, fallback) {
  const prefix = '--' + name + '='
  return process.argv.slice(2).find(value => value.startsWith(prefix))?.slice(prefix.length) ?? fallback
}

export function testPort(value = option('port', process.env.EDGE_TEST_PORT ?? '9222')) {
  const port = Number(value)
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid --port: ' + value)
  return port
}

export function edgeCandidates(platform, env, home, configured) {
  if (configured !== undefined) return [configured]
  if (platform === 'darwin') {
    return ['/Applications', path.posix.join(home, 'Applications')].map(dir =>
      path.posix.join(dir, 'Microsoft Edge.app/Contents/MacOS/Microsoft Edge'))
  }
  if (platform === 'win32') {
    const dirs = [env['ProgramFiles(x86)'], env.ProgramFiles].filter(Boolean)
    return [...dirs.map(dir => path.win32.join(dir, 'Microsoft', 'Edge', 'Application', 'msedge.exe')), 'msedge.exe']
  }
  return []
}

export async function findEdge() {
  const configured = option('edge', process.env.EDGE_PATH)
  for (const candidate of edgeCandidates(process.platform, process.env, homedir(), configured)) {
    if (process.platform === 'win32' && candidate === 'msedge.exe') return candidate
    try {
      const file = path.resolve(root, candidate)
      await access(file, constants.X_OK)
      if ((await stat(file)).isFile()) return file
    } catch (error) {
      if (!['ENOENT', 'EACCES', 'ENOTDIR'].includes(error.code)) throw error
    }
  }
  throw new Error('Microsoft Edge executable not found. Set EDGE_PATH or --edge=<executable>.')
}

export function profilePath(port, value) {
  const base = path.join(tmp, 'edge-test-profile-' + port)
  const profile = path.resolve(root, value ?? base)
  if (profile !== base && !profile.startsWith(base + path.sep)) {
    throw new Error('Refusing a profile outside ' + base)
  }
  return profile
}

// Check each parent before creating its children. A lexical prefix alone allows a symlink escape.
export async function checkDirectory(directory, create = false) {
  const parts = path.relative(root, directory).split(path.sep)
  if (parts[0] !== '.tmp' || parts.includes('..')) throw new Error('Expected a project test directory')
  let current = root
  for (const part of parts) {
    current = path.join(current, part)
    if (create) await mkdir(current, { mode: 0o700 }).catch(error => {
      if (error.code !== 'EEXIST') throw error
    })
    const info = await lstat(current)
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Unsafe Edge directory: ' + current)
  }
}

export const pidPath = port => path.join(tmp, 'edge-test-' + port + '.pid.json')

export function edgeArguments(port, profile) {
  return [
    '--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=' + port,
    '--user-data-dir=' + profile, '--profile-directory=Default',
    ...isolation, '--disable-background-networking', '--disable-component-update',
    '--password-store=basic', ...(process.platform === 'darwin' ? ['--use-mock-keychain'] : []),
    'about:blank',
  ]
}

export async function readRecord(port) {
  const file = pidPath(port)
  let record
  try {
    await checkDirectory(tmp)
    const info = await lstat(file)
    if (!info.isFile() || info.nlink !== 1) throw new Error('Unsafe Edge PID file')
    record = JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
  if (!Number.isInteger(record?.pid) || record.pid < 2 || record.port !== port || !record.executable ||
      record.profile !== profilePath(port, record.profile) || !Array.isArray(record.args)) {
    throw new Error('Refusing an untrusted Edge PID record')
  }
  await checkDirectory(record.profile)
  return record
}

export function expectedEdge(record) {
  return {
    pid: record.pid, exe: record.executable, created: record.created, argv: record.args,
    tokens: ['--remote-debugging-address=127.0.0.1', '--remote-debugging-port=' + record.port,
      '--user-data-dir=' + record.profile, ...isolation],
  }
}

export async function verifiedCdp(base, expectedPid) {
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) throw new Error('Expected local Edge CDP')
  const port = testPort(new URL(base).port)
  const record = await readRecord(port)
  if (!record) throw new Error('Start the project Edge launcher first')
  if (expectedPid !== undefined && record.pid !== expectedPid) throw new Error('Edge PID record changed')
  await verifyOwned(expectedEdge(record), port)
  const response = await fetch(base + '/json/version', { redirect: 'error', signal: AbortSignal.timeout(3000) })
  if (!response.ok) throw new Error('CDP HTTP ' + response.status)
  const version = await response.json()
  if (new URL(version.webSocketDebuggerUrl).origin !== 'ws://127.0.0.1:' + port) throw new Error('Unexpected CDP endpoint')
  return version
}

export async function stopEdge(port, expectedPid) {
  const record = await readRecord(port)
  if (!record) return { stopped: false, reason: 'no pid file', port }
  const { pid } = record
  if (expectedPid !== undefined && pid !== expectedPid) throw new Error('Edge PID record changed')
  const actual = await processIdentity(pid)
  if (actual) {
    assertIdentity(actual, expectedEdge(record))
    try {
      if (process.platform === 'win32') {
        execFileSync('taskkill.exe', ['/PID', String(pid), '/F'], { stdio: 'ignore', windowsHide: true })
      } else {
        process.kill(pid, 'SIGTERM')
      }
    } catch (error) {
      if (await processIdentity(pid)) throw error
    }
    const deadline = Date.now() + 10000
    while (await processIdentity(pid)) {
      if (Date.now() > deadline) throw new Error('Edge has not exited. Keeping the PID record.')
      await sleep(150)
    }
  }
  if ((await readRecord(port))?.pid !== pid) throw new Error('Edge PID record changed')
  await unlink(pidPath(port))
  return { stopped: Boolean(actual), pid, port, profile: record.profile }
}
