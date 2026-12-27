import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { test } from "node:test"
import { unzipSync } from "fflate"
import { buildPage, sourceZip, extensionZip } from "../make-distribution.mjs"
import { decodeQr, QR_MAX_BYTES } from "../qr.mjs"

test("the offline page embeds code, font and licences and permits only the bundled script", async () => {
  const html = await buildPage()
  assert.doesNotMatch(html, /__(SCRIPT|POLICY|CSS|FONT|LICENSES|CSS_HASH)__/)
  assert.doesNotMatch(html, /<(?:script|img|iframe|audio|video)\b[^>]*\bsrc=/i)
  assert.match(html, /data:font\/woff2;base64,/)
  assert.match(html, /MIT License/)
  assert.match(html, /Apache License/)
  assert.match(html, /SIL OPEN FONT LICENSE/)
  const policy = html.match(/Content-Security-Policy" content="([^"]+)"/)[1]
  assert.match(policy, /default-src 'none'/)
  assert.match(policy, /form-action 'none'/)
  assert.equal(
    policy.match(/connect-src ([^;]+)/)[1],
    "https://api.firecrawl.dev/v2/scrape https://api.exa.ai/contents"
  )
  for (const tag of ["style", "script"]) {
    // The converter also emits literal style tags inside its HTML writer.
    const section = tag === "style" ? html.split("</head>", 1)[0] : html
    const matches = [
      ...section.matchAll(
        new RegExp("<" + tag + ">([\\s\\S]*?)</" + tag + ">", "g")
      ),
    ]
    assert.equal(matches.length, 1)
    const hash = createHash("sha256").update(matches[0][1]).digest("base64")
    assert.ok(policy.includes(tag + "-src 'sha256-" + hash + "';"))
  }
})

test("the source ZIP contains only the standalone package and is byte-reproducible", async () => {
  const zip = await sourceZip()
  assert.deepEqual(await sourceZip(), zip)
  const files = unzipSync(zip)
  for (const name of [
    "cli.mjs",
    "core.mjs",
    "fetch-page.mjs",
    "providers.mjs",
    "extension.mjs",
    "web-reader.mjs",
    "capture.mjs",
    "icon.png",
    "qr.mjs",
    "index.html",
    "make-distribution.mjs",
    "package-lock.json",
    "test/distribution.test.mjs",
  ]) {
    assert.ok(files["cardport/" + name])
  }
  for (const [path, data] of Object.entries(files)) {
    assert.match(
      path,
      /^cardport\/(?:\.gitignore|LICENSE|README\.md|icon\.png|package(?:-lock)?\.json|[a-z-]+\.(?:mjs|d\.mts|html|css)|test\/[a-z-]+\.test\.mjs)$/
    )
    const expected = await readFile(
      new URL("../" + path.slice(9), import.meta.url)
    )
    assert.deepEqual(Buffer.from(data), expected)
  }
})

test("extension has temporary, click-only page access, packaged scripts and no network connections", async () => {
  const zip = await extensionZip()
  const files = unzipSync(zip)
  const read = (path) => new TextDecoder().decode(files[path])
  const manifest = JSON.parse(read("manifest.json"))
  assert.deepEqual(await extensionZip(), zip)
  assert.equal(manifest.manifest_version, 3)
  assert.deepEqual(manifest.permissions, ["activeTab", "scripting"])
  for (const field of [
    "host_permissions",
    "content_scripts",
    "web_accessible_resources",
  ]) {
    assert.equal(manifest[field], undefined)
  }
  assert.match(
    manifest.content_security_policy.extension_pages,
    /connect-src 'none'/
  )
  assert.match(read("index.html"), /<script src="app\.js"><\/script>/)
  assert.doesNotMatch(read("index.html"), /<script>/)
  assert.match(read(manifest.background.service_worker), /action\.onClicked/)
  assert.deepEqual(Object.keys(files).sort(), [
    "app.js",
    "extension.mjs",
    "icon.png",
    "index.html",
    "manifest.json",
  ])
})

test("QR input rejects oversized files and disguised vector images before decoding", async () => {
  await assert.rejects(
    decodeQr(new Blob([new Uint8Array(QR_MAX_BYTES + 1)])),
    /10 MB/
  )
  const fake = new Blob(["<svg><script>throw Error()</script></svg>"], {
    type: "image/png",
  })
  await assert.rejects(decodeQr(fake), /PNG, JPEG or WebP/)
})
