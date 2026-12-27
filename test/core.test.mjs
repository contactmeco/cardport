import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  LIMITS, emptyCard, exportCards, exportLinks, normalizeEmail, normalizePhone, normalizeUrl, parseImport,
} from '../core.mjs'

const ada = {
  name: 'Áda, "アダ" O’Neill',
  headline: '=Designer + developer',
  company: 'R&D, Inc.; Europe',
  location: 'London; UK',
  bio: 'A "quote", and a comma.\nBackslash \\ and literal \\n, semicolon; 你好 ✨',
  email: 'a+b@example.org',
  phone: '+44 (0)20 1234 5678',
  links: [
    { label: 'Book a call', href: 'https://example.org/book?t=1&ref=web', heading: 'Work' },
    { label: 'Hello \\ "there" & more', href: 'https://example.org/hello', heading: 'Work' },
    { label: '@adawrites', href: 'https://example.org/ada' },
    { label: "'formula", href: 'https://example.org/blog?key=a,b;c', heading: 'Posts' },
  ],
}
const kai = { ...emptyCard(), name: 'Kai', email: 'kai@example.org', links: [ada.links[0]] }

for (const format of ['json', 'csv', 'vcf', 'html']) {
  test(format + ' keeps two contacts, shared URLs, link order, headings and Unicode', () => {
    const output = exportCards([ada, kai], format)
    assert.deepEqual(parseImport(output), { cards: [ada, kai], warnings: [] })
  })
}

test('new cards are independent, and exporting never mutates the source', () => {
  const first = emptyCard()
  first.links.push({ label: 'Web', href: 'example.org' })
  assert.deepEqual(emptyCard().links, [])
  exportCards([first], 'json')
  assert.equal(first.links[0].href, 'example.org')
})

test('plain text supports fields, inline, consecutive, Markdown and short links', () => {
  const input = [
    'Name: Aya', 'Company: Studio', 'Email: aya@example.org', 'Phone: +1 213 555 0103',
    '# Portfolio', 'Work | https://example.org', 'Book a call', 'https://example.org/call',
    '[Posts](https://example.org/blog)', 'Social:', '- Photo www.example.org/images',
    'https://example.org/press — Press', 'Radio example.org/radio',
  ].join('\r\n')
  assert.deepEqual(parseImport(input), {
    cards: [{
      ...emptyCard(), name: 'Aya', company: 'Studio', email: 'aya@example.org', phone: '+1 213 555 0103',
      links: [
        { label: 'Work', href: 'https://example.org/', heading: 'Portfolio' },
        { label: 'Book a call', href: 'https://example.org/call', heading: 'Portfolio' },
        { label: 'Posts', href: 'https://example.org/blog', heading: 'Portfolio' },
        { label: 'Photo', href: 'https://www.example.org/images', heading: 'Social' },
        { label: 'Press', href: 'https://example.org/press', heading: 'Social' },
        { label: 'Radio', href: 'https://example.org/radio', heading: 'Social' },
      ],
    }],
    warnings: [],
  })
})

test('a pasted URL remains a URL, including query punctuation', () => {
  const href = 'https://example.org/search?q=some,items;more'
  assert.deepEqual(parseImport(href).cards[0].links, [{ label: 'example.org', href }])
})

test('only canonical HTTP(S) URLs can be exported', () => {
  for (const bad of [
    'javascript:alert(1)', 'data:text/html,<script>', 'file:///etc/passwd', '//example.org', '/path',
    'mailto:a@example.org', 'https://user:secret@example.org/', 'https:///example.org',
    'https://exa\nmple.org', 'https:\\\\example.org', 'https://bad url', 'https://x/a\u0000b',
    'https://example.org/' + 'x'.repeat(2048), {}, null,
  ]) assert.equal(normalizeUrl(bad), '')
  assert.equal(normalizeUrl(' EXAMPLE.org:443/path '), 'https://example.org/path')
  assert.equal(normalizeUrl('https://münchen.example/東京'), 'https://xn--mnchen-3ya.example/%E6%9D%B1%E4%BA%AC')
  assert.equal(normalizeEmail('mailto:one@example.org'), 'one@example.org')
  assert.equal(normalizePhone('tel:+491234;ext=17'), '+491234 ext. 17')
  assert.equal(normalizePhone('not a phone'), '')
  assert.equal(normalizeEmail('a@example.org\nbcc:b@example.org'), '')
})

test('JSON imports aliases and drops invalid fields with bounded warnings', () => {
  const result = parseImport(JSON.stringify({
    name: 'Ada', email: 'broken', phone: '---', links: [
      { url: 'example.org', title: 'First' }, { href: 'https://example.org/' },
      'http://example.org', null, ...Array(50).fill('javascript:void(0)'),
    ],
  }))
  assert.deepEqual(result.cards, [{ ...emptyCard(), name: 'Ada', links: [
    { label: 'First', href: 'https://example.org/' },
    { label: 'example.org', href: 'http://example.org/' },
  ] }])
  assert.equal(result.warnings.length, 4)
  assert.ok(result.warnings.some(value => value.includes('51 times')))
  assert.ok(result.warnings.some(value => value.includes('duplicate')))
})

test('CSV reads contact aliases with BOM, quoted names, newlines and semicolon delimiters', () => {
  const csv = '\uFEFFsep=;\r\nFirst Name;Last Name;E-mail 1 - Value;Phone 1 - Value;Notes;Website 1 - Type;Website 1 - Value\r\n' +
    'Ana;"García ""G""";ana@example.org;+34 123 456;"One; two\r\nthree";Site;example.org\r\n' +
    'Jun;Ito;jun@example.org;;;;\r\n'
  assert.deepEqual(parseImport(csv), {
    cards: [
      { ...emptyCard(), name: 'Ana García "G"', email: 'ana@example.org', phone: '+34 123 456',
        bio: 'One; two\nthree', links: [{ label: 'Site', href: 'https://example.org/' }] },
      { ...emptyCard(), name: 'Jun Ito', email: 'jun@example.org' },
    ],
    warnings: [],
  })
})

test('title/URL CSV groups links, preserving stable sort order and optional headings', () => {
  const result = parseImport('Title,URL,Order,Section\nTwo,example.org/2,2,Work\nOne,example.org/1,1,Work\nLast,example.org/3,2,')
  assert.deepEqual(result, { cards: [{ ...emptyCard(), links: [
    { label: 'One', href: 'https://example.org/1', heading: 'Work' },
    { label: 'Two', href: 'https://example.org/2', heading: 'Work' },
    { label: 'Last', href: 'https://example.org/3' },
  ] }], warnings: [] })
  assert.deepEqual(parseImport(exportLinks(ada)), { cards: [{ ...emptyCard(), links: ada.links }], warnings: [] })
})

test('headerless CSV, tab-separated rows and ambiguous name/URL contacts', () => {
  assert.equal(parseImport('Blog,example.com/blog\nShop,example.com/shop').cards[0].links.length, 2)
  assert.equal(parseImport('Label\tURL\nBlog\texample.com').cards[0].links[0].label, 'Blog')
  assert.equal(parseImport('Name,URL\nJen,example.com\nAlex,example.org').cards.length, 2)
})

test('CSV neutralizes formula prefixes and preserves literal quotes and international phones', () => {
  const card = { ...ada, company: '-1', bio: '＠foo', location: "'=literal", name: '=SUM(1,2)' }
  const csv = exportCards([card], 'csv')
  assert.match(csv, /"'=SUM\(1,2\)"/)
  assert.ok(csv.includes(",'-1,"))
  assert.ok(csv.includes(",'+44"))
  assert.ok(csv.includes(",'＠foo,"))
  assert.ok(csv.includes(",'@adawrites,"))
  assert.deepEqual(parseImport(csv).cards, [card])
})

test('malformed CSV stops before adding a partial contact', () => {
  const result = parseImport('name,email\nGood,good@example.org\n"Unfinished,no@example.org')
  assert.deepEqual(result.cards, [{ ...emptyCard(), name: 'Good', email: 'good@example.org' }])
  assert.match(result.warnings.join(' '), /quote/)
})

test('vCard 4 reads folded lines, structured names, preferred values and grouped labels', () => {
  const input = [
    'BEGIN:VCARD', 'VERSION:4.0', 'N:Nguyen;Tú;;Dr.;', 'TITLE:Front',
    ' end engineer', 'EMAIL:old@example.org', 'EMAIL;PREF=1:new@example.org',
    'TEL;VALUE=uri:tel:+12025550198;ext=55',
    'ADR;TYPE=home:;;Hidden street;New York;NY;10101;USA', 'ORG:Studio\\;Co;Research',
    'ITEM1.X-ABLabel:_$!<HomePage>!$_', 'item1.URL;TYPE="work:public":https://example.org',
    'NOTE:One\\nTwo\\, yes\\; path \\\\ here', 'END:VCARD',
    'BEGIN:VCARD', 'VERSION:3.0', 'FN:Jo', 'EMAIL:jo@example.org', 'END:VCARD',
  ].join('\r\n')
  const result = parseImport(input)
  assert.deepEqual(result.cards, [
    { name: 'Dr. Tú Nguyen', headline: 'Frontend engineer', company: 'Studio;Co',
      location: 'New York, NY, USA', phone: '+12025550198 ext. 55', email: 'new@example.org',
      bio: 'One\nTwo, yes; path \\ here', links: [{ label: 'HomePage', href: 'https://example.org/' }] },
    { ...emptyCard(), name: 'Jo', email: 'jo@example.org' },
  ])
  assert.equal(result.warnings.length, 1)
  assert.match(result.warnings[0], /preferred/)
})

test('UTF-8 vCard output folds at 75 bytes and keeps field-like text as text', () => {
  const card = { ...ada, name: '旅🚲'.repeat(70), bio: '界🚲'.repeat(500) + '\nEND:VCARD\nBEGIN:VCARD\nFN:Fake' }
  const output = exportCards([card], 'vcf')
  for (const line of output.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75)
  assert.equal(output.match(/^BEGIN:VCARD$/gm).length, 1)
  assert.deepEqual(parseImport(output), { cards: [card], warnings: [] })
})

test('saved markup is parsed as inert data with nested labels, entities and contact links', () => {
  const html = [
    '<!doctype html><title>Not the display name</title><h1>Fr&#233;d &amp; Jo</h1>',
    '<meta name="description" content="Rock &amp; Roll">',
    '<script>const x = \'<a href="https://hidden.example">bad</a>\'</script>',
    '<!-- <a href="https://hidden.example">comment</a> -->',
    '<style>.hidden { display: none }</style><base href="https://hidden.example/">',
    '<h2>Work &#x1F31F;</h2><a href="https://example.org/?a=b&amp;c=d"><span>Work</span> &amp; <strong>play</strong></a>',
    '<a aria-label="Contact" href="https://example.org/contact"><svg><title>Arrow</title></svg></a>',
    '<a href=https://example.org/image><img alt="Pictures" src="https://images.example/test"></a>',
    '<a href="mailto:hello%2Bweb@example.org?subject=Hi">Email</a><a href="tel:+123456">Phone</a>',
    '<a href="javascript&#58;alert(1)">unsafe</a><a href="/other">relative</a>',
  ].join('')
  const result = parseImport(html)
  assert.deepEqual(result.cards, [{
    ...emptyCard(), name: 'Fréd & Jo', bio: 'Rock & Roll', email: 'hello+web@example.org', phone: '+123456',
    links: [
      { href: 'https://example.org/?a=b&c=d', label: 'Work & play', heading: 'Work 🌟' },
      { href: 'https://example.org/contact', label: 'Contact', heading: 'Work 🌟' },
      { href: 'https://example.org/image', label: 'Pictures', heading: 'Work 🌟' },
    ],
  }])
  assert.equal(result.warnings.length, 1)
  assert.match(result.warnings[0], /2 times/)
})

test('HTML escapes all content and discards unsafe links after manual edits', () => {
  const card = {
    ...emptyCard(),
    name: '</title><script>alert(1)</script>',
    bio: '<img src=x onerror="one()">',
    email: 'user@example.org?bcc=someone@example.org',
    links: [{ label: '"<img />', heading: '"><svg onload=x>', href: 'example.org/?a=b&c=d' },
      { href: 'javascript:alert(1)', label: 'bad' }],
  }
  const html = exportCards([card], 'html')
  assert.doesNotMatch(html, /<script|<img|<svg|javascript:|bcc=/i)
  assert.ok(html.includes('href="https://example.org/?a=b&amp;c=d"'))
  assert.ok(html.includes('&lt;script&gt;'))
  assert.equal(parseImport(html).cards[0].name, card.name)
})

test('sizes count UTF-8 bytes, cards, links and surrogate-safe text limits', () => {
  assert.match(parseImport('界'.repeat(700000)).warnings[0], /2 MiB/)
  const many = parseImport(JSON.stringify({ cards: Array.from({ length: 501 }, () => kai) }))
  assert.equal(many.cards.length, LIMITS.cards)
  assert.match(many.warnings[0], /500/)
  const result = parseImport(JSON.stringify({
    name: 'x'.repeat(255) + '😀',
    bio: 'x'.repeat(4001),
    links: Array.from({ length: 201 }, (_, i) => 'https://example.org/' + i),
  }))
  assert.equal(result.cards[0].name, 'x'.repeat(255))
  assert.equal(result.cards[0].bio.length, 4000)
  assert.equal(result.cards[0].links.length, 200)
  assert.equal(result.warnings.length, 3)
})

test('missing, unsupported and malformed inputs yield useful warnings and no contacts', () => {
  for (const [input, format] of [
    ['', 'auto'], ['<html></html>', 'auto'], ['not JSON', 'json'], ['{"version":2,"format":"cardport"}', 'auto'],
    ['BEGIN:VCARD\nFN:Incomplete', 'vcf'], ['unrecognized,data\none,two', 'csv'], ['x', '__proto__'],
    ['{"__proto__":{"name":"unexpected"}}', 'json'], ['[]', 'auto'], ['null', 'json'],
    ['javascript:alert(1)', 'text'], ['Not a profile', 'text'],
  ]) {
    const result = parseImport(input, format)
    assert.equal(result.cards.length, 0)
    assert.ok(result.warnings.length > 0)
  }
})

test('space-separated paste and single-column CSV retain URLs without mixing contacts', () => {
  const links = ['https://one.example/', 'https://two.example/']
  for (const input of [links.join(' '), 'url\n' + links.join('\n')]) {
    const parsed = parseImport(input)
    assert.deepEqual(parsed.cards[0].links.map(link => link.href), links)
    assert.equal(parsed.warnings.length, 0)
  }
  assert.equal(parseImport('email\nada@example.org\nlin@example.org').cards.length, 2)
})

test('CSV position orders links before deduplication, but is a role on contact records', () => {
  const input = 'Title,URL,Position\nLate,example.org,10\nFirst,example.net,1\nSecond,example.org,2'
  const parsed = parseImport(input)
  assert.deepEqual(parsed.cards[0].links.map(link => link.label), ['First', 'Second'])
  assert.match(parsed.warnings[0], /duplicate/)
  const people = parseImport('Name,Position,URL\nAda,Engineer,example.org\nMax,Artist,example.org')
  assert.equal(people.cards.length, 2)
  assert.equal(people.cards[1].headline, 'Artist')
})

test('empty or malformed Unicode cannot break HTML rendering', () => {
  const card = { ...emptyCard(), name: 'Ada\ud800', email: 'unknown\udfff@example.org', bio: '東京🚀' }
  const output = exportCards([card], 'html')
  assert.doesNotMatch(output, /mailto:/)
  assert.equal(parseImport(output).cards[0].name, 'Ada')
  assert.equal(parseImport(output).cards[0].bio, '東京🚀')
})
