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
