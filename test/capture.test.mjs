import assert from 'node:assert/strict'
import { test } from 'node:test'
import { capturePage } from '../capture.mjs'
import { LIMITS, parseImport } from '../core.mjs'

// Small, local DOM doubles keep the package's Node tests browser-independent.
// Only the listed candidates are returned, in the order a browser would use.
function element(tag, attrs = {}, ...children) {
  const node = {
    nodeType: 1,
    childNodes: children.map(value => typeof value === 'string' ? { nodeType: 3, nodeValue: value } : value),
    style: { visibility: 'visible', ...attrs.style },
    getAttribute: key => attrs[key] ?? null,
    getClientRects: () => [{ top: 9999, width: 100, height: 20 }],
    matches(selector) {
      if (selector.includes('a[href]')) return tag === 'a' || (tag === 'button' && !!attrs['data-url'])
      return selector.split(', ').includes(tag) ||
        (attrs.hidden && selector.includes('[hidden]')) ||
        (attrs.class && selector.includes('.' + attrs.class))
    },
    closest(selector) {
      return this.matches(selector) ? this : this.parentElement?.closest(selector)
    },
    querySelector(selector) {
      return this.childNodes.find(child => child.matches?.(selector))
    },
  }
  for (const child of node.childNodes) child.parentElement = node
  return node
}

const link = (href, ...label) => element('a', { href }, ...label)
function capture(nodes, { url = 'https://linktr.ee/sam?ref=private#detail', title = '', meta = [] } = {}) {
  const document = {
    title,
    head: { querySelectorAll: () => meta },
    body: { querySelectorAll: () => nodes },
  }
  const globals = { document, location: { href: url }, getComputedStyle: node => node.style }
  const originals = new Map()
  try {
    for (const [key, value] of Object.entries(globals)) {
      originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
      Object.defineProperty(globalThis, key, { value, configurable: true })
    }
    return capturePage()
  } finally {
    for (const [key, previous] of originals) {
      if (previous) Object.defineProperty(globalThis, key, previous)
      else delete globalThis[key]
    }
  }
}

test('rendered headings, social icons and contact links feed the shared parser in order', () => {
  const result = capture([
    element('h1', {}, 'Sam & Lee'),
    link('https://instagram.com/sam', element('svg')),
    element('h2', {}, 'Work'),
    link('/prints?a=1&b=2', element('span', {}, 'Prints '), element('strong', {}, '& art')),
    element('button', { 'data-url': 'https://book.example/sam' }, 'Book'),
    link('https://photos.example/', element('img', { alt: 'Photos' })),
    link('mailto:sam%2Bwork@example.org?bcc=hidden@example.org', 'Email'),
    link('tel:+123456789;ext=1', 'Call'),
  ], {
    title: 'Sam | Linktree',
    meta: [element('meta', { property: 'og:description', content: 'Printmaker & artist' })],
  })
  assert.equal(result.sourceUrl, 'https://linktr.ee/sam')
  assert.doesNotMatch(result.html, /private|hidden|bcc|<img|<svg|<button/)
  const { cards: [card], warnings } = parseImport(result.html, 'html', result)
  assert.deepEqual(warnings, [])
  assert.equal(card.name, 'Sam & Lee')
  assert.equal(card.bio, 'Printmaker & artist')
  assert.equal(card.email, 'sam+work@example.org')
  assert.equal(card.phone, '+123456789 ext. 1')
  assert.deepEqual(card.links, [
    { label: 'Instagram', href: 'https://instagram.com/sam' },
    { label: 'Prints & art', heading: 'Work', href: 'https://linktr.ee/prints?a=1&b=2' },
    { label: 'Book', heading: 'Work', href: 'https://book.example/sam' },
    { label: 'Photos', heading: 'Work', href: 'https://photos.example/' },
  ])
})

test('hidden descendants, form values, share controls and unsafe URLs never enter captured HTML', () => {
  const hiddenLinks = [
    element('div', { hidden: true }), element('div', { style: { opacity: '0' } }),
    element('section', { style: { display: 'none' } }), element('form'), element('menu'),
  ].map(parent => Object.assign(link('/secret'), { parentElement: parent }))
  const result = capture([
    element('div', { class: 'card-title' }, 'Sam'),
    ...hiddenLinks,
    link('https://x.com/intent/tweet?url=secret', 'Tweet'),
    element('a', { href: '/secret', 'aria-label': 'Share this card' }, 'Copy'),
    link('https://sam:secret@example.org'), link('javascript:secret()'), link('data:,secret'),
    link('https://example.org/?access_token=secret'), link('mailto:?subject=secret'),
    link('https://example.org/#access-token=secret'), link('https://example.org/#/login?next=secret'),
    link('https://safe.example/', '<script> & "text"', element('script', {}, 'secret'),
      element('span', { hidden: true }, 'secret'), element('input', { value: 'secret' })),
  ], { meta: [element('meta', { name: 'csrf', content: 'secret' })] })
  assert.doesNotMatch(result.html, /secret|<script|<input|javascript:|data:/)
  assert.equal(result.html, '<h1>Sam</h1><a href="https://safe.example/">&lt;script&gt; &amp; &quot;text&quot;</a>')
})

test('rejects private and unsupported pages without echoing sensitive values', () => {
  for (const url of ['file:///secret', 'chrome://settings/secret', 'https://admin.example.org/secret',
    'https://example.org/settings/secret', 'https://example.org/#/edit/secret',
    'https://example.org/sam?token=secret', 'https://sam:secret@example.org/',
    'https://example.org/sam#access_token=secret', 'https://example.org/sam?mode=edit']) {
    const result = capture([link('https://safe.example/')], { url })
    assert.deepEqual(Object.keys(result), ['error'])
    assert.doesNotMatch(result.error, /secret/)
  }
})

test('the byte budget includes escaping and UTF-8, and only whole links survive', () => {
  const nodes = Array.from({ length: 240 }, (_, index) =>
    link('https://example.org/' + index + '?' + '&'.repeat(2000), '界'.repeat(256)))
  const result = capture(nodes)
  assert.equal(result.truncated, true)
  assert.ok(Buffer.byteLength(result.html) < LIMITS.bytes)
  assert.ok(result.html.endsWith('</a>'))
  const { cards: [card], warnings } = parseImport(result.html, 'html', result)
  assert.equal(warnings.length, 0)
  assert.ok(card.links.length > 0 && card.links.length < LIMITS.links)
})

test('public metadata is limited to text fields and explicit public buttons keep query destinations', () => {
  const result = capture([element('button', { 'data-url': '?product=1&order=new#all' }, 'Shop')], {
    title: 'Ari K - Designer - Paint & Co | Popl',
    url: 'https://popl.co/ari?ref=omit#section',
    meta: [element('meta', { property: 'og:image', content: 'https://omit.example' })],
  })
  assert.doesNotMatch(result.html, /omit|section/)
  const [card] = parseImport(result.html, 'html', result).cards
  assert.equal(card.name, 'Ari K')
  assert.equal(card.headline, 'Designer')
  assert.equal(card.company, 'Paint & Co')
  assert.equal(card.links[0].href, 'https://popl.co/ari?product=1&order=new#all')
})

test('empty and editing views return only a safe message', () => {
  for (const result of [
    capture([]),
    capture([element('h1', {}, 'Edit your profile')]),
    capture([link('/public')], { title: 'Dashboard | Sam' }),
  ]) {
    assert.deepEqual(Object.keys(result), ['error'])
    assert.doesNotMatch(result.error, /Dashboard|Sam/)
  }
})

test('the shared parser applies provider rules and the link limit before keeping contacts', () => {
  const button = element('button', { 'data-url': '/book' }, 'Book')
  const generic = capture([element('h1', {}, 'Sam'), button], { url: 'https://example.org/sam' })
  assert.deepEqual(parseImport(generic.html, 'html', generic).cards[0].links, [])
  const result = capture([
    button, button,
    ...Array.from({ length: 205 }, (_, index) => link('/w/' + index, String(index))),
    link('mailto:sam@example.org', 'Email'),
  ])
  const card = parseImport(result.html, 'html', result).cards[0]
  assert.equal(card.links.length, LIMITS.links)
  assert.equal(card.links[0].label, 'Book')
  assert.equal(card.links.at(-1).label, '198')
  assert.equal(card.email, 'sam@example.org')
})
