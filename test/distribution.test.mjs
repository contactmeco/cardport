import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { test } from "node:test"
import { unzipSync } from "fflate"
import { buildPage, sourceZip } from "../make-distribution.mjs"
import { decodeQr, QR_MAX_BYTES } from "../qr.mjs"

test("the offline page embeds code, font and licences and permits only the bundled script", async () => {
  const html = await buildPage()
  assert.doesNotMatch(html, /__(JS|CSS|FONT|LICENSES|JS_HASH|CSS_HASH)__/)
  assert.doesNotMatch(html, /<(?:script|img|iframe|audio|video)\b[^>]*\bsrc=/i)
  assert.match(html, /data:font\/woff2;base64,/)
  assert.match(html, /MIT License/)
  assert.match(html, /Apache License/)
  assert.match(html, /SIL OPEN FONT LICENSE/)
  const policy = html.match(/Content-Security-Policy" content="([^"]+)"/)[1]
  assert.match(policy, /default-src 'none'/)
  assert.match(policy, /form-action 'none'/)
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
      /^cardport\/(?:\.gitignore|LICENSE|README\.md|package(?:-lock)?\.json|[a-z-]+\.(?:mjs|d\.mts|html|css)|test\/[a-z-]+\.test\.mjs)$/
    )
    const expected = await readFile(
      new URL("../" + path.slice(9), import.meta.url)
    )
    assert.deepEqual(Buffer.from(data), expected)
  }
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
