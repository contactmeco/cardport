#!/usr/bin/env node
import { createReadStream } from 'node:fs'
import { parseArgs } from 'node:util'
import { LIMITS, exportCards, exportLinks, parseImport } from './core.mjs'
import { readPublicPage, validatePublicUrl } from './fetch-page.mjs'
import { providers, importProfile, profileUrl } from './providers.mjs'

const help = [
  'CardPort converts links and contact cards. Run with node cli.mjs or cardport.',
  '',
  '  cardport [--from FORMAT] [--to FORMAT] [--card N] [FILE|-]',
  '  cardport --url HTTPS_URL [--provider direct|firecrawl|exa] [--to FORMAT] [--card N]',
  '',
  'Omit FILE or use - for stdin. Local inputs stay offline, even pasted URLs.',
  'Use UTF-8 input up to 2 MiB. Results go to stdout and warnings to stderr.',
  '',
  '  --from   auto (default), text, csv, vcf, json, html',
  '  --to     json (default), csv, vcf, html, links (ordered link CSV)',
  '  --card   Select one card by number, starting at 1.',
  '  --url    Read one public HTTPS profile you have permission to import.',
  '  --provider  direct (default), firecrawl (FIRECRAWL_API_KEY) or exa (EXA_API_KEY).',
  '  --help   Show this guide.',
  '',
  'Only --url makes a network request. In direct mode the site can see your',
  'IP and query string. Use a public link without tokens. The reader follows up to',
  'two HTTPS redirects on port 443 within 10 seconds. It fetches only HTML,',
  'sends no cookies, runs no scripts and never opens the links it finds.',
  'For a rendered page use the browser extension or select a provider.',
  'Firecrawl and Exa receive the URL and can charge your account. Set the',
  'matching environment variable. Never put a key on the command line.',
  '',
  'Examples',
  '  cardport --url "https://example.org/alex" --to links > links.csv',
  '  cardport --url "https://example.org/alex" > profile.json',
  '  cardport --provider firecrawl --url "https://example.org/alex" --to links',
  '  cardport --provider exa --url "https://example.org/alex" --to vcf',
  '  cardport --to csv contacts.vcf > contacts.csv',
  '  cardport --to links --card 2 contacts.json > links.csv',
  '  cardport --from text --to html < profile.txt > profile.html',
  '',
].join('\n')

async function readLocal(file) {
  const stream = !file || file === '-' ? process.stdin : createReadStream(file)
  const chunks = []
  let size = 0
  for await (const chunk of stream) {
    size += chunk.length
    if (size > LIMITS.bytes) throw new Error('Input exceeds 2 MiB. Split it into smaller files.')
    chunks.push(chunk)
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
}

async function readProfile(url, provider = 'direct') {
  if (provider !== 'direct') {
    if (!Object.hasOwn(providers, provider)) throw new Error('Choose direct, firecrawl or exa.')
    const { name, variable } = providers[provider]
    const key = process.env[variable]?.trim()
    if (!key) throw new Error('Set ' + variable + ' to use your own ' + name + ' account.')
    if (!profileUrl(url) || (key.length >= 8 && url.includes(key))) throw new Error('Supply a public HTTPS address without credentials.')
    const address = await validatePublicUrl(url)
    console.error('cardport: Requesting one page with ' + name + '. Your provider may charge for this request.')
    return importProfile(provider, address, key)
  }
  const { html, sourceUrl } = await readPublicPage(url)
  return parseImport(html, 'html', { sourceUrl })
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      from: { type: 'string', default: 'auto' },
      to: { type: 'string', default: 'json' },
      card: { type: 'string' },
      url: { type: 'string', multiple: true },
      provider: { type: 'string', multiple: true },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help || (!values.url && !values.provider && !positionals.length && process.stdin.isTTY)) {
    process.stdout.write(help)
    return
  }
  if (positionals.length > 1) throw new Error('Provide a single file or pipe data to stdin.')
  if (!['auto', 'text', 'csv', 'vcf', 'json', 'html'].includes(values.from)) throw new Error('Unknown --from format.')
  if (!['json', 'csv', 'vcf', 'html', 'links'].includes(values.to)) throw new Error('Unknown --to format.')
  if (values.url && (values.url.length !== 1 || positionals.length)) {
    throw new Error('Provide exactly one --url without a file or stdin marker.')
  }
  if (values.url && !['auto', 'html'].includes(values.from)) throw new Error('--url reads HTML. Omit --from or use --from html.')
  if (values.provider && (!values.url || values.provider.length !== 1)) throw new Error('Choose just one --provider with --url.')
  const index = Number(values.card)
  if (values.card != null && (!/^\d+$/.test(values.card) || index < 1 || index > LIMITS.cards)) {
    throw new Error('Select a --card number starting at 1.')
  }
  const { cards, warnings } = values.url
    ? await readProfile(values.url[0], values.provider?.[0])
    : parseImport(await readLocal(positionals[0]), values.from)
  for (const warning of warnings) console.error('cardport:', warning)
  if (!cards.length) {
    if (values.url) throw new Error('No profile found in the HTML. For pages that need JavaScript or sign-in, copy your links or import an export file.')
    process.exitCode = 1
    return
  }
  if (values.card != null && index > cards.length) {
    throw new Error('Select a --card number between 1 and ' + cards.length + '.')
  }
  const selected = values.card != null ? [cards[index - 1]] : cards
  if (values.to === 'links' && selected.length !== 1) throw new Error('Use --card N to export links from one contact.')
  if (values.url && selected.every(card => !card.links.length)) {
    const message = 'No links found in the HTML. For JavaScript buttons, copy your links or use a local export.'
    if (values.to === 'links') throw new Error(message)
    console.error('cardport:', message)
  }
  process.stdout.write(values.to === 'links' ? exportLinks(selected[0]) : exportCards(selected, values.to))
}

main().catch(error => {
  const usageError = error.code?.startsWith('ERR_PARSE_ARGS')
  console.error('cardport:', usageError ? 'Check the command-line options. Run cardport --help for usage.' : error.message)
  process.exitCode = 1
})
