import assert from 'node:assert/strict'
import { Resolver } from 'node:dns/promises'
import { EventEmitter } from 'node:events'
import https from 'node:https'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { readPublicPage, validatePublicUrl } from '../fetch-page.mjs'

const page = 'https://example.org/profile?private=redact-me'
const ipv4 = '93.184.216.34'
const ipv6 = '2606:4700:4700::1111'
function response(statusCode = 200, headers = {}, chunks = [Buffer.from('<h1>Sam</h1>')]) {
  return Object.assign(Readable.from(chunks), {
    statusCode,
    headers: { 'content-type': 'text/html; charset="utf-8"', ...headers },
    complete: true,
  })
}

// Stub both address families and the socket boundary. No internet, local
// servers, credentials or TLS exceptions are required for these tests.
function network(t, replies = [], a = async () => [ipv4], aaaa = async () => []) {
  const queries = []
  const requests = []
  t.mock.method(Resolver.prototype, 'resolve4', host => {
    queries.push(host)
    return a(host)
  })
  t.mock.method(Resolver.prototype, 'resolve6', aaaa)
  t.mock.method(https, 'get', (url, options, deliver) => {
    requests.push({ url, options })
    const next = replies.shift()
    const req = new EventEmitter()
    queueMicrotask(() => {
      if (next instanceof Error) req.emit('error', next)
      else if (next) deliver(next)
      else req.emit('error', new Error('Unexpected request'))
    })
    return req
  })
  return { queries, requests }
}

test('provider preflight validates the public URL without fetching it', async t => {
  const { queries, requests } = network(t)
  assert.equal(await validatePublicUrl('HTTPS://EXAMPLE.ORG:443/alex?show=1#omit'), 'https://example.org/alex?show=1')
  assert.deepEqual(queries, ['example.org'])
  assert.equal(requests.length, 0)
})

test('invalid URLs and non-public literals fail before DNS or network access', async t => {
  const { queries, requests } = network(t)
  for (const url of [
    '', null, '/relative', 'example.org', 'file:///tmp/profile', 'http://example.org',
    'https://redact-me:pass@example.org/', 'https://example.org:8443/', 'https://example.org\\@localhost/',
    'https://example.org/\npath', 'https://example.org/' + 'x'.repeat(2048),
    ...['localhost', 'a.localhost.', 'localhost.localdomain', 'host.internal', 'local.lan', 'metadata.google.internal',
      '192.168.0.1', '127.1', '0x7f000001', '2130706433', '169.254.169.254', '168.63.129.16',
      '[::1]', '[::]', '[::ffff:127.0.0.1]', '[::ffff:7f00:1]', '[fe80::1]', '[fd00::2]',
      '[2002:7f00:1::]', '[64:ff9b::7f00:1]', '[2001:db8::1]', '[3fff::1]', '[ff02::1]',
    ].map(host => 'https://' + host + '/'),
  ]) {
    await assert.rejects(readPublicPage(url), error => {
      assert.match(error.message, /public/i)
      assert.doesNotMatch(error.message, /redact-me|example\.org/)
      return true
    })
  }
  assert.deepEqual(queries, [])
  assert.deepEqual(requests, [])
})

test('a private or special answer in either family disqualifies the entire host', async t => {
  let bad
  const { requests } = network(t, [], async () => bad.includes(':') ? [ipv4] : [ipv4, bad],
    async () => bad.includes(':') ? [ipv6, bad] : [ipv6])
  for (bad of [
    '0.0.0.0', '10.2.3.4', '100.127.255.255', '127.0.0.1', '172.31.0.1',
    '192.0.0.1', '192.0.2.99', '198.19.0.1', '198.51.100.2', '203.0.113.1',
    '224.0.0.1', '255.255.255.255', '::ffff:c0a8:1', '::ffff:8.8.8.8', '2001:2::1',
    '2001::1', '2001:20::1', '2620:4f:8000::1', '3ffe::1', '5f00::1', 'fc00::1',
  ]) {
    await assert.rejects(validatePublicUrl(page), /public Internet/)
    await assert.rejects(readPublicPage(page), /public Internet/)
  }
  assert.deepEqual(requests, [])
})

test('only redirect targets are fetched, with fresh pinned DNS, no referrer and no cookies', async t => {
  const redirect = response(302, { location: '/next', 'set-cookie': ['session=redact-me'] })
  const final = response(200, { 'content-type': 'application/xhtml+xml' }, [Buffer.from('<h1>Zoë</h1>')])
  const { queries, requests } = network(t, [
    redirect, response(308, { location: 'https://other.example.org/end#private' }), final,
  ], async host => host === 'example.org' ? [ipv4] : [], async () => [ipv6])
  assert.deepEqual(await readPublicPage(page + '#hidden'), {
    html: '<h1>Zoë</h1>', sourceUrl: 'https://other.example.org/end',
  })
  assert.deepEqual(queries, ['example.org', 'example.org', 'other.example.org'])
  assert.deepEqual(requests.map(r => r.url.href), [page, 'https://example.org/next', 'https://other.example.org/end'])
  for (const { options, url } of requests) {
    assert.equal(options.agent, false)
    assert.equal(options.rejectUnauthorized, true)
    assert.equal(options.signal, requests[0].options.signal)
    assert.match(options.headers['User-Agent'], /CardPort/)
    assert.equal(options.headers['Accept-Encoding'], 'identity')
    assert.equal(options.headers['Cache-Control'], 'no-store')
    assert.doesNotMatch(Object.keys(options.headers).join(','), /referer|cookie|authorization/i)
    const expected = url.hostname === 'example.org' ? { address: ipv4, family: 4 } : { address: ipv6, family: 6 }
    const pinned = await new Promise((resolve, reject) => {
      options.lookup(url.hostname, {}, (err, address, family) => err ? reject(err) : resolve({ address, family }))
    })
    assert.deepEqual(pinned, expected)
  }
  assert.equal(queries.length, 3)
  assert.ok(redirect.destroyed && final.destroyed)
})

test('redirects cannot change to an unsafe URL or use changed private DNS answers', async t => {
  const addresses = []
  const replies = []
  const { requests } = network(t, replies, async () => [addresses.shift() || ipv4])
  for (const location of ['http://example.org', '//127.0.0.1/', 'https://[::1]/', '//secret@example.org/', undefined]) {
    replies.push(response(301, { location }))
    await assert.rejects(readPublicPage(page), /public/i)
  }
  addresses.push(ipv4, '10.0.0.1')
  replies.push(response(302, { location: '/second' }))
  await assert.rejects(readPublicPage(page), /public Internet/)
  assert.equal(requests.length, 6)
})

test('three redirects exhaust the budget without making a fourth request', async t => {
  const { requests } = network(t, [1, 2, 3].map(n => response(307, { location: '/hop-' + n })))
  await assert.rejects(readPublicPage(page), /Too many redirects/)
  assert.equal(requests.length, 3)
})

test('status errors, byte limits, HTML type and UTF-8 validation fail closed', async t => {
  const replies = []
  network(t, replies)
  for (const [reply, reason] of [
    [response(403), /403.*export/], [response(429), /429.*Wait/], [response(404), /404/],
    [response(200, { 'content-type': 'application/octet-stream' }), /HTML/],
    [response(200, { 'content-type': 'text/html; charset=iso-8859-1' }), /UTF-8/],
    [response(200, { 'content-encoding': 'gzip' }), /compressed/],
    [response(200, { 'content-length': '2097153' }), /2 MiB/],
    [response(200, {}, [Buffer.alloc(2097152), Buffer.alloc(1)]), /2 MiB/],
    [response(200, {}, [Buffer.from([0xff])]), /UTF-8/],
    [Object.assign(response(), { complete: false }), /ended early/],
    [new Error('TLS failure at ' + page), /securely/],
  ]) {
    replies.push(reply)
    await assert.rejects(readPublicPage(page), error => {
      assert.match(error.message, reason)
      assert.doesNotMatch(error.message, /redact-me|example\.org/)
      return true
    })
    if (!(reply instanceof Error)) assert.ok(reply.destroyed)
  }
})

test('the deadline cancels pending DNS before it can start HTTPS', async t => {
  let cancel
  let expire
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => {
    assert.equal(ms, 10_000)
    expire = fn
  })
  t.mock.method(Resolver.prototype, 'cancel', () => cancel([]))
  const { requests } = network(t, [], () => new Promise(resolve => { cancel = resolve }))
  const pending = readPublicPage(page)
  expire()
  await assert.rejects(pending, /timed out/)
  assert.equal(requests.length, 0)
})

test('the deadline also aborts a stalled HTTPS request without waiting for its callback', async t => {
  let expire
  let signal
  t.mock.method(globalThis, 'setTimeout', fn => { expire = fn })
  t.mock.method(https, 'get', (_url, options) => {
    signal = options.signal
    queueMicrotask(expire)
    return new EventEmitter()
  })
  await assert.rejects(readPublicPage('https://' + ipv4 + '/profile'), /timed out/)
  assert.ok(signal.aborted)
})
