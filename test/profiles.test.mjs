import assert from 'node:assert/strict'
import { test } from 'node:test'
import { emptyCard, exportCards, parseImport, profileProvider } from '../core.mjs'

const page = (html, sourceUrl) => parseImport(html, 'auto', { sourceUrl })
const structured = data => '<script type="application/ld+json">' + JSON.stringify(data) + '</script>'

test('recognises profile hosts and their subdomains, not lookalikes or short links', () => {
  const providers = {
    Linktree: ['linktr.ee', 'www.linktree.com'],
    Popl: ['poplme.co', 'team.poplme.co', 'popl.co'],
    Blinq: ['blinq.me', 'cards.blinq.me'],
    HiHello: ['hihello.me', 'www.hihello.com'],
    Website: ['linktr.ee.example.org', 'notpoplme.co', 'blinq.me.invalid', 'nothihello.com', 'tr.ee'],
  }
  for (const [provider, hosts] of Object.entries(providers)) {
    for (const host of hosts) {
      assert.equal(profileProvider('https://' + host.toUpperCase() + '/hi/sam.lee?from=popl.co'), provider)
    }
  }
  for (const value of ['file://linktr.ee/test', 'https://alice:private@poplme.co/sam', 'javascript:bad()', null]) {
    assert.equal(profileProvider(value), 'Website')
  }
})

test('Linktree keeps visible button and social order, titles and headings, excluding service navigation', () => {
  const result = page([
    '<title>@username | Linktree</title>',
    '<meta property="og:description" content="Prints &amp; illustration">',
    '<header><h1>Sam &amp; Jo</h1><a href="https://instagram.com/sam"><svg/></a></header>',
    '<nav><a href="https://linktr.ee/help">Help</a></nav>',
    '<h2>Studio</h2>',
    '<a data-testid="LinkButton" href="https://store.example/items?utm_source=linktree&amp;sig=a%2Bb#photos">',
    '<span>New </span><strong>prints</strong><span hidden>Share link</span></a>',
    '<a href="https://tr.ee/abcd" aria-label="Podcast"><svg></svg></a>',
    '<a href="https://linktr.ee/register">Join Sam on Linktree</a>',
    '<footer><a href="https://linktr.ee/s/privacy">Privacy</a>',
    '<a href="https://www.youtube.com/@sam" title="Video channel"><img alt="Logo"></a></footer>',
  ].join(''), 'https://linktr.ee/sam?tracking=private#section')
  assert.deepEqual(result.source, { provider: 'Linktree', url: 'https://linktr.ee/sam' })
  assert.deepEqual(result.cards, [{ ...emptyCard(), name: 'Sam & Jo', bio: 'Prints & illustration', links: [
    { label: 'Instagram', href: 'https://instagram.com/sam' },
    { label: 'New prints', href: 'https://store.example/items?utm_source=linktree&sig=a%2Bb#photos', heading: 'Studio' },
    { label: 'Podcast', href: 'https://tr.ee/abcd', heading: 'Studio' },
    { label: 'Video channel', href: 'https://www.youtube.com/@sam' },
  ] }])
  assert.deepEqual(result.warnings, [])
  assert.doesNotMatch(exportCards(result.cards, 'json'), /tracking=private|#section/)
})

test('Popl uses its public title pattern, visible contact buttons and social links only', () => {
  const result = page([
    '<title>Sam Lee - Designer - Studio &amp; Co | Popl</title>',
    '<section aria-hidden="true"><h1>Private draft</h1></section>',
    '<form><input value="never"><a href="mailto:visitor@example.org">Visitor</a></form>',
    '<a href="https://poplco.app.link/start">Get a Popl</a>',
    '<div role="dialog"><a href="https://example.org/internal">Share profile</a></div>',
    '<a href="https://x.com/intent/tweet?url=card">Tweet card</a>',
    '<a href="https://facebook.com/sharer/sharer.php?u=card">Share</a>',
    '<a href="https://wa.me/?text=share">Share</a>',
    '<a href="mailto:?subject=share">Share</a>',
    '<a href="mailto:sam@example.org?subject=Hello">Email</a>',
    '<button data-url="https://example.org/portfolio">Portfolio</button>',
    '<div role="link" data-href="https://wa.me/123456"><img alt="Chat"></div>',
    '<a href="https://x.com/sam"><svg aria-label="Follow Sam"></svg></a>',
    '<script id="__NEXT_DATA__" type="application/json">{"email":"secret@example.org"}</script>',
  ].join(''), 'https://team.poplme.co/sam')
  assert.deepEqual(result.cards, [{ ...emptyCard(), name: 'Sam Lee', company: 'Studio & Co', headline: 'Designer',
    email: 'sam@example.org', links: [
      { href: 'https://example.org/portfolio', label: 'Portfolio' },
      { href: 'https://wa.me/123456', label: 'Chat' },
      { href: 'https://x.com/sam', label: 'Follow Sam' },
    ] }])
  assert.deepEqual(result.warnings, [])
})

test('Blinq resolves the profile owner in a public graph and never imports publisher or colleague links', () => {
  const html = [
    '<meta property="og:title" content="Acme">',
    structured({ '@context': 'https://schema.org', '@graph': [
      { '@type': 'Organization', '@id': '#company', name: 'Acme', sameAs: ['https://corp.example/'] },
      { '@type': 'ProfilePage', mainEntity: { '@id': '#owner' } },
      { '@type': 'Person', '@id': '#colleague', name: 'Other person', email: 'other@example.org' },
      { '@type': 'Person', '@id': '#owner', givenName: 'Sam', familyName: 'Lee', worksFor: { '@id': '#company' },
        jobTitle: 'Architect', address: { addressLocality: 'York', addressRegion: 'England' },
        email: 'mailto:sam@example.org', telephone: '+44 12345', description: 'Public bio',
        url: 'https://blinq.me/sam', sameAs: ['https://linkedin.com/in/sam', 'https://github.com/sam'] },
    ] }),
    '<a href="https://linkedin.com/in/sam">My LinkedIn</a>',
    '<a href="https://blinq.me/download">Get Blinq</a>',
  ].join('')
  assert.deepEqual(page(html, 'https://blinq.me/sam'), {
    source: { url: 'https://blinq.me/sam', provider: 'Blinq' }, warnings: [],
    cards: [{ ...emptyCard(), name: 'Sam Lee', headline: 'Architect', company: 'Acme',
      location: 'York, England', email: 'sam@example.org', phone: '+44 12345', bio: 'Public bio',
      links: [{ label: 'My LinkedIn', href: 'https://linkedin.com/in/sam' }, { label: 'GitHub', href: 'https://github.com/sam' }] }],
  })
})

test('HiHello saved HTML recognises the canonical page and scopes microdata to a person', () => {
  const result = parseImport([
    '<link rel="canonical" href="https://www.hihello.com/hi/sam.lee?ref=private#top">',
    '<main itemscope itemtype="https://schema.org/Person">',
    '<span itemprop="name">Sam Lee</span><p itemprop="jobTitle">Writer</p>',
    '<div itemprop="worksFor" itemscope itemtype="https://schema.org/Organization">',
    '<span itemprop="name">Press &amp; Co</span></div>',
    '<a href="https://example.org/articles">Read articles</a>',
    '<a href="tel:+12345678">Call</a><button data-url="/book">Book</button>',
    '<a href="https://example.org/sam.vcf" download>Save contact</a>',
    '<a href="https://hihello.com/">Created with HiHello</a>',
    '<form><a href="mailto:visitor@example.org">Reply</a></form></main>',
  ].join(''))
  assert.deepEqual(result.source, { provider: 'HiHello', url: 'https://www.hihello.com/hi/sam.lee' })
  assert.deepEqual(result.cards, [{ ...emptyCard(), name: 'Sam Lee', company: 'Press & Co', headline: 'Writer',
    phone: '+12345678', links: [{ href: 'https://example.org/articles', label: 'Read articles' }] }])
  assert.match(result.warnings[0], /relative/)
})

test('only an explicit trusted HTTP(S) source resolves relative paths, with destinations intact', () => {
  const html = [
    '<base href="https://wrong.example"><link rel="canonical" href="https://linktr.ee/other?private#top">',
    '<meta property="og:url" content="https://other.example/private">',
    '<main class="h-card"><span class="p-name">Ava</span><span class="p-org">Studio</span>',
    '<a href="portfolio">Projects</a><a href="../booking">Book</a>',
    '<a href="//photos.example/ava">Photos</a><a href="?product=1&amp;sig=a%2Bb#cart">Cart</a>',
    '<a href="https://example.org/team/ava">This page</a>',
    '<a href="https://example.org/team/ava?read=2#post">Blog</a></main>',
  ].join('')
  assert.deepEqual(page(html, 'https://example.org/team/ava?ref=private#intro'), {
    source: { provider: 'Website', url: 'https://example.org/team/ava' },
    cards: [{ ...emptyCard(), name: 'Ava', company: 'Studio', links: [
      { label: 'Projects', href: 'https://example.org/team/portfolio' },
      { label: 'Book', href: 'https://example.org/booking' },
      { label: 'Photos', href: 'https://photos.example/ava' },
      { label: 'Cart', href: 'https://example.org/team/ava?product=1&sig=a%2Bb#cart' },
      { label: 'Blog', href: 'https://example.org/team/ava?read=2#post' },
    ] }], warnings: [],
  })
  for (const value of [undefined, 'file:///tmp/page.html', 'https://user:secret@example.com/page', '//example.com']) {
    const result = page(html, value)
    assert.deepEqual(result.source, { provider: 'Linktree', url: 'https://linktr.ee/other' })
    assert.equal(result.cards[0].links.length, 2)
    assert.match(result.warnings[0], /4 times/)
  }
})

test('plain text, JSON and native HTML never adopt provider metadata or lose links', () => {
  const card = { ...emptyCard(), name: 'Sam', links: [
    { label: 'Visit', href: 'https://linktr.ee/signup?a=b#section' },
    { label: 'Public site', href: 'https://linktr.ee/' },
  ] }
  for (const format of ['html', 'json', 'csv', 'vcf']) {
    const output = exportCards([card], format)
    assert.deepEqual(page(output, 'https://linktr.ee/my-card?foo#bar'), { cards: [card], warnings: [] })
  }
  const paste = page('https://poplme.co/sam', 'https://poplme.co/sam')
  assert.equal(paste.source, undefined)
  assert.equal(paste.cards[0].links[0].href, 'https://poplme.co/sam')
})

test('metadata and schema fallbacks exclude icon images, unrelated business links and other authors', () => {
  const html = [
    '<title>Generic title</title><meta name="description" content="Generic description">',
    '<meta property="og:url" content="https://example.org/profile?id=secret#page">',
    '<meta property="og:site_name" content="Publisher"><meta property="og:image" content="https://example.org/logo">',
    '<meta property="og:title" content="Sam &amp; Jo"><meta property="og:description" content="Public profile">',
    '<link rel="icon" href="https://example.org/favicon.ico">',
    structured({ '@context': 'https://schema.org', '@type': 'Organization', name: 'Publisher',
      sameAs: ['https://bad.example/'], founder: { '@type': 'Person', name: 'Not the owner' } }),
    structured([{ '@type': 'Person', name: 'Colleague A' }, { '@type': 'Person', name: 'Colleague B' }]),
    '<a href="https://example.net/" aria-label="Work"><img alt="Decorative"></a>',
  ].join('')
  assert.deepEqual(parseImport(html), {
    source: { provider: 'Website', url: 'https://example.org/profile' },
    cards: [{ ...emptyCard(), name: 'Sam & Jo', bio: 'Public profile',
      links: [{ label: 'Work', href: 'https://example.net/' }] }], warnings: [],
  })
})

test('one explicit Person takes precedence over a generic company title and branding', () => {
  const result = page([
    '<title>Big Company</title><h1>Welcome</h1>',
    structured({ '@type': 'ProfilePage', mainEntity: {
      '@type': ['Thing', 'https://schema.org/Person'], name: 'Dee', jobTitle: 'Director',
      worksFor: { name: 'Example' }, sameAs: ['https://instagram.com/dee', 'https://instagram.com/dee'],
    } }),
    '<a href="https://example.org/book">Bookings</a>',
  ].join(''), 'https://hihello.me/hi/dee')
  assert.deepEqual(result.cards, [{ ...emptyCard(), name: 'Dee', headline: 'Director', company: 'Example',
    links: [{ label: 'Bookings', href: 'https://example.org/book' }, { label: 'Instagram', href: 'https://instagram.com/dee' }] }])
  assert.deepEqual(result.warnings, [])
})

test('hidden content, app hydration and executable markup never become profile data', () => {
  const bad = '<a href="https://bad.example">Do not import</a>'
  const html = [
    '<h1>Sam</h1><script>throw new Error("never")</script>',
    '<script type="application/json">{"@type":"Person","name":"private"}</script>',
    '<script type="application/ld+json" src="https://bad.example">{"@type":"Person","name":"private"}</script>',
    '<iframe src="https://bad.example">' + bad + '</iframe>',
    '<object>' + bad + '</object><noscript>' + bad + '</noscript>',
    '<template><template>' + bad + '</template>' + bad + '</template>',
    '<div hidden>' + bad + '</div><div inert>' + bad + '</div>',
    '<div style="color:red; display: none !important">' + bad + '</div>',
    '<div style="visibility: hidden;">' + bad + '</div>',
    '<button onclick="location=bad()">No destination</button>',
    '<a href="javascript&#58;alert(1)">Bad</a><a href="data:text/html,hi">Bad</a>',
    '<a href="//alice:secret@example.org/">Bad</a><a href="///bad.example">Bad</a>',
    '<a href="https://safe.example">Safe</a>',
  ].join('')
  const result = page(html, 'https://linktr.ee/sam')
  assert.deepEqual(result.cards, [{ ...emptyCard(), name: 'Sam', links: [{ label: 'Safe', href: 'https://safe.example/' }] }])
  assert.match(result.warnings[0], /4 times/)
})

test('a malformed JSON-LD block or pathological depth cannot suppress previously read details', () => {
  const html = '<h1>Sam</h1><script type="application/ld+json">{broken}</script>' + '<div>'.repeat(300)
  const result = page(html, 'https://example.org')
  assert.deepEqual(result.cards, [{ ...emptyCard(), name: 'Sam' }])
  assert.match(result.warnings.join(' '), /structured/)
  assert.match(result.warnings.join(' '), /nested/)
})

test('recognised hosts support labelled buttons and public badge titles without relying on click scripts', () => {
  const html = [
    '<meta property="og:title" content="Sam’s Digital Business Card | HiHello">',
    '<div role="button" data-link-url="/visit" onclick="untrusted()">Book a visit</div>',
    '<div data-url="https://bad.example/hidden">Not a button</div>',
    '<a href="https://example.org/community"><svg><title>Community</title></svg></a>',
    '<a class="hidden" href="https://bad.example">Private</a>',
    '<footer><a href="https://instagram.com/hihello">HiHello</a></footer>',
  ].join('')
  const { cards } = page(html, 'https://hihello.com/hi/sam')
  assert.deepEqual(cards, [{ ...emptyCard(), name: 'Sam', links: [
    { label: 'Book a visit', href: 'https://hihello.com/visit' },
    { label: 'Community', href: 'https://example.org/community' },
  ] }])
  assert.equal(page(html, 'https://example.org/profile').cards[0].links.some(link => link.label === 'Book a visit'), false)
})

test('profile limits apply after filtering chrome and merging repeated URLs', () => {
  const html = '<nav><a href="/help">Help</a></nav>' +
    '<a href="/work">First</a>'.repeat(2) +
    Array.from({ length: 201 }, (_, i) => '<a href="/work/' + i + '">' + i + '</a>').join('') +
    '<a href="mailto:sam@example.org">Email</a>'
  const { cards, warnings } = page(html, 'https://poplme.co/sam')
  assert.equal(cards[0].links.length, 200)
  assert.equal(cards[0].links[0].label, 'First')
  assert.equal(cards[0].links.at(-1).label, '198')
  assert.equal(cards[0].email, 'sam@example.org')
  assert.match(warnings.join(' '), /duplicate/)
  assert.match(warnings.join(' '), /200 valid links/)
})
