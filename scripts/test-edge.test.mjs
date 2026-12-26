import { execFile } from 'node:child_process'
import { mkdtemp, rm, symlink } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { assertIdentity, reservePort } from './browser-process.mjs'
import {
  checkDirectory, edgeArguments, edgeCandidates, expectedEdge, profilePath, root, testPort, verifiedCdp,
} from './test-edge.mjs'

const macEdge = '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
const port = 9222

describe('project Edge launcher', () => {
  it('finds system and per-user macOS installs and respects an explicit path', () => {
    expect(edgeCandidates('darwin', {}, '/Users/Test User')).toEqual([macEdge, '/Users/Test User' + macEdge])
    expect(edgeCandidates('darwin', {}, '/Users/Test User', '/custom/path')).toEqual(['/custom/path'])
  })

  it('keeps Windows discovery order including the PATH fallback', () => {
    const env = { 'ProgramFiles(x86)': 'C:\\Program Files (x86)', ProgramFiles: 'C:\\Program Files' }
    expect(edgeCandidates('win32', env)).toEqual([
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      'msedge.exe',
    ])
  })

  it('rejects invalid ports and profiles outside this port’s directory', () => {
    for (const value of ['1023', '65536', 'a', '9222.1']) expect(() => testPort(value)).toThrow()
    const base = path.join(root, '.tmp', 'edge-test-profile-9222')
    expect(profilePath(port)).toBe(base)
    expect(profilePath(port, path.join(base, 'cold start'))).toBe(path.join(base, 'cold start'))
    for (const outside of ['.', '.tmp', '../other', '.tmp/edge-test-profile-9223', base + '0', base + '/../other']) {
      expect(() => profilePath(port, outside)).toThrow()
    }
  })

  it('rejects linked parents before creating a profile', async () => {
    const tmp = path.join(root, '.tmp')
    await checkDirectory(tmp, true)
    const dir = await mkdtemp(path.join(tmp, 'edge-path-test-'))
    try {
      await symlink(dir, path.join(dir, 'linked'), 'junction')
      await expect(checkDirectory(path.join(dir, 'linked', 'profile'), true)).rejects.toThrow('Unsafe Edge directory')
    } finally {
      await rm(dir, { recursive: true })
    }
  })

  it('passes a single profile argument and all isolation flags, even with spaces', () => {
    const profile = path.join(profilePath(port), 'cold start')
    const args = edgeArguments(port, profile)
    expect(args.filter(arg => arg.startsWith('--user-data-dir='))).toEqual(['--user-data-dir=' + profile])
    expect(args).toEqual(expect.arrayContaining([
      '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=9222', '--disable-sync',
      '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-features=ImportOnEachLaunch',
    ]))
    expect(args).not.toContain('--remote-allow-origins=*')
  })

  it('checks macOS executable, creation time and full command before allowing a stop', () => {
    const profile = '/project with spaces/.tmp/edge-test-profile-9222'
    const args = edgeArguments(port, profile)
    const expected = expectedEdge({ pid: 42, executable: macEdge, created: 'today', port, profile, args })
    const actual = { platform: 'darwin', pid: 42, exe: macEdge, created: 'today', command: [macEdge, ...args].join(' ') }
    expect(assertIdentity(actual, expected)).toBe(actual)
    for (const change of [{ pid: 43 }, { created: 'yesterday' }, { exe: 'other' },
      { command: actual.command.replace(profile, profile + '-other') },
      { command: actual.command.replace('--disable-sync', '') }]) {
      expect(() => assertIdentity({ ...actual, ...change }, expected)).toThrow()
    }
  })

  it('verifies quoted Windows paths and rejects a different profile', () => {
    const profile = 'D:\\Codex\\Markitem App\\.tmp\\edge-test-profile-9222'
    const exe = 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
    const args = edgeArguments(port, profile)
    const command = [exe, ...args].map(arg => arg.includes(' ') ? '"' + arg + '"' : arg).join(' ')
    const expected = expectedEdge({ pid: 42, executable: exe, port, profile, args })
    const actual = { pid: 42, exe, command }
    expect(assertIdentity(actual, expected)).toBe(actual)
    expect(() => assertIdentity({ ...actual, command: command.replace(profile, profile + '-other') }, expected)).toThrow()
  })

  it('rejects an occupied port without probing the service', async () => {
    let requests = 0
    const server = createServer((req, res) => { requests++; res.end() })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    try {
      await expect(reservePort(server.address().port)).rejects.toMatchObject({ code: 'EADDRINUSE' })
      expect(requests).toBe(0)
      expect(server.listening).toBe(true)
    } finally {
      await new Promise(resolve => server.close(resolve))
    }
  })

  it('refuses non-local CDP endpoints before connecting', async () => {
    await expect(verifiedCdp('http://example.invalid:9222')).rejects.toThrow('Expected local Edge CDP')
  })

  it('rejects a remote app URL before opening a browser session', async () => {
    await expect(promisify(execFile)(process.execPath, ['scripts/verify.mjs'], {
      cwd: root,
      env: { ...process.env, DEV_BASE: 'http://example.invalid:5173', VERIFY_CDP: 'http://example.invalid:9222' },
    })).rejects.toMatchObject({ code: 2, stderr: expect.stringContaining('Expected a local DEV_BASE') })
  })
})
