import { execSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const commit = process.env.WORKERS_CI_COMMIT_SHA
const stamp = '.tmp/worker-web-build-commit'
if (process.argv.includes('--record')) {
  if (commit) {
    mkdirSync('.tmp', { recursive: true })
    writeFileSync(stamp, commit)
  }
} else if (commit && existsSync(stamp) && readFileSync(stamp, 'utf8') === commit
    && existsSync('dist/index.html') && existsSync('dist/sw.js')) {
  console.log('Using web assets already built for this Workers Builds commit.')
} else {
  execSync('npm run build', { stdio: 'inherit' })
}
