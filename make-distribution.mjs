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

export async function buildPage() {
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
  const values = {
    JS: script,
    CSS: css,
    JS_HASH: sha(script),
    CSS_HASH: sha(css),
    LICENSES: licences,
  }
  return (await text("index.html")).replace(
    /__([A-Z_]+)__/g,
    (_, key) => values[key]
  )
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
  return zipSync(archive, { level: 9, mtime: new Date(2000, 0, 1) })
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const directory = process.argv[2]
    ? resolve(process.argv[2])
    : resolve(root, "dist")
  if (directory === root) throw new Error("Choose a separate output directory.")
  const html = await buildPage()
  const zip = await sourceZip()
  await mkdir(directory, { recursive: true })
  await writeFile(resolve(directory, "index.html"), html)
  await writeFile(resolve(directory, "cardport-source.zip"), zip)
  console.log("Wrote index.html and cardport-source.zip to " + directory)
}
