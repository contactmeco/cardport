export type ImportFormat = 'auto' | 'text' | 'csv' | 'vcf' | 'json' | 'html'
export type ExportFormat = 'csv' | 'json' | 'vcf' | 'html'

export interface PortableLink {
  label: string
  href: string
  heading?: string
}

export interface PortableCard {
  name: string
  headline: string
  bio: string
  location: string
  email: string
  phone: string
  company: string
  links: PortableLink[]
}

export interface ImportResult {
  cards: PortableCard[]
  warnings: string[]
}

export const LIMITS: Readonly<{
  bytes: number
  cards: number
  links: number
  href: number
  text: number
  bio: number
}>

export function emptyCard(): PortableCard
/** Read a complete local file or pasted text. Inspect warnings before publishing any card. */
export function parseImport(input: string, format?: ImportFormat): ImportResult
/** Export one contact per record, retaining the order of each card's links. */
export function exportCards(cards: PortableCard[], format: ExportFormat): string
/** Write the ordered links of a single card as spreadsheet-safe CSV. */
export function exportLinks(card: PortableCard): string
/** Canonical HTTP(S) URL, or an empty string if the user must correct it. */
export function normalizeUrl(value: string): string
export function normalizeEmail(value: string): string
export function normalizePhone(value: string): string
