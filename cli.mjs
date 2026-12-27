#!/usr/bin/env node
import { createReadStream } from 'node:fs'
import { parseArgs } from 'node:util'
import { LIMITS, exportCards, exportLinks, parseImport } from './core.mjs'

const help = [
  'Usage: cardport [--from FORMAT] [--to FORMAT] [--card N] [FILE|-]',
  '',
  'Convert local UTF-8 data on stdout. Warnings go to stderr.',
  'Read stdin if FILE is omitted or "-". Input limit: 2 MiB.',
  '',
  '  --from   auto (default), text, csv, vcf, json, html',
  '  --to     json (default), csv, vcf, html, links (ordered link CSV)',
  '  --card   Select one card by number, starting at 1.',
  '  --help   Show help.',
  '',
  'Examples:',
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

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      from: { type: 'string', default: 'auto' },
      to: { type: 'string', default: 'json' },
      card: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help || (!positionals.length && process.stdin.isTTY)) {
    process.stdout.write(help)
    return
  }
  if (positionals.length > 1) throw new Error('Provide a single file or pipe data to stdin.')
  if (!['auto', 'text', 'csv', 'vcf', 'json', 'html'].includes(values.from)) throw new Error('Unknown --from format.')
  if (!['json', 'csv', 'vcf', 'html', 'links'].includes(values.to)) throw new Error('Unknown --to format.')
  const { cards, warnings } = parseImport(await readLocal(positionals[0]), values.from)
  for (const warning of warnings) console.error('cardport:', warning)
  if (!cards.length) {
    process.exitCode = 1
    return
  }
  const index = Number(values.card)
  if (values.card != null && (!/^\d+$/.test(values.card) || index < 1 || index > cards.length)) {
    throw new Error('Select a --card number between 1 and ' + cards.length + '.')
  }
  const selected = values.card != null ? [cards[index - 1]] : cards
  if (values.to === 'links' && selected.length !== 1) throw new Error('Use --card N to export links from one contact.')
  process.stdout.write(values.to === 'links' ? exportLinks(selected[0]) : exportCards(selected, values.to))
}

main().catch(error => {
  console.error('cardport:', error.message)
  process.exitCode = 1
})
