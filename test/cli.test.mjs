import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { test } from 'node:test'
import { parseImport } from '../core.mjs'

const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url))
const contacts = 'name,email,website\nJane,jane@example.org,example.org/jane\nMåns,m@example.org,example.org/mans'

function run(args, input = '') {
  return spawnSync(process.execPath, [cli, ...args], { input, encoding: 'utf8' })
}

// Start the real CLI after installing offline fixtures in its process. A
// pasted URL, usage error or --help must work without touching either mock.
function runProfile(args, html = null, input = '') {
  const setup = `
    import { Resolver } from 'node:dns/promises'
    import { EventEmitter } from 'node:events'
    import https from 'node:https'
    import { Readable } from 'node:stream'
    const html = ${JSON.stringify(html)}
    const replies = ['/alex/profile', null]
    Resolver.prototype.resolve4 = async () => {
      if (html === null) process.exit(90)
      return ['93.184.216.34']
    }
    Resolver.prototype.resolve6 = async () => []
    https.get = (url, options, callback) => {
      if (!replies.length || html === null) process.exit(91)
      const location = replies.shift()
      callback(Object.assign(Readable.from([Buffer.from(html)]), {
        headers: { 'content-type': 'text/html', location },
        statusCode: location ? 302 : 200,
        complete: true,
      }))
      return new EventEmitter()
    }
    await import(${JSON.stringify(new URL('../cli.mjs', import.meta.url).href)})
  `
  return spawnSync(process.execPath, ['--input-type=module', '--eval', setup, '--', ...args], { input, encoding: 'utf8' })
}

test('CLI converts stdin and reserves stderr for warnings', () => {
  const result = run(['--to', 'vcf', '-'], 'Hello https://example.org\nAgain https://example.org/')
  assert.equal(result.status, 0)
  assert.match(result.stderr, /duplicate/)
  assert.ok(result.stdout.startsWith('BEGIN:VCARD\r\n'))
  assert.equal(parseImport(result.stdout).cards[0].links[0].label, 'Hello')
  const json = run([], contacts)
  assert.equal(json.status, 0)
  assert.equal(JSON.parse(json.stdout).cards.length, 2)
})

test('CLI reads a named local file and honors 1-based contact selection', t => {
  const dir = mkdtempSync(fileURLToPath(new URL('fixture-', import.meta.url)))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'contacts.csv')
  writeFileSync(path, contacts)
  const result = run(['--from=csv', '--to', 'links', '--card', '2', path])
  assert.equal(result.status, 0)
  assert.equal(result.stdout, 'order,heading,label,url\r\n1,,example.org,https://example.org/mans\r\n')
  assert.equal(result.stderr, '')
})

test('CLI refuses to combine contacts, select absent cards or silently ignore errors', () => {
  for (const [args, input] of [
    [['--to', 'links'], contacts],
    [['--card', '3'], contacts],
    [['--to', 'pdf'], contacts],
    [['--from', 'json'], '{'],
    [[], 'x'.repeat(2097153)],
  ]) {
    const result = run(args, input)
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, /cardport:/)
  }
})

test('only an explicit --url requests a profile, and local text stays one link', () => {
  const text = runProfile(['--to', 'links'], null, 'https://example.org/alex')
  assert.equal(text.status, 0)
  assert.equal(text.stdout, 'order,heading,label,url\r\n1,,example.org,https://example.org/alex\r\n')
  const help = runProfile(['--url', 'https://example.org/alex', '--help'])
  assert.equal(help.status, 0)
  assert.match(help.stdout, /--url/)
  assert.match(help.stdout, /permission/)
  assert.match(help.stdout, /offline/)
})

test('CLI checks input modes and options before fetching or printing a sensitive URL', () => {
  const url = 'https://example.org/alex?key=redact-me'
  for (const extra of [['-'], ['file.html'], ['--url', url], ['--from', 'csv'], ['--to', 'pdf'], ['--card', '0']]) {
    const result = runProfile(['--url', url, ...extra])
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.doesNotMatch(result.stderr, /redact-me|example\.org/)
  }
})

test('CLI resolves links against the final profile URL and ignores scripts and images', () => {
  const html = '<h1>Sam</h1><script>throw Error("no")</script><img src="https://tracking.example.org/pixel">' +
    '<a href="./work">Portfolio</a><a href="https://other.example.org/">About</a>'
  const url = 'https://example.org/start?key=redact-me'
  const links = runProfile(['--url', url, '--to', 'links'], html)
  assert.equal(links.status, 0, links.stderr)
  assert.equal(links.stdout, 'order,heading,label,url\r\n1,,Portfolio,https://example.org/alex/work\r\n2,,About,https://other.example.org/\r\n')
  const json = runProfile(['--url=' + url, '--to', 'json'], html)
  assert.equal(json.status, 0, json.stderr)
  assert.doesNotMatch(json.stdout + json.stderr, /redact-me|tracking/)
  assert.equal(JSON.parse(json.stdout).cards[0].name, 'Sam')
})

test('CLI gives a local import alternative for dynamic pages without emitting an empty link list', () => {
  for (const html of ['<script>loadProfile()</script>', '<h1>Profile</h1><button onclick="open()">Click</button>']) {
    const result = runProfile(['--url', 'https://example.org/profile', '--to', 'links'], html)
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, /JavaScript.*copy your links/)
  }
})
