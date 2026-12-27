import { createHash } from "node:crypto"
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { build, transform } from "esbuild"
import { zipSync } from "fflate"

const root = fileURLToPath(new URL(".", import.meta.url))
const file = (name) => readFile(resolve(root, name))
const text = async (name) =>
  (await file(name)).toString("utf8").replaceAll("\r\n", "\n")
const sha = (source) => createHash("sha256").update(source).digest("base64")

async function buildAssets() {
  const font = "node_modules/@fontsource-variable/archivo/"
  const data = (
    await file(font + "files/archivo-latin-standard-normal.woff2")
  ).toString("base64")
  const css = (
    await transform((await text("style.css")).replace("__FONT__", data), {
      loader: "css",
      minify: true,
      target: "es2020",
    })
  ).code
  const script = (
    await build({
      absWorkingDir: root,
      // Isolate the standalone build from a parent project’s tsconfig.
      tsconfigRaw: { compilerOptions: { alwaysStrict: true } },
      entryPoints: ["app.mjs"],
      format: "iife",
      platform: "browser",
      bundle: true,
      write: false,
      minify: true,
      target: "es2020",
    })
  ).outputFiles[0].text
  const licences = [
    "CardPort\n" + (await text("LICENSE")),
    "jsQR 1.4.0 by Cosmo Wolfe and contributors, bundled and minified\n" +
      (await text("node_modules/jsqr/LICENSE")),
    "Archivo Variable (Latin)\n" + (await text(font + "LICENSE")),
  ]
    .join("\n\n")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
  return { template: await text("index.html"), script, css, licences }
}

function render({ template, script, css, licences }, extension = false) {
  const values = {
    CSS: css,
    CSS_HASH: sha(css),
    LICENSES: licences,
    SCRIPT: extension
      ? '<script src="app.js"></script>'
      : "<script>" + script + "</script>",
    POLICY: extension
      ? "script-src 'self'; connect-src 'none'"
      : "script-src 'sha256-" +
        sha(script) +
        "'; connect-src https://api.firecrawl.dev/v2/scrape https://api.exa.ai/contents",
  }
  return template.replace(/__([A-Z_]+)__/g, (_, key) => values[key])
}

export async function buildPage() {
  return render(await buildAssets())
}

const zip = (files) => zipSync(files, { level: 9, mtime: new Date(2000, 0, 1) })

export async function extensionZip(assets) {
  assets ??= await buildAssets()
  const manifest = {
    manifest_version: 3,
    name: "CardPort",
    description:
      "Review and export public links and contact details from the page you open.",
    version: JSON.parse(await text("package.json")).version,
    icons: { 128: "icon.png" },
    permissions: ["activeTab", "scripting"],
    action: {
      default_title: "Import this page into CardPort",
      default_icon: "icon.png",
    },
    background: { service_worker: "extension.mjs", type: "module" },
    content_security_policy: {
      extension_pages:
        "script-src 'self'; object-src 'none'; connect-src 'none'",
    },
  }
  return zip({
    "manifest.json": Buffer.from(JSON.stringify(manifest, null, 2)),
    "app.js": Buffer.from(assets.script),
    "index.html": Buffer.from(render(assets, true)),
    "extension.mjs": await file("extension.mjs"),
    "icon.png": await file("icon.png"),
  })
}

// Explicit allowlist. Never copy the host project's files, credentials,
// dependencies, browser storage or inputs into the public source archive.
export async function sourceZip() {
  const files = [
    ".gitignore",
    "LICENSE",
    "README.md",
    "package.json",
    "package-lock.json",
    "core.mjs",
    "core.d.mts",
    "cli.mjs",
    "fetch-page.mjs",
    "providers.mjs",
    "web-reader.mjs",
    "extension.mjs",
    "capture.mjs",
    "icon.png",
    "qr.mjs",
    "qr.d.mts",
    "app.mjs",
    "style.css",
    "index.html",
    "make-distribution.mjs",
  ]
  for (const name of (await readdir(resolve(root, "test"))).sort()) {
    if (/^[a-z0-9-]+\.test\.mjs$/.test(name)) files.push("test/" + name)
  }
  const archive = {}
  for (const name of files) {
    archive["cardport/" + name] = await file(name)
  }
  return zip(archive)
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const directory = process.argv[2]
    ? resolve(process.argv[2])
    : resolve(root, "dist")
  if (directory === root) throw new Error("Choose a separate output directory.")
  const assets = await buildAssets()
  const source = await sourceZip()
  const extension = await extensionZip(assets)
  await mkdir(directory, { recursive: true })
  await writeFile(resolve(directory, "index.html"), render(assets))
  await writeFile(resolve(directory, "cardport-source.zip"), source)
  await writeFile(resolve(directory, "cardport-extension.zip"), extension)
  console.log(
    "Wrote the single-file app, extension and source archives to " + directory
  )
}
