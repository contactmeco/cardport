import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { test } from "node:test"
import { importProfile, profileUrl } from "../providers.mjs"
import { exportCards, exportLinks, LIMITS } from "../core.mjs"

const url = "https://linktr.ee/example"
const key = "test-only-placeholder"
const html = '<h1>Pat Lee</h1><a href="https://example.org/print">Prints</a>'

test("Firecrawl sends a single URL to the scrape endpoint without forwarding credentials to the profile", async (t) => {
  const request = t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      success: true,
      data: { html, metadata: { statusCode: 200 } },
    })
  )
  const result = await importProfile("firecrawl", url + "#part", key)
  assert.equal(request.mock.callCount(), 1)
  const [endpoint, options] = request.mock.calls[0].arguments
  assert.equal(endpoint, "https://api.firecrawl.dev/v2/scrape")
  assert.equal(options.headers.Authorization, "Bearer " + key)
  assert.equal(options.credentials, "omit")
  assert.equal(options.redirect, "error")
  assert.equal(options.referrerPolicy, "no-referrer")
  assert.equal(options.cache, "no-store")
  assert.deepEqual(JSON.parse(options.body), {
    url,
    formats: ["html"],
    onlyMainContent: false,
    proxy: "basic",
    storeInCache: false,
    maxAge: 0,
    timeout: 20000,
  })
  assert.deepEqual(result.source, { provider: "Linktree", url })
  assert.equal(result.cards[0].name, "Pat Lee")
  assert.match(
    exportLinks(result.cards[0]),
    /Prints,https:\/\/example.org\/print/
  )
  assert.ok(!JSON.stringify(result).includes(key))
})

test("Exa turns ordered rich links into a normal editable profile, escaping markup in labels", async (t) => {
  const request = t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      statuses: [{ status: "success", source: "crawled" }],
      results: [
        {
          title: "Pat | Linktree",
          text: "<h1>Pat Lee</h1>",
          richLinks: [
            { url: "https://example.org/one", anchor: "Design & art" },
            {
              url: "https://example.org/two",
              anchor: '<a href="https://hidden.example.org/">Stop</a>',
            },
          ],
        },
      ],
    })
  )
  const result = await importProfile("exa", url, key)
  assert.equal(request.mock.callCount(), 1)
  const [endpoint, options] = request.mock.calls[0].arguments
  assert.equal(endpoint, "https://api.exa.ai/contents")
  assert.equal(options.headers["x-api-key"], key)
  assert.equal(options.headers.Authorization, undefined)
  assert.equal(options.redirect, "error")
  const body = JSON.parse(options.body)
  assert.deepEqual(body.urls, [url])
  assert.equal(body.subpages, 0)
  assert.equal(body.extras.richLinks, LIMITS.links)
  assert.equal(body.text.includeHtmlTags, true)
  assert.equal(result.cards[0].links[0].label, "Design & art")
  assert.deepEqual(
    result.cards[0].links.map((l) => l.href),
    ["https://example.org/one", "https://example.org/two"]
  )
  assert.ok(!exportCards(result.cards, "json").includes(key))
})

test("Exa supplements partial HTML without duplicating links or treating account controls as profile links", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      results: [
        {
          text: '<h1>Sam</h1><a href="/work">My work</a><a href="/auth/signin">Sign in</a>',
          richLinks: [
            { url: "https://example.org/work", anchor: "Work" },
            { url: "https://example.org/events", anchor: "Events" },
            { url: "https://example.org/sam/vcard", anchor: "Save contact" },
          ],
        },
      ],
    })
  )
  const result = await importProfile("exa", "https://example.org/sam", key)
  assert.deepEqual(
    result.cards[0].links.map((link) => link.label),
    ["My work", "Events"]
  )
  assert.deepEqual(result.warnings, [])
})

test("provider selection, URL credentials and secret checks precede any network call", async (t) => {
  const request = t.mock.method(globalThis, "fetch", () => assert.fail())
  for (const attempted of [
    "file:///tmp/test.html",
    "http://localhost",
    "https://user:pw@site.com",
    "https://127.0.0.1",
    "https://[::1]/",
    "https://intranet.local/",
    "https://a.localhost/",
    "https://example.org:8080/",
    "https://example.org/?token=abc",
  ]) {
    assert.equal(profileUrl(attempted), "")
    await assert.rejects(importProfile("exa", attempted, key))
  }
  await assert.rejects(importProfile("exa", url + "/" + key, key))
  await assert.rejects(importProfile("firecrawl", url, ""))
  await assert.rejects(importProfile("exa", url, "a\nb"))
  await assert.rejects(importProfile("constructor", url, key))
  assert.equal(request.mock.callCount(), 0)
})

test("no retries, upstream payloads, credentials or sensitive network errors escape on failure", async (t) => {
  const responses = [
    ...[401, 402, 403, 429, 500].map(
      (status) => () => new Response(key, { status })
    ),
    () => {
      throw new Error("Network failure " + key)
    },
    () => Response.json({ success: false, error: key }),
    () =>
      Response.json({
        success: true,
        data: { html, metadata: { statusCode: 403 } },
      }),
    () =>
      Response.json({ success: true, data: { html: "<h1>" + key + "</h1>" } }),
    () => new Response("x".repeat(LIMITS.bytes * 2 + 1)),
    () => new Response("not JSON" + key),
    () =>
      Response.json({
        statuses: [{ status: "error" }],
        results: [{ text: html }],
      }),
    () => Response.json({ results: [] }),
  ]
  let i = 0
  t.mock.method(globalThis, "fetch", async () => responses[i++]())
  for (let j = 0; j < responses.length; j++) {
    await assert.rejects(
      importProfile(j < responses.length - 2 ? "firecrawl" : "exa", url, key),
      (error) => !error.message.includes(key) && !error.message.includes(url)
    )
    assert.equal(i, j + 1)
  }
})

test("the CLI takes only the selected provider key from the environment, never from an argument", () => {
  const cli = new URL("../cli.mjs", import.meta.url)
  const setup = `
    import { Resolver } from "node:dns/promises"
    Resolver.prototype.resolve4 = async () => ["93.184.216.34"]
    Resolver.prototype.resolve6 = async () => []
    globalThis.fetch = async (url, opts) => {
      if (opts.headers["x-api-key"] !== "${key}") process.exit(97)
      return Response.json({ results: [{ text: ${JSON.stringify(html)} }] })
    }
    await import("${cli.href}")
  `
  const run = (args, env = {}) =>
    spawnSync(
      process.execPath,
      ["--input-type=module", "--eval", setup, "--", ...args],
      { encoding: "utf8", env }
    )
  const args = ["--url", url, "--provider", "exa", "--to", "links"]
  const success = run(args, { EXA_API_KEY: key, FIRECRAWL_API_KEY: "other" })
  assert.equal(success.status, 0, success.stderr)
  assert.match(success.stdout, /Prints,https:\/\/example.org\/print/)
  assert.match(success.stderr, /charge/)
  assert.ok(!(success.stdout + success.stderr).includes(key))
  for (const bad of [
    args,
    [...args, "--api-key", key],
    [...args, "--provider", "exa"],
    ["--provider", "exa"],
  ]) {
    const result = run(bad)
    assert.equal(result.status, 1)
    assert.equal(result.stdout, "")
    assert.ok(!result.stderr.includes(key))
  }
})
