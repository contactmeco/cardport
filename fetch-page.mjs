// CLI only. A single HTML document is the entire import. Never fetch its
// links, images or scripts, and never forward cookies between hops.
import { Resolver } from 'node:dns/promises'
import https from 'node:https'
import { BlockList, isIP } from 'node:net'
import { LIMITS } from './core.mjs'

const REDIRECTS = new Set([301, 302, 303, 307, 308])
const TIMEOUT_MS = 10_000
const MAX_REDIRECTS = 2
const INVALID_URL = 'Use a public HTTPS profile URL on port 443 without a username or password.'
const PRIVATE = 'Only public Internet addresses are allowed, including on redirects.'
const TOO_LARGE = 'The page exceeds 2 MiB. Export a smaller file or copy the links instead.'
const ENCODING = 'The page must be UTF-8 HTML. Save a UTF-8 copy or import an export file.'

// Only these deliberately written messages may reach stderr. Errors from
// URL parsing, DNS, TLS and streams can contain the URL or server-supplied text.
class PageError extends Error {}

// Conservative exclusions from the IANA IPv4 and IPv6 special registries.
// The positive IPv6 check also excludes mapped IPv4 and NAT64 addresses.
const globalV6 = new BlockList()
globalV6.addSubnet('2000::', 3, 'ipv6')
const special = new BlockList()
for (const cidr of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
  '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.31.196.0/24',
  '192.52.193.0/24', '192.88.99.0/24', '192.168.0.0/16', '192.175.48.0/24',
  '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3',
  '2001::/23', '2001:db8::/32', '2002::/16', '2620:4f:8000::/48', '3ffe::/16', '3fff::/20',
]) {
  const [network, bits] = cidr.split('/')
  special.addSubnet(network, Number(bits), network.includes(':') ? 'ipv6' : 'ipv4')
}
special.addAddress('168.63.129.16') // Azure platform virtual IP

function isPublic(address) {
  if (isIP(address) === 4) return !special.check(address)
  return isIP(address) === 6 && !address.includes('%') &&
    globalV6.check(address, 'ipv6') && !special.check(address, 'ipv6')
}

function pageUrl(value, base) {
  if (typeof value !== 'string' || !value || value.length > LIMITS.href ||
      /[\s\\\u0000-\u001f\u007f]/u.test(value) || (!base && !/^https:\/\/[^/]/i.test(value))) {
    throw new PageError(INVALID_URL)
  }
  let url
  try {
    url = new URL(value, base)
  } catch {
    throw new PageError(INVALID_URL)
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password || url.href.length > LIMITS.href) {
    throw new PageError(INVALID_URL)
  }
  url.hash = ''
  return url
}

async function publicAddress(url, signal) {
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (isIP(host)) {
    if (!isPublic(host)) throw new PageError(PRIVATE)
    return host
  }
  const name = host.replace(/\.$/, '')
  if (name.length > 253 || !name.includes('.') ||
      name.split('.').some(part => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)) ||
      /\.(?:localhost|localdomain|local|internal|lan|home|arpa|onion|invalid|test)$/.test(name)) {
    throw new PageError(PRIVATE)
  }

  // A dedicated resolver lets the overall deadline cancel outstanding DNS.
  const resolver = new Resolver({ timeout: 2500, tries: 1 })
  const cancel = () => resolver.cancel()
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const answers = await Promise.allSettled([resolver.resolve4(name), resolver.resolve6(name)])
    const addresses = answers.flatMap(answer => answer.status === 'fulfilled' ? answer.value : [])
    if (!addresses.length) throw new PageError('Could not resolve the public hostname. Check the URL or use a file.')
    if (!addresses.every(isPublic)) throw new PageError(PRIVATE)
    return addresses[0]
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

function request(url, address, signal) {
  // Keep the original host for the Host header, SNI and certificate checks.
  // Connect only to the already-checked address, with no DNS retry or reuse.
  const family = isIP(address)
  return new Promise((resolve, reject) => {
    https.get(url, {
      agent: false,
      signal,
      family,
      rejectUnauthorized: true,
      maxHeaderSize: 16 * 1024,
      lookup(_host, options, done) {
        if (options.all) done(null, [{ address, family }])
        else done(null, address, family)
      },
      headers: {
        'User-Agent': 'CardPort/1.1 (public profile importer; +https://github.com/contactmeco/cardport)',
        Accept: 'text/html, application/xhtml+xml',
        'Accept-Encoding': 'identity',
        'Cache-Control': 'no-store',
      },
    }, resolve).once('error', reject)
  })
}

async function readHtml(response) {
  const { statusCode, headers } = response
  if (statusCode === 401 || statusCode === 403) {
    throw new PageError('The site denied access (HTTP ' + statusCode + '). Use your own export or copy your links.')
  }
  if (statusCode === 429) throw new PageError('The site rate limited this request (HTTP 429). Wait or use a local export.')
  if (statusCode !== 200) throw new PageError('The site returned HTTP ' + statusCode + '. Check the public profile URL.')
  const type = headers['content-type'] || ''
  if (!/^(?:text\/html|application\/xhtml\+xml)\s*(?:;|$)/i.test(type)) {
    throw new PageError('Expected an HTML profile. Download other formats and import the file locally.')
  }
  const charset = type.match(/;\s*charset\s*=\s*["']?([^;"'\s]+)/i)?.[1]
  if (charset && !/^(?:utf-?8|us-ascii)$/i.test(charset)) throw new PageError(ENCODING)
  if (headers['content-encoding'] && !/^identity$/i.test(headers['content-encoding'])) {
    throw new PageError('The site sent compressed data. Save the HTML locally and import the file.')
  }
  if (Number(headers['content-length']) > LIMITS.bytes) throw new PageError(TOO_LARGE)
  const chunks = []
  let size = 0
  for await (const chunk of response) {
    size += chunk.length
    if (size > LIMITS.bytes) throw new PageError(TOO_LARGE)
    chunks.push(chunk)
  }
  if (!response.complete) throw new PageError('The download ended early. Try again later or use a local export.')
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
  } catch {
    throw new PageError(ENCODING)
  }
}

async function withDeadline(read) {
  const controller = new AbortController()
  const { signal } = controller
  // Cancel the underlying work and bound our own wait even if a connection
  // closes without delivering a response or an error.
  let timer
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(signal.reason)
    }, TIMEOUT_MS)
  })
  try {
    return await Promise.race([read(signal), deadline])
  } catch (error) {
    if (signal.aborted) throw new PageError('The page timed out after 10 seconds. Try again later or use a file.')
    if (error instanceof PageError) throw error
    throw new PageError('Could not read the page securely. Check the public HTTPS URL or import a file.')
  } finally {
    clearTimeout(timer)
  }
}

/** Preflight a provider URL using local DNS. Providers resolve names independently. */
export async function validatePublicUrl(input) {
  const url = pageUrl(input)
  return withDeadline(async signal => {
    await publicAddress(url, signal)
    signal.throwIfAborted()
    return url.href
  })
}

/** Explicitly read one public profile. Its final URL resolves relative links. */
export async function readPublicPage(input) {
  let url = pageUrl(input)
  return withDeadline(async signal => {
    for (let hop = 0; ; hop++) {
      const address = await publicAddress(url, signal)
      signal.throwIfAborted()
      const response = await request(url, address, signal)
      try {
        if (!REDIRECTS.has(response.statusCode)) {
          return { html: await readHtml(response), sourceUrl: url.href }
        }
        if (hop >= MAX_REDIRECTS) throw new PageError('Too many redirects. Use the final public profile URL.')
        url = pageUrl(response.headers.location, url)
      } finally {
        response.destroy()
      }
    }
  })
}
