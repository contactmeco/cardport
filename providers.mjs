import { LIMITS, normalizeUrl, parseImport } from "./core.mjs"

// The caller chooses the service. The profile URL is always data in a POST,
// never a destination for the user's API key.
export const providers = Object.freeze({
  firecrawl: { name: "Firecrawl", variable: "FIRECRAWL_API_KEY" },
  exa: { name: "Exa", variable: "EXA_API_KEY" },
})

export function profileUrl(value) {
  const href = normalizeUrl(value)
  if (!href) return ""
  const url = new URL(href)
  const host = url.hostname.replace(/\.$/, "")
  if (
    url.protocol !== "https:" ||
    url.port ||
    !host.includes(".") ||
    !/\.[a-z][a-z0-9-]+$/i.test(host) ||
    /\.(?:local|onion|internal|localhost|test|lan|home|invalid|arpa)$/i.test(
      host
    )
  )
    return ""
  for (const key of url.searchParams.keys()) {
    if (
      /^(?:access[_-]?token|api[_-]?key|auth|authorization|password|signature|token|session|secret|x-amz-signature)$/i.test(
        key
      )
    )
      return ""
  }
  url.hash = ""
  return url.href
}

class PageError extends Error {}

function failure(provider, status) {
  if (status === 401 || status === 403)
    return new PageError(
      provider + " refused access. Check your key and permissions."
    )
  if (status === 402 || status === 429)
    return new PageError(
      provider + " reached a usage limit. Check your plan or credits."
    )
  return new PageError(
    provider +
      " couldn’t read this page. Check the public URL or open a saved HTML file."
  )
}

async function readJson(response) {
  // Bound the decoded response as well as the HTML passed to the importer.
  const max = 2 * LIMITS.bytes
  const reader = response.body?.getReader()
  if (!reader) throw new PageError("The service returned an empty response.")
  const chunks = []
  let size = 0
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel()
      throw new PageError(
        "The page is too large. Save just the profile or copy its links."
      )
    }
    chunks.push(value)
  }
  return JSON.parse(await new Blob(chunks).text())
}

const escape = (value) =>
  typeof value === "string"
    ? value
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll('"', "&quot;")
    : ""

export async function importProfile(provider, address, apiKey) {
  if (!Object.hasOwn(providers, provider))
    throw new PageError("Choose Firecrawl or Exa.")
  const { name, variable } = providers[provider]
  const url = profileUrl(address)
  if (!url)
    throw new PageError(
      "Use a public HTTPS profile address without credentials."
    )
  const key = typeof apiKey === "string" ? apiKey.trim() : ""
  if (!/^[!-~]{1,1024}$/.test(key))
    throw new PageError("Provide your " + name + " key (" + variable + ").")
  if (key.length >= 8 && url.includes(key))
    throw new PageError("Remove your API key from the profile URL.")
  const firecrawl = provider === "firecrawl"
  const endpoint = firecrawl
    ? "https://api.firecrawl.dev/v2/scrape"
    : "https://api.exa.ai/contents"
  const request = firecrawl
    ? {
        url,
        formats: ["html"],
        onlyMainContent: false,
        proxy: "basic",
        storeInCache: false,
        maxAge: 0,
        timeout: 20000,
      }
    : {
        urls: [url],
        text: { includeHtmlTags: true, maxCharacters: 500000 },
        extras: { richLinks: LIMITS.links },
        maxAgeHours: 0,
        subpages: 0,
      }
  const controller = new AbortController()
  const stop = setTimeout(() => controller.abort(), 30000)
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(firecrawl
          ? { Authorization: "Bearer " + key }
          : { "x-api-key": key }),
      },
      body: JSON.stringify(request),
      signal: controller.signal,
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      cache: "no-store",
    })
    if (!response.ok) {
      await response.body?.cancel()
      throw failure(name, response.status)
    }
    const payload = await readJson(response)
    let html
    let extraLinks
    if (firecrawl) {
      if (!payload?.success || payload.data?.metadata?.statusCode >= 400)
        throw failure(name)
      html = payload.data?.html
    } else {
      if (
        payload?.statuses?.[0]?.status === "error" ||
        payload?.results?.length !== 1 ||
        !payload.results[0]
      )
        throw failure(name)
      const page = payload.results[0]
      const text = typeof page.text === "string" ? page.text : ""
      html = "<title>" + escape(page.title) + "</title>" + text
      // Exa sometimes includes only some anchors in the lightweight HTML.
      // Keep additional destinations as data, never executable markup.
      if (Array.isArray(page.richLinks)) {
        extraLinks = page.richLinks.slice(0, LIMITS.links).map((link) => ({
          label: link?.anchor,
          href: link?.url,
        }))
      }
    }
    if (
      typeof html !== "string" ||
      !html.trim() ||
      (key.length >= 8 && html.includes(key))
    )
      throw failure(name)
    const result = parseImport(html, "html", { sourceUrl: url, extraLinks })
    if (
      !result.cards.length ||
      (key.length >= 8 && JSON.stringify(result).includes(key))
    )
      throw failure(name)
    if (!result.cards.some((card) => card.links.length))
      result.warnings.push(
        "No public links found. Check the details or try the browser extension on the open profile."
      )
    return result
  } catch (error) {
    // Neither server responses nor network errors should reach the UI or CLI.
    if (error instanceof PageError) throw error
    if (controller.signal.aborted)
      throw new PageError(name + " timed out. No automatic retry was made.")
    throw new PageError(
      "Couldn’t read a response from " +
        name +
        ". Check your connection or use a local file."
    )
  } finally {
    clearTimeout(stop)
  }
}
