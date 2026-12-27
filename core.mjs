// Local, dependency-free converters shared by the browser and CLI. All parsers
// produce records, then pass through the same validation as edited exports.
export const LIMITS = Object.freeze({
  bytes: 2 * 1024 * 1024,
  cards: 500,
  links: 200,
  href: 2048,
  text: 256,
  bio: 4000,
})

const FIELDS = ['name', 'headline', 'bio', 'location', 'email', 'phone', 'company']
const encoder = new TextEncoder()
const forbidden = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u
const plain = value => typeof value === 'string' ? value.trim() : ''
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const hasContent = card => card.links.length || FIELDS.some(key => card[key])

export function emptyCard() {
  return { name: '', headline: '', bio: '', location: '', email: '', phone: '', company: '', links: [] }
}

export function normalizeUrl(value) {
  const raw = plain(value)
  if (!raw || raw.length > LIMITS.href || forbidden.test(raw) || /[\s\\<>"\uFFFD]/u.test(raw)) return ''
  // Never resolve a relative reference against this page or a saved <base>.
  const absolute = /^https?:\/\/[^/]/i.test(raw)
  if (!absolute && !/^[^:/?#@]+\.[^:/?#@.]+(?::\d+)?(?:[/?#]|$)/u.test(raw)) return ''
  try {
    const url = new URL(absolute ? raw : 'https://' + raw)
    if (!['https:', 'http:'].includes(url.protocol) || !url.hostname || url.username || url.password) return ''
    if (!url.hostname.startsWith('[') && !/^[a-z\d.-]+$/i.test(url.hostname)) return ''
    return url.href.length <= LIMITS.href ? url.href : ''
  } catch {
    return ''
  }
}

export function normalizeEmail(value) {
  const raw = plain(value).replace(/^mailto:/i, '')
  if (raw.length > LIMITS.text || forbidden.test(raw) || /[<>"(),:;\\/?#]/u.test(raw)) return ''
  return /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/u.test(raw) ? raw : ''
}

export function normalizePhone(value) {
  const raw = plain(value).replace(/^tel:/i, '').replace(/;ext=(\d+)$/i, ' ext. $1')
  if (raw.length > LIMITS.text || forbidden.test(raw)) return ''
  if (!/^\+?[\d(). -]+(?:\s*(?:x|ext\.?|#)\s*\d+)?$/i.test(raw)) return ''
  return raw.replace(/\D/g, '').length >= 3 ? raw : ''
}

function clean(value, warn, key) {
  const limit = key === 'bio' ? LIMITS.bio : LIMITS.text
  const text = plain(value)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/gu, '')
    .replace(key === 'bio' ? /\t/g : /[\t\n]+/g, ' ')
    .trim()
  if (text.length <= limit) return text
  warn('Shortened ' + key + ' to ' + limit + ' characters.')
  return text.slice(0, limit).replace(/[\ud800-\udbff]$/, '')
}

function normalizeCard(raw, warn) {
  const card = emptyCard()
  for (const key of FIELDS) {
    if (raw[key] == null || raw[key] === '') continue
    if (key === 'email' || key === 'phone') {
      card[key] = (key === 'email' ? normalizeEmail : normalizePhone)(raw[key])
      if (!card[key]) warn('Skipped an invalid ' + key + '.')
    } else if (typeof raw[key] === 'string') {
      card[key] = clean(raw[key], warn, key)
    } else {
      warn('Skipped a non-text ' + key + ' field.')
    }
  }

  const seen = new Set()
  if (raw.links != null && !Array.isArray(raw.links)) warn('Expected an array of links.')
  for (const link of Array.isArray(raw.links) ? raw.links : []) {
    if (card.links.length >= LIMITS.links) {
      warn('Kept the first ' + LIMITS.links + ' valid links on this card.')
      break
    }
    const href = normalizeUrl(typeof link === 'string' ? link : link?.href ?? link?.url)
    if (!href) {
      warn('Skipped an invalid link. Use an HTTP or HTTPS address.')
      continue
    }
    if (seen.has(href)) {
      warn('Skipped a duplicate link on this card.')
      continue
    }
    seen.add(href)
    const label = clean(link?.label ?? link?.title, warn, 'label') || new URL(href).hostname
    const heading = clean(link?.heading, warn, 'heading')
    card.links.push(heading ? { label, href, heading } : { label, href })
  }
  return card
}

function detectFormat(text) {
  const start = text.trimStart()
  if (/^BEGIN:VCARD\b/i.test(start)) return 'vcf'
  if (/^(?:\{|\[\s*(?:[\]"{]|$))/.test(start)) return 'json'
  if (/^(?:<!doctype\s+html|<!--|<[a-z][^>]*>)/i.test(start)) return 'html'
  if (/^sep=[,;\t]\n/i.test(start)) return 'csv'
  const first = start.split('\n', 1)[0]
  if (normalizeUrl(first)) return 'text'
  if (/^(?:url|href|email|phone)$/i.test(first) && start.includes('\n')) return 'csv'
  const delimiter = csvDelimiter(first)
  if (delimiter) {
    const cells = first.split(delimiter).map(cell => cell.replace(/^"|"$/g, '').trim())
    if (cells.some(cell => column(cell)) || cells.some(cell => normalizeUrl(cell))) return 'csv'
  }
  return 'text'
}

const readers = { text: readText, csv: readCsv, vcf: readVcards, json: readJson, html: readHtml }

export function parseImport(input, format = 'auto', options = {}) {
  const page = { sourceUrl: options?.sourceUrl, extraLinks: options?.extraLinks }
  const issues = new Map()
  const cards = []
  function warn(message) {
    issues.set(message, (issues.get(message) || 0) + 1)
  }
  if (typeof input !== 'string' || !input.trim()) {
    warn('Choose a non-empty file or paste your details.')
  } else if (input.length > LIMITS.bytes || encoder.encode(input).length > LIMITS.bytes) {
    warn('File too large. Split the input into files of 2 MiB or less.')
  } else {
    const text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
    const type = format === 'auto' ? detectFormat(text) : format
    if (!Object.hasOwn(readers, type)) {
      warn('Unsupported input format.')
    } else {
      for (const raw of readers[type](text, warn, page)) {
        if (cards.length >= LIMITS.cards) {
          warn('Kept the first ' + LIMITS.cards + ' cards. Split the file to import more.')
          break
        }
        if (!object(raw)) {
          warn('Skipped a malformed contact.')
          continue
        }
        const card = normalizeCard(raw, warn)
        if (hasContent(card)) cards.push(card)
        else warn('Skipped a record without contact details or links.')
      }
      if (!cards.length && !issues.size) warn('No contact details or links were found.')
    }
  }
  const warnings = Array.from(issues, ([message, count]) => count > 1 ? message + ' (' + count + ' times)' : message)
  return page.source && cards.length ? { cards, warnings, source: page.source } : { cards, warnings }
}

export function exportCards(cards, format) {
  if (!Array.isArray(cards)) throw new TypeError('Expected an array of cards.')
  if (cards.length > LIMITS.cards) throw new RangeError('Export up to 500 cards at a time.')
  const valid = cards.filter(object).map(card => normalizeCard(card, () => {})).filter(hasContent)
  switch (format) {
    case 'json': return JSON.stringify({ format: 'cardport', version: 1, cards: valid }, null, 2) + '\n'
    case 'csv': return writeContacts(valid)
    case 'vcf': return valid.map(writeVcard).join('')
    case 'html': return writeHtml(valid)
    default: throw new TypeError('Unsupported export format.')
  }
}

export function exportLinks(card) {
  const { links } = normalizeCard(card, () => {})
  return csvLine(['order', 'heading', 'label', 'url']) +
    links.map(({ label, href, heading }, index) => csvLine([String(index + 1), heading, label, href])).join('')
}

function readJson(text, warn) {
  let value
  try {
    value = JSON.parse(text)
  } catch {
    warn('Invalid JSON. Check the file and try again.')
    return []
  }
  if (value?.format === 'cardport' && value.version !== 1) {
    warn('Unsupported CardPort JSON version.')
    return []
  }
  if (Array.isArray(value?.cards)) return value.cards
  if (Array.isArray(value?.contacts)) return value.contacts
  if (Array.isArray(value)) {
    const linksOnly = value.every(entry => typeof entry === 'string' ||
      (object(entry) && (entry.href || entry.url) && !FIELDS.some(key => key in entry)))
    return linksOnly && value.length ? [{ links: value }] : value
  }
  return [value]
}

// Plain text accepts a label next to a URL, a Markdown link, or a label on
// the line before its URL. Only explicit contact fields become profile text.
function* readText(text, warn) {
  let card = emptyCard()
  let heading = ''
  let pending = ''
  const dropPending = () => {
    if (pending) warn('Skipped a line without a usable link or contact field.')
    pending = ''
  }
  for (let line of text.split('\n')) {
    line = line.trim().replace(/^[-*•]\s+/, '')
    if (!line) continue
    const header = /^#{1,6}\s+(.+)$/.exec(line)
    if (header || (line.endsWith(':') && !line.includes('://'))) {
      dropPending()
      heading = header?.[1] || line.slice(0, -1).trim()
      continue
    }
    const field = /^([a-z ._-]{1,40}):\s*(.+)$/i.exec(line)
    const key = field ? column(field[1]) : ''
    if (FIELDS.includes(key) || normalizeEmail(line) || normalizePhone(line)) {
      dropPending()
      const name = FIELDS.includes(key) ? key : normalizeEmail(line) ? 'email' : 'phone'
      if (card[name] && (name === 'name' || name === 'email')) {
        yield card
        card = emptyCard()
        heading = ''
      }
      card[name] = field && key ? field[2] : line
      continue
    }

    if (/^https?:\/\/\S+\s+https?:\/\//i.test(line)) {
      const urls = line.split(/\s+/)
      if (urls.every(normalizeUrl)) {
        for (const href of urls) {
          card.links.push({ label: pending, href, heading })
          pending = ''
        }
        continue
      }
    }
    let label = ''
    let href = ''
    const markdown = /^\[([^\]]*)\]\((.+)\)$/.exec(line)
    if (markdown) {
      label = markdown[1]
      href = markdown[2]
    } else {
      const address = /(?:^|[\s|,;=])((?:https?:\/\/|www\.)\S+)/i.exec(line)
      if (address) {
        const index = address.index + address[0].length - address[1].length
        href = address[1]
        label = line.slice(0, index).trim().replace(/[|,:;=–—-]$/, '').trim() ||
          line.slice(index + href.length).trim().replace(/^[|,:;=–—-]/, '').trim()
      } else {
        const last = line.slice(Math.max(line.lastIndexOf(' '), line.lastIndexOf('\t'), line.lastIndexOf('|')) + 1)
        if (normalizeUrl(last)) {
          href = last
          label = line.slice(0, -last.length).trim().replace(/[|,:;=–—-]$/, '').trim()
        }
      }
    }
    if (href) {
      if (label) dropPending()
      card.links.push({ label: label || pending, href, heading })
      pending = ''
    } else {
      dropPending()
      if (/^[a-z][\w+.-]*:/i.test(line) || line.includes('://')) warn('Skipped an invalid link.')
      else pending = line
    }
  }
  dropPending()
  if (hasContent(card)) yield card
}

// Navigation order lives in the link list. A contact CSV has one row per
// person, with repeated link columns so a link can never become a new person.
const columns = new Map()
for (const [field, aliases] of Object.entries({
  name: ['fullname', 'displayname', 'contactname'],
  first: ['firstname', 'givenname'],
  last: ['lastname', 'familyname', 'surname'],
  headline: ['title', 'jobtitle', 'role', 'position', 'organization1title'],
  company: ['business', 'organisation', 'organization', 'organization1name', 'org', 'companyname'],
  bio: ['about', 'description', 'note', 'notes'],
  location: ['address', 'city', 'address1city', 'locality'],
  email: ['emailaddress', 'email1value', 'email1', 'primaryemail', 'workemail'],
  phone: ['mobile', 'telephone', 'tel', 'cell', 'phonenumber', 'phone1value', 'mobilephone', 'workphone', 'businessphone'],
  url: ['href', 'link', 'website', 'websiteurl', 'linkurl', 'addressurl'],
  label: ['text', 'linktext', 'linktitle', 'linklabel', 'linkname', 'buttontext'],
  order: ['sortorder', 'index', 'rank', 'sort', 'linkorder', 'displayorder'],
  heading: ['section', 'sectiontitle', 'group', 'category', 'header'],
})) {
  for (const alias of [field, ...aliases]) columns.set(alias, field)
}

function column(header) {
  const key = header.toLowerCase().replace(/[^a-z0-9]/g, '')
  if (columns.has(key)) return columns.get(key)
  const link = /^(?:link|website)(\d{1,3})(url|href|label|heading|value|type|title)?$/.exec(key)
  if (link) {
    const field = link[2] === 'heading' ? 'heading' : ['label', 'type', 'title'].includes(link[2]) ? 'label' : 'url'
    return field + link[1]
  }
  if (/^(linkedin|twitter|facebook|instagram|youtube|tiktok|github|bluesky|mastodon|threads)(url)?$/.test(key)) {
    return 'social'
  }
  return ''
}

function csvDelimiter(line) {
  let quoted = false
  for (const char of line) {
    if (char === '"') quoted = !quoted
    else if (!quoted && [',', ';', '\t'].includes(char)) return char
  }
  return ''
}

// Escape spreadsheet formula prefixes, including their fullwidth forms.
// An extra apostrophe also preserves a literal leading one on re-import.
const formula = /^[=+\-@\t\r\n＝＋－＠']/
function csvLine(cells) {
  return cells.map(cell => {
    let value = cell ?? ''
    if (formula.test(value)) value = "'" + value
    return /[",\r\n]/.test(value) ? '"' + value.replace(/"/g, '""') + '"' : value
  }).join(',') + '\r\n'
}

function writeContacts(cards) {
  const width = Math.max(1, ...cards.map(card => card.links.length))
  const header = [...FIELDS]
  for (let i = 1; i <= width; i++) {
    header.push('link_' + i + '_label', 'link_' + i + '_url', 'link_' + i + '_heading')
  }
  return csvLine(header) + cards.map(card => {
    const row = FIELDS.map(key => card[key])
    for (let i = 0; i < width; i++) {
      const link = card.links[i]
      row.push(link?.label, link?.href, link?.heading)
    }
    return csvLine(row)
  }).join('')
}

function* csvRows(text, delimiter, warn) {
  let quoted = false
  let closed = false
  let row = []
  let cell = ''
  // The sentinel line break flushes files with no trailing newline.
  for (let i = 0; i <= text.length; i++) {
    const char = text[i] ?? '\n'
    if (quoted) {
      if (char !== '"') cell += char
      else if (text[i + 1] === '"') {
        cell += '"'
        i++
      } else {
        quoted = false
        closed = true
      }
    } else if (char === delimiter || char === '\n') {
      if (row.length >= 1024) {
        warn('Stopped at a CSV row with more than 1,024 columns.')
        return
      }
      cell = cell.trim()
      row.push(cell.startsWith("'") && formula.test(cell.slice(1)) ? cell.slice(1) : cell)
      cell = ''
      closed = false
      if (char === '\n') {
        if (row.some(Boolean)) yield row
        row = []
      }
    } else if (closed) {
      if (char !== ' ' && char !== '\t') {
        warn('Unexpected text after a quoted CSV field. Check the delimiter and quotes.')
        return
      }
    } else if (char === '"' && !cell) {
      quoted = true
    } else {
      cell += char
    }
  }
  if (quoted) warn('Stopped at an unclosed CSV quote.')
}

function inferColumns(row) {
  const keys = row.map(cell => normalizeUrl(cell) ? 'url' : normalizeEmail(cell) ? 'email' : normalizePhone(cell) ? 'phone' : '')
  const contact = keys.includes('email') || keys.includes('phone')
  if (!contact && !keys.includes('url')) return []
  const i = keys.indexOf('')
  if (i >= 0) keys[i] = contact ? 'name' : 'label'
  return keys
}

function* readCsv(text, warn) {
  const sep = /^sep=([,;\t])\n/i.exec(text)
  if (sep) text = text.slice(sep[0].length)
  const delimiter = sep?.[1] || csvDelimiter(text.trimStart().split('\n', 1)[0]) || ','
  const rows = csvRows(text, delimiter, warn)
  const first = rows.next().value
  if (!first) return
  const inferred = inferColumns(first)
  const keys = inferred.length ? inferred : first.map(column)
  if (!keys.some(Boolean)) {
    warn('CSV needs a contact header, or label and URL columns.')
    return
  }
  // Title and position are also common link-list headers. Identity columns
  // always win, so a contact list can never turn into one public profile.
  const identity = keys.some(key => ['first', 'last', 'name', 'email', 'phone', 'company', 'social'].includes(key) || /^url\d+$/.test(key))
  if (!identity && !inferred.length && keys.includes('url')) {
    first.forEach((field, index) => {
      if (/^title$/i.test(field)) keys[index] = 'label'
      if (/^position$/i.test(field)) keys[index] = 'order'
    })
  }
  const contact = identity || keys.some(key => FIELDS.includes(key))
  if (!contact && !keys.includes('url')) {
    warn('No URL column was found in the links CSV.')
    return
  }
  const links = new Map()
  let row = inferred.length ? first : rows.next().value
  while (row) {
    if (row.length !== keys.length) warn('CSV row width differs from the header. Check the imported fields.')
    const values = new Map()
    const card = contact ? emptyCard() : null
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]
      if (!key || !row[i]) continue
      if (key === 'social') {
        card.links.push({ label: first[i].replace(/\s*url$/i, ''), href: row[i] })
      } else if (!values.has(key)) {
        values.set(key, row[i])
      }
    }
    if (contact) {
      for (const key of FIELDS) card[key] = values.get(key) || ''
      if (!card.name) card.name = [values.get('first'), values.get('last')].filter(Boolean).join(' ')
      for (const [key, href] of values) {
        if (!/^url\d*$/.test(key)) continue
        const id = key.slice(3)
        card.links.push({ href, label: values.get('label' + id), heading: values.get('heading' + id) })
      }
      yield card
    } else {
      const href = normalizeUrl(values.get('url'))
      const numeric = Number(values.get('order'))
      const order = Number.isFinite(numeric) ? numeric : Infinity
      if (!href) warn('Skipped a CSV row without a valid URL.')
      else {
        const existing = links.get(href)
        if (existing) warn('Skipped a duplicate link on this card.')
        if (!existing || existing.order > order) {
          if (existing) links.delete(href)
          links.set(href, { label: values.get('label'), href, heading: values.get('heading'), order })
        }
        if (links.size > LIMITS.links && !keys.includes('order')) break
      }
    }
    row = rows.next().value
  }
  if (links.size) yield { links: [...links.values()].sort((a, b) => a.order - b.order) }
}

// vCard text values use backslash escapes. Split structured properties before
// unescaping, so a literal semicolon in an address or organization survives.
function vEscape(value) {
  return value.replace(/[\\,;]/g, '\\$&').replace(/\n/g, '\\n')
}

function vText(value) {
  return value.replace(/\\([\\,;nN])/g, (_, token) => /[nN]/.test(token) ? '\n' : token).trim()
}

function components(value) {
  const parts = []
  let from = 0
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '\\') i++
    else if (value[i] === ';') {
      parts.push(vText(value.slice(from, i)))
      from = i + 1
    }
  }
  parts.push(vText(value.slice(from)))
  return parts
}

function vProperty(line) {
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted
    else if (line[i] === ':' && !quoted) {
      const params = line.slice(0, i).toUpperCase()
      const name = params.split(';', 1)[0]
      const dot = name.lastIndexOf('.')
      const preference = /;PREF=(\d+)/.exec(params)
      return {
        group: dot === -1 ? '' : name.slice(0, dot),
        key: name.slice(dot + 1),
        value: line.slice(i + 1).trim(),
        rank: preference ? Number(preference[1]) : /\bPREF\b/.test(params) ? 1 : Infinity,
      }
    }
  }
}

function* readVcards(text, warn) {
  let card
  let structuredName
  let groups
  let ranks
  for (const line of text.replace(/\n[ \t]/g, '').split('\n')) {
    if (/^BEGIN:VCARD\s*$/i.test(line)) {
      if (card) warn('Skipped an unfinished vCard.')
      card = emptyCard()
      structuredName = ''
      groups = new Map()
      ranks = {}
      continue
    }
    if (!card) continue
    if (/^END:VCARD\s*$/i.test(line)) {
      if (!card.name) card.name = structuredName
      for (const link of card.links) Object.assign(link, groups.get(link.group))
      yield card
      card = undefined
      continue
    }
    const prop = vProperty(line)
    if (!prop?.value) continue
    const { key, group, value, rank } = prop
    switch (key) {
      case 'VERSION':
        if (!['3.0', '4.0'].includes(value)) warn('This vCard version may have unsupported fields.')
        break
      case 'N': {
        const [family, given, middle, prefix, suffix] = components(value)
        structuredName = [prefix, given, middle, family, suffix].filter(Boolean).join(' ')
        break
      }
      case 'FN': card.name ||= vText(value); break
      case 'ORG': card.company ||= components(value)[0]; break
      case 'TITLE': card.headline = vText(value); break
      case 'ROLE': card.headline ||= vText(value); break
      case 'NOTE': card.bio ||= vText(value); break
      case 'ADR': {
        // The public location is city/region/country, never the street address.
        const [, , , city, region, , country] = components(value)
        card.location ||= [city, region, country].filter(Boolean).join(', ')
        break
      }
      case 'EMAIL':
      case 'TEL': {
        const field = key === 'EMAIL' ? 'email' : 'phone'
        const normalizer = key === 'EMAIL' ? normalizeEmail : normalizePhone
        const contact = normalizer(vText(value))
        if (!contact) warn('Skipped an invalid ' + field + '.')
        else {
          if (card[field]) warn('Kept only the preferred or first ' + field + ' for this card.')
          if (!card[field] || rank < ranks[field]) {
            card[field] = contact
            ranks[field] = rank
          }
        }
        break
      }
      case 'URL':
      case 'X-SOCIALPROFILE': card.links.push({ href: vText(value), group }); break
      case 'X-ABLABEL':
      case 'X-CARDPORT-HEADING': {
        if (!group) break
        const details = groups.get(group) || {}
        if (key === 'X-ABLABEL') details.label = vText(value).replace(/^_\$!<(.+)>!\$_$/, '$1')
        else details.heading = vText(value)
        groups.set(group, details)
        break
      }
    }
  }
  if (card) warn('Skipped an unfinished vCard. Check for END:VCARD.')
}

// Fold at 75 UTF-8 octets, counting the continuation space. Iterating by
// Unicode scalar value keeps a multi-byte character on one physical line.
function fold(line) {
  let bytes = 0
  let result = ''
  for (const char of line) {
    const code = char.codePointAt(0)
    const size = code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4
    if (bytes + size > 75) {
      result += '\r\n '
      bytes = 1
    }
    result += char
    bytes += size
  }
  return result + '\r\n'
}

function writeVcard(card) {
  const name = vEscape(card.name || card.company || card.email || card.phone || 'Contact')
  const lines = ['BEGIN:VCARD', 'VERSION:3.0', 'FN:' + name, 'N:;' + name + ';;;']
  if (card.headline) lines.push('TITLE:' + vEscape(card.headline))
  if (card.company) lines.push('ORG:' + vEscape(card.company))
  if (card.location) lines.push('ADR:;;;' + vEscape(card.location) + ';;;')
  if (card.email) lines.push('EMAIL;TYPE=INTERNET:' + vEscape(card.email))
  if (card.phone) lines.push('TEL:' + vEscape(card.phone))
  if (card.bio) lines.push('NOTE:' + vEscape(card.bio))
  card.links.forEach(({ label, href, heading }, index) => {
    const group = 'item' + (index + 1) + '.'
    lines.push(group + 'URL:' + href, group + 'X-ABLabel:' + vEscape(label))
    if (heading) lines.push(group + 'X-CARDPORT-HEADING:' + vEscape(heading))
  })
  lines.push('END:VCARD')
  return lines.map(fold).join('')
}

// Treat saved pages as data. In particular, even a detached browser document
// can load remote resources. This tokenizer never constructs a DOM, evaluates
// script, follows links, or reuses imported markup in an export.
const entities = new Map(Object.entries({
  amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', ndash: '–', mdash: '—',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…', middot: '·', bull: '•',
  copy: '©', reg: '®', trade: '™', colon: ':', sol: '/', tab: '\t', newline: '\n',
}))
function decodeHtml(text) {
  return text.replace(/&(#x[\da-f]{1,8}|#\d{1,8}|[a-z]+);/gi, (match, entity) => {
    if (entity[0] !== '#') return entities.get(entity.toLowerCase()) ?? match
    const number = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1))
    if (!number || number > 0x10ffff || (number >= 0xd800 && number <= 0xdfff)) return '\uFFFD'
    return String.fromCodePoint(number)
  })
}

function* htmlTokens(html) {
  const attr = /\s*([^\s"'<>=/]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s<>]+)))?/y
  let offset = 0
  while (offset < html.length) {
    const from = html.indexOf('<', offset)
    if (from !== offset) yield { text: decodeHtml(html.slice(offset, from === -1 ? html.length : from)) }
    if (from === -1) break
    if (html.startsWith('<!--', from)) {
      const end = html.indexOf('-->', from + 4)
      if (end < 0) break
      offset = end + 3
      continue
    }
    let quote = ''
    let end = from + 1
    for (; end < html.length; end++) {
      const char = html[end]
      if (quote) {
        if (char === quote) quote = ''
      } else if (char === '"' || char === "'") quote = char
      else if (char === '>') break
    }
    if (end === html.length) break
    const token = html.slice(from + 1, end)
    offset = end + 1
    const tag = /^(\/?)([a-z][\w:-]*)/i.exec(token)
    if (!tag) continue
    const closing = Boolean(tag[1])
    const name = tag[2].toLowerCase()
    const attrs = Object.create(null)
    attr.lastIndex = tag[0].length
    let item
    while ((item = attr.exec(token))) {
      attrs[item[1].toLowerCase()] ??= decodeHtml(item[2] ?? item[3] ?? item[4] ?? '')
    }
    if (!closing && /^(?:script|style|noscript|iframe|textarea|svg|xmp)$/.test(name)) {
      let raw = ''
      if (!(name === 'svg' && token.endsWith('/'))) {
        const close = new RegExp('</' + name + '\\s*>', 'ig')
        close.lastIndex = offset
        const match = close.exec(html)
        if (!match) break
        raw = html.slice(offset, match.index)
        offset = close.lastIndex
      }
      if (name === 'script' || name === 'svg') yield { name, attrs, raw }
    } else yield { name, attrs, closing }
  }
}

// Match host boundaries, never a path, query or string that merely contains
// a platform's name. A tr.ee short link is a destination, not a Linktree page.
const providerHosts = {
  Linktree: ['linktr.ee', 'linktree.com'],
  Popl: ['poplme.co', 'popl.co'],
  Blinq: ['blinq.me'],
  HiHello: ['hihello.me', 'hihello.com'],
}
const hostMatches = (host, root) => host === root || host.endsWith('.' + root)

export function profileProvider(value) {
  const href = normalizeUrl(value)
  if (!href) return 'Website'
  const host = new URL(href).hostname.replace(/\.$/, '')
  for (const [provider, roots] of Object.entries(providerHosts)) {
    if (roots.some(root => hostMatches(host, root))) return provider
  }
  return 'Website'
}

function pageAddress(value) {
  return /^https?:\/\//i.test(plain(value)) ? normalizeUrl(value) : ''
}

// Only the caller's explicit source can supply a base. A saved page's
// canonical URL and Open Graph properties are hints, never resolution rules.
function destination(raw, base) {
  if (/^https?:\/\//i.test(raw)) return normalizeUrl(raw)
  if (!base || !raw || raw.startsWith('#') || raw.startsWith('///') ||
      /^[a-z][\w+.-]*:/i.test(raw) || forbidden.test(raw) || /[\s\\<>"\uFFFD]/u.test(raw)) return ''
  try {
    return normalizeUrl(new URL(raw, base).href)
  } catch {
    return ''
  }
}

const socialHosts = {
  'instagram.com': 'Instagram', 'facebook.com': 'Facebook', 'linkedin.com': 'LinkedIn',
  'x.com': 'X', 'twitter.com': 'Twitter', 'youtube.com': 'YouTube', 'youtu.be': 'YouTube',
  'tiktok.com': 'TikTok', 'threads.net': 'Threads', 'threads.com': 'Threads',
  'wa.me': 'WhatsApp', 'whatsapp.com': 'WhatsApp', 't.me': 'Telegram',
  'github.com': 'GitHub', 'pinterest.com': 'Pinterest', 'twitch.tv': 'Twitch',
  'spotify.com': 'Spotify', 'soundcloud.com': 'SoundCloud', 'bsky.app': 'Bluesky',
}
function socialLabel(host) {
  for (const root of Object.keys(socialHosts)) if (hostMatches(host, root)) return socialHosts[root]
  return ''
}

function profileControl(url, label, provider, social) {
  const { href, hostname: host, pathname: path } = url
  if (social && /^\/(?:intent|share|sharing|sharer(?:\.php)?|shareArticle)(?:\/|$)/i.test(path)) return true
  if (social === 'WhatsApp' && /^\/(?:send\/?)?$/.test(path) && url.searchParams.has('text') && !url.searchParams.has('phone')) return true
  if (host === 'poplco.app.link' || /\.(?:vcf|vcard)$/i.test(path)) return true
  if (social && /^\/(?:linktree|linktr\.ee|poplco|blinq|hihello)\/?$/i.test(path)) return true
  if (/^(?:save|download|add|exchange|share) (?:my |this |your )?(?:contact|card|vcard|details)(?: info)?$/i.test(label)) return true
  if (/^(?:get|join|create|make|powered by|created with|download)\b.*\b(?:linktree|popl|blinq|hihello)\b/i.test(label)) return true
  if (profileProvider(href) !== provider) return false
  return /^\/(?:$|(?:s|help|support|register|signup|sign-up|login|signin|privacy|terms|report|download|app|pages|pricing|create)(?:[\/-]|$))/i.test(path) ||
    /^(?:support|help|app|admin|dashboard)\./i.test(host) ||
    /^(?:privacy|terms|cookies?|report|sign up|log in|create (?:a|your) card)\b/i.test(label)
}

const asList = value => value == null ? [] : Array.isArray(value) ? value : [value]
const schemaType = (node, type) => asList(node?.['@type']).some(value =>
  typeof value === 'string' && value.replace(/^https?:\/\/schema\.org\//i, '') === type)

// Read public JSON-LD only, never hydration state. Follow @id references
// inside this document one hop. Do not walk publishers, authors or employees.
function profilePerson(nodes) {
  const byId = new Map()
  for (const node of nodes) if (plain(node['@id'])) byId.set(node['@id'], node)
  const dereference = item => byId.get(item?.['@id'] || item) || item
  const main = nodes.filter(node => !node['@type'] || schemaType(node, 'ProfilePage') || schemaType(node, 'WebPage'))
    .flatMap(node => asList(node.mainEntity)).map(dereference)
  const people = [...new Set((main.length ? main : nodes).filter(node => schemaType(node, 'Person')))]
  if (people.length !== 1) return
  const person = people[0]
  const employer = dereference(asList(person.worksFor)[0])
  const location = dereference(person.homeLocation || person.address)
  return {
    name: plain(person.name) || [plain(person.givenName), plain(person.familyName)].filter(Boolean).join(' '),
    headline: plain(person.jobTitle),
    company: plain(employer?.name) || plain(employer),
    bio: plain(person.description),
    location: plain(location?.name) || [plain(location?.addressLocality), plain(location?.addressRegion)].filter(Boolean).join(', '),
    email: plain(asList(person.email)[0]),
    phone: plain(asList(person.telephone)[0]),
    urls: [...asList(person.url), ...asList(person.sameAs)].filter(url => plain(url)),
  }
}

function profileTitle(value, provider) {
  let title = plain(value).replace(/\s+/g, ' ')
  if (provider === 'Website') return { name: title }
  const parts = title.split(/ [|·–—-] /)
  if (parts[0].toLowerCase() === provider.toLowerCase()) parts.shift()
  if (parts.at(-1)?.toLowerCase() === provider.toLowerCase()) parts.pop()
  title = (provider === 'Linktree' ? parts[0] || '' : parts.join(' - '))
    .replace(/(?:['’]s)?\s+(?:digital )?business card$/i, '').trim()
  if (provider === 'Popl') {
    const [name, headline, company] = title.split(' - ')
    return { name, headline, company }
  }
  return { name: title }
}

const voidElement = /^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/
function hiddenElement(name, attrs) {
  return /^(?:template|canvas|object|form|dialog)$/.test(name) ||
    /(?:^|\s)(?:hidden|is-hidden|d-none)(?:\s|$)/.test(attrs.class) ||
    /^(?:dialog|alertdialog)$/i.test(attrs.role) ||
    'hidden' in attrs || 'inert' in attrs || /^true$/i.test(attrs['aria-hidden']) ||
    /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:\.0+)?)\s*(?:!important\s*)?(?:;|$)/i.test(attrs.style)
}

const semanticFields = new Map([
  ['jobTitle', 'headline'], ['worksFor', 'company'], ['description', 'bio'],
  ['addressLocality', 'location'], ['email', 'email'], ['telephone', 'phone'],
  ['p-name', 'name'], ['p-org', 'company'], ['p-job-title', 'headline'],
  ['p-locality', 'location'], ['p-note', 'bio'], ['p-tel', 'phone'], ['u-email', 'email'],
])

// Keep semantic fields scoped. An employer, publisher or unrelated
// organisation called "name" is not the display name of a person.
function semanticField(attrs, scope) {
  if (!scope) return ''
  const prop = attrs.itemprop
  if (prop === 'name') return scope === 'person' ? 'name' : 'company'
  if (scope !== 'person') return ''
  return semanticFields.get(prop) || (attrs.class || '').split(/\s+/).map(key => semanticFields.get(key)).find(Boolean)
}

function* readHtml(html, warn, page) {
  let card = emptyCard()
  const base = pageAddress(page.sourceUrl)
  const meta = Object.create(null)
  const nodes = []
  const stack = []
  const links = []
  let title = ''
  let canonical = ''
  let heading = ''
  let capture
  let native = false

  function finish() {
    if (!capture) return
    const { name, attrs, parts, alt, field, chrome, button } = capture
    const text = parts.join('').trim()
    const visible = text.replace(/\s+/g, ' ')
    capture = undefined
    if (native && FIELDS.includes(attrs['data-cardport-field'])) {
      card[attrs['data-cardport-field']] = text
    } else if (name === 'a' || button) {
      const href = plain(attrs.href || button)
      if (!href || href.startsWith('#')) return
      const label = (native ? text : visible) || attrs['aria-label'] || attrs.title || alt || ''
      const group = attrs['data-cardport-heading'] ?? (chrome ? '' : heading)
      if (native) card.links.push({ href, label, heading: group })
      else links.push({ href, label, heading: group, chrome, button })
    } else if (!chrome && field) {
      card[field] ||= attrs.content || visible
    } else if (name === 'title') title ||= visible
    else if (name === 'h1' && !chrome) {
      if (!native) card.name ||= visible
    } else if (/^h[2-6]$/.test(name) && !chrome) heading = visible
  }

  for (const token of htmlTokens(html)) {
    const { name, attrs, closing, text } = token
    const parent = stack[stack.length - 1]
    if (text != null) {
      if (capture && !parent?.hidden) capture.parts.push(text)
      continue
    }
    if (closing) {
      let i = stack.length - 1
      while (i >= 0 && stack[i].name !== name) i--
      if (i < 0) continue
      if (capture && capture.depth > i) finish()
      if (native && name === 'article' && stack[i].article) {
        yield card
        card = emptyCard()
        heading = ''
      }
      stack.length = i
      continue
    }
    const hidden = parent?.hidden || hiddenElement(name, attrs)
    const chrome = parent?.chrome || /^(nav|aside|footer)$/.test(name) ||
      /^(navigation|contentinfo|menu)$/i.test(attrs.role)
    let scope = parent?.scope
    if (/\/Person\/?$/i.test(attrs.itemtype) || /(?:^|\s)h-card(?:\s|$)/.test(attrs.class)) scope = 'person'
    else if (/\/Organization\/?$/i.test(attrs.itemtype)) scope = scope === 'person' ? 'employer' : ''
    const article = name === 'article' && 'data-cardport' in attrs && !hidden
    const leaf = voidElement.test(name) || token.raw != null
    if (!leaf) {
      if (stack.length >= 256) {
        warn('Stopped reading excessively nested HTML.')
        break
      }
      stack.push({ name, hidden, chrome, scope, article })
    }
    if (hidden) continue
    if (article) {
      finish()
      if (hasContent(card)) yield card
      native = true
      card = emptyCard()
      heading = ''
    } else if (name === 'script' && !native && !chrome && !('src' in attrs) &&
        /^application\/ld\+json(?:\s*;|$)/i.test(plain(attrs.type))) {
      try {
        for (const entry of asList(JSON.parse(token.raw)).filter(object)) {
          nodes.push(entry)
          for (const node of asList(entry['@graph'])) if (object(node)) nodes.push(node)
        }
      } catch {
        warn('Skipped unreadable structured profile data.')
      }
    } else if (name === 'link' && !native && /(?:^|\s)canonical(?:\s|$)/i.test(attrs.rel)) {
      canonical ||= pageAddress(attrs.href)
    } else if (name === 'meta' && !native) {
      const key = plain(attrs.property || attrs.name).toLowerCase()
      if (key) meta[key] ||= plain(attrs.content)
      const field = semanticField(attrs, scope)
      if (field && !chrome) card[field] ||= plain(attrs.content)
    } else if (capture && (name === 'img' || name === 'svg')) {
      const icon = name === 'svg' && /<title>([^<]{1,256})<\/title>/i.exec(token.raw)
      capture.alt ||= attrs.alt || attrs['aria-label'] || attrs.title || (icon && decodeHtml(icon[1]))
    } else if (capture && name === 'br') {
      capture.parts.push('\n')
    } else if (!leaf) {
      const button = (name === 'button' || /^(link|button)$/.test(attrs.role) || name === 'a' ||
        /^(?:LinkButton|SocialIcon)$/i.test(attrs['data-testid'])) &&
        !attrs.href && (attrs['data-href'] || attrs['data-url'] || attrs['data-link-url'])
      const field = semanticField(attrs, scope)
      if (name === 'a' || button || (!capture && (field || /^(h[1-6]|title)$/.test(name) || attrs['data-cardport-field']))) {
        finish()
        capture = { name, attrs, field, button, chrome, parts: [], depth: stack.length }
      }
    }
  }
  finish()
  if (!native) {
    const original = base || canonical || pageAddress(meta['og:url'])
    const url = original.split(/[?#]/, 1)[0]
    const provider = profileProvider(url)
    if (url) page.source = { url, provider }
    const person = profilePerson(nodes)
    const identity = profileTitle(meta['og:title'] || meta['twitter:title'] || title, provider)
    const named = [meta['profile:first_name'], meta['profile:last_name']].filter(Boolean).join(' ')
    if (person) {
      for (const field of FIELDS) if (person[field]) card[field] = person[field]
    }
    card.bio ||= meta['og:description'] || meta.description || meta['twitter:description'] || ''
    card.headline ||= identity.headline || ''
    card.company ||= identity.company || ''
    const visible = new Set()
    const sourceOrigin = url && new URL(url).origin
    if (Array.isArray(page.extraLinks)) {
      for (const link of page.extraLinks.slice(0, LIMITS.links)) {
        if (plain(link?.href)) links.push({ href: plain(link.href), label: plain(link.label), structured: true })
      }
    }
    for (const href of person?.urls || []) links.push({ href, structured: true })
    for (const candidate of links) {
      const { href, label = '', chrome, button, structured } = candidate
      if (button && provider === 'Website') continue
      if (/^(mailto|tel):/i.test(href)) {
        if (chrome) continue
        const key = /^tel:/i.test(href) ? 'phone' : 'email'
        try {
          const address = decodeURIComponent(href.split('?', 1)[0])
          if (!/^(?:mailto|tel):$/i.test(address)) card[key] ||= address
        } catch {
          warn('Skipped a malformed contact link.')
        }
        continue
      }
      const target = destination(href, base)
      if (!target) {
        if (!chrome) warn('Skipped a relative or unsupported link in the saved page.')
        continue
      }
      if (target === original || target === url || (structured && visible.has(target))) continue
      const address = new URL(target)
      const social = socialLabel(address.hostname)
      if (address.origin === sourceOrigin &&
          (/^\/(?:auth|logout|login|signin|sign-in)(?:\/|$)/i.test(address.pathname) ||
           (/\/vcard\/?$/i.test(address.pathname) && /^(?:save|download|add)\b/i.test(label)))) continue
      if (chrome && url && !social) continue
      if (provider !== 'Website' && profileControl(address, label, provider, social)) continue
      visible.add(target)
      card.links.push({ href: target, label: label || social, heading: candidate.heading })
    }
    if (named || hasContent(card) || (url && meta['og:title']) || provider !== 'Website') card.name ||= named || identity.name
  }
  if (hasContent(card)) yield card
}

function escapeHtml(value) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

function htmlCard(card) {
  const lines = ['<article data-cardport>']
  for (const key of ['name', 'headline', 'company', 'location', 'bio', 'email', 'phone']) {
    if (!card[key]) continue
    const tag = key === 'name' ? 'h1' : key === 'email' || key === 'phone' ? 'a' : 'p'
    let attr = ''
    if (key === 'email') attr = ' href="mailto:' + escapeHtml(encodeURIComponent(card.email).replace('%40', '@')) + '"'
    if (key === 'phone') attr = ' href="tel:' + escapeHtml(card.phone.replace(/ ext\.? /i, ';ext=').replace(/ /g, '')) + '"'
    lines.push('<' + tag + ' data-cardport-field="' + key + '"' + attr + '>' + escapeHtml(card[key]) + '</' + tag + '>')
  }
  let previous = ''
  for (const { label, href, heading = '' } of card.links) {
    if (heading && heading !== previous) lines.push('<h2>' + escapeHtml(heading) + '</h2>')
    previous = heading
    lines.push('<a rel="noreferrer noopener" data-cardport-heading="' + escapeHtml(heading) +
      '" href="' + escapeHtml(href) + '">' + escapeHtml(label) + '</a>')
  }
  lines.push('</article>')
  return lines.join('\n')
}

function writeHtml(cards) {
  return [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta name="referrer" content="no-referrer">',
    '<meta http-equiv="x-dns-prefetch-control" content="off">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">',
    '<title>' + escapeHtml(cards.length === 1 && cards[0].name || 'Contact cards') + '</title>',
    '<style>',
    'body{font:1rem/1.55 system-ui,sans-serif;margin:0;padding:1rem;background:#f4f5f1;color:#142f2b}',
    'article{max-width:34rem;margin:2rem auto;padding:clamp(1rem,5vw,2rem);background:white;border-radius:1rem;overflow-wrap:anywhere}',
    'h1,h2,p{margin:0 0 .5rem}h2{font-size:1.2rem;margin-top:1.4rem}p{white-space:pre-wrap}',
    'a{display:block;color:#07574b;padding:.4rem 0}a[rel]{background:#e2f5ee;margin-top:.65rem;padding:.8rem 1rem;border-radius:.6rem;font-weight:600}',
    '</style></head><body><main>',
    ...cards.map(htmlCard),
    '</main></body></html>',
    '',
  ].join('\n')
}
