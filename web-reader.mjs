import { capturePage } from "./capture.mjs"
import { parseImport, profileProvider } from "./core.mjs"
import { importProfile, profileUrl, providers } from "./providers.mjs"

const byId = (id) => document.getElementById(id)
const local = location.protocol === "file:"
const extension = location.protocol === "chrome-extension:"
const releases =
  "https://github.com/contactmeco/cardport/releases/latest/download/"

export function setupWebReader({ importResult, reportImport }) {
  const paste = byId("paste-mode")
  const web = byId("web-mode")
  const choices = [...document.querySelectorAll("[data-reader]")]
  const providerForm = byId("api-reader")
  if (local) {
    // Only the downloaded app can ask for a key. The website and the
    // extension have no key input and never call the provider endpoints.
    providerForm.append(byId("api-fields").content.cloneNode(true))
    byId("extension").href = releases + "cardport-extension.zip"
  }
  byId("api-fields").remove()
  byId("extension-install").hidden = extension
  byId("download-provider").href = extension
    ? releases + "cardport.html"
    : byId("offline").href
  const address = byId("page-url")
  const key = byId("api-key")
  const submit = byId("read-page")
  let reader = "tab"
  let busy = false

  function clearKey() {
    if (key) key.value = ""
  }
  function showWeb(enabled) {
    if (busy) return
    clearKey()
    paste.setAttribute("aria-pressed", String(!enabled))
    web.setAttribute("aria-pressed", String(enabled))
    byId("paste-panel").hidden = enabled
    byId("web-panel").hidden = !enabled
    byId("import-status").textContent = ""
    if (enabled && address && !address.value) {
      address.value = profileUrl(byId("input").value)
      address.oninput()
    }
  }
  function select(id) {
    if (busy) return
    clearKey()
    reader = id
    const profile = providers[id]
    for (const button of choices)
      button.setAttribute("aria-pressed", String(id === button.dataset.reader))
    byId("browser-read").hidden = !!profile
    byId("provider-read").hidden = !profile
    byId("import-status").textContent = ""
    byId("local-setup").hidden = local
    providerForm.hidden = !local
    const flag = profile ? " --provider " + id : ""
    byId("cli-example").textContent =
      "node cli.mjs" +
      flag +
      " --url https://example.org/profile --to links > links.csv"
    byId("cli-env").textContent = profile
      ? "Set " +
        profile.variable +
        " in your environment first. The provider receives the URL and may charge for the request."
      : "This reads one public HTTPS page directly. It doesn’t run the page’s scripts."
    if (!profile) return
    for (const field of document.querySelectorAll("[data-service]"))
      field.textContent = profile.name
    if (local) {
      byId("get-key").href =
        id === "firecrawl"
          ? "https://www.firecrawl.dev/app/api-keys"
          : "https://dashboard.exa.ai/api-keys"
      submit.textContent = "Read with " + profile.name
    }
  }

  paste.onclick = () => showWeb(false)
  web.onclick = () => showWeb(true)
  byId("open-web").onclick = () => {
    showWeb(true)
    web.focus()
  }
  for (const button of choices)
    button.onclick = () => select(button.dataset.reader)

  if (local) {
    window.addEventListener("pagehide", clearKey)
    address.oninput = () => {
      const url = profileUrl(address.value)
      byId("page-host").textContent = url ? profileProvider(url) : ""
    }
    submit.onclick = async () => {
      if (busy || !Object.hasOwn(providers, reader)) return
      const url = profileUrl(address.value)
      if (!url || !key.value.trim()) {
        const error = url
          ? "Enter your API key."
          : "Enter a public HTTPS address without credentials."
        reportImport(error)
        ;(url ? key : address).focus()
        return
      }
      const name = providers[reader].name
      busy = true
      const controls = [paste, web, ...choices, address, key, submit]
      controls.forEach((button) => (button.disabled = true))
      byId("import-status").textContent = ""
      submit.textContent = "Reading with " + name + "…"
      try {
        const result = importProfile(reader, url, key.value)
        clearKey()
        importResult(await result, name)
      } catch (error) {
        reportImport(error.message)
      } finally {
        clearKey()
        busy = false
        controls.forEach((button) => (button.disabled = false))
        submit.textContent = "Read with " + name
      }
    }
  }
  select("tab")
  if (location.hash === "#website") showWeb(true)
  if (extension) readActiveTab(importResult, reportImport)
  return () => {
    if (address) {
      address.value = ""
      address.oninput()
    }
    select("tab")
    showWeb(false)
  }
}

async function readActiveTab(importResult, reportImport) {
  const match = /^#read=(\d+)$/.exec(location.hash)
  history.replaceState(null, "", location.pathname)
  byId("local").textContent = "Browser extension"
  if (!match)
    return reportImport(
      "Open your public profile and click the CardPort extension there."
    )
  try {
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId: Number(match[1]) },
      func: capturePage,
    })
    const page = frame?.result
    if (!page?.html)
      return reportImport(
        page?.error || "No public links were visible. Try a saved file."
      )
    const result = parseImport(page.html, "html", { sourceUrl: page.sourceUrl })
    if (page.truncated)
      result.warnings.push(
        "This page was large. Check the selection for missing links."
      )
    importResult(result, "Open tab")
  } catch {
    reportImport(
      "Couldn’t read this tab. Open the public page and click CardPort again, or choose a saved HTML file."
    )
  }
}
