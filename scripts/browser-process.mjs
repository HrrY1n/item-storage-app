// Shared by the isolated Edge launcher and MotionLab. Only inspect a known child PID.
import { execFile } from 'node:child_process'
import { createServer } from 'node:net'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const options = { windowsHide: true, timeout: 10000 }

export function reservePort(port) {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen({ host: '127.0.0.1', port, exclusive: true }, () => {
      const chosen = server.address().port
      server.close(error => error ? reject(error) : resolve(chosen))
    })
  })
}

async function macIdentity(pid) {
  const ps = fields => exec('/bin/ps', ['-ww', '-p', String(pid), '-o', fields], {
    ...options, env: { ...process.env, LC_ALL: 'en_US.UTF-8', TZ: 'UTC' },
  })
  try {
    // Darwin truncates comm unless it is the last column. Keep the full executable path.
    const [info, args] = await Promise.all([ps('lstart=,stat=,comm='), ps('command=')])
    const match = /^(.{24})\s+(\S+)\s+(.+)$/.exec(info.stdout.trimEnd())
    if (!match) throw new Error('Cannot read process identity')
    const [, created, state, exe] = match
    if (state.startsWith('Z')) return null
    return { pid, created, exe, command: args.stdout.trimEnd(), platform: 'darwin' }
  } catch (error) {
    if (error.code === 1 && !error.stdout?.trim() && !error.stderr?.trim()) return null
    throw error
  }
}

export async function processIdentity(pid) {
  if (!Number.isInteger(pid) || pid < 1) throw new Error('Invalid owned PID')
  if (process.platform === 'darwin') return macIdentity(pid)
  if (process.platform !== 'win32') throw new Error('Process verification requires macOS or Windows')
  const script = '$p=Get-CimInstance Win32_Process -Filter "ProcessId = ' + pid + '"; if($p){[pscustomobject]@{pid=$p.ProcessId;exe=$p.ExecutablePath;command=$p.CommandLine;created=$p.CreationDate.ToUniversalTime().ToString("o")}|ConvertTo-Json -Compress}'
  const { stdout } = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], options)
  return stdout.trim() ? JSON.parse(stdout) : null
}

export function assertIdentity(actual, expected) {
  if (!actual || actual.pid !== expected.pid || !actual.command || !actual.exe) throw new Error('BLOCKED: owned process is not identifiable')
  if (expected.created && actual.created !== expected.created) throw new Error('BLOCKED: owned PID was reused')
  if (actual.platform === 'darwin') {
    // ps renders argv without quoting. Compare the whole invocation, including spaces in paths.
    if ((expected.exe && expected.exe !== actual.exe) || !expected.argv ||
        actual.command !== [actual.exe, ...expected.argv].join(' ') ||
        expected.tokens.some(token => !expected.argv.includes(token))) throw new Error('BLOCKED: process command mismatch')
  } else {
    const normalize = value => value.replaceAll('"', '').toLowerCase().replaceAll('\\', '/')
    if (expected.exe && normalize(expected.exe) !== normalize(actual.exe) &&
        !(expected.exe === 'msedge.exe' && normalize(actual.exe).endsWith('/msedge.exe'))) {
      throw new Error('BLOCKED: process executable mismatch')
    }
    const command = new Set((actual.command.match(/(?:[^\s"]|"[^"]*")+/g) ?? []).map(normalize))
    if (expected.tokens.some(token => !command.has(normalize(token)))) throw new Error('BLOCKED: process command mismatch')
  }
  return actual
}

export async function verifyOwned(expected, port) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid port')
  const actual = assertIdentity(await processIdentity(expected.pid), expected)
  if (process.platform === 'darwin') {
    const { stdout } = await exec('/usr/sbin/lsof', [
      '-nP', '-a', '-p', String(expected.pid), '-iTCP:' + port, '-sTCP:LISTEN', '-Fpn',
    ], options)
    const lines = stdout.split('\n')
    if (!lines.includes('p' + expected.pid) || !lines.includes('n127.0.0.1:' + port)) {
      throw new Error('BLOCKED: missing owned loopback listener')
    }
  } else {
    const script = '@(Get-NetTCPConnection -State Listen -LocalPort ' + port + ' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique) | ConvertTo-Json -Compress'
    const { stdout } = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], options)
    const value = stdout.trim() ? JSON.parse(stdout) : []
    const owners = Array.isArray(value) ? value : [value]
    if (owners.length !== 1 || owners[0] !== expected.pid) throw new Error('BLOCKED: port does not belong to this process')
  }
  return actual
}
