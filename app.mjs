import {
  LIMITS,
  parseImport,
  exportLinks,
  exportCards,
  normalizeEmail,
  normalizePhone,
  normalizeUrl,
} from "./core.mjs"
import { decodeQr, QR_ACCEPT } from "./qr.mjs"
import { setupWebReader } from "./web-reader.mjs"

const byId = (id) => document.getElementById(id)
const el = (tag, text = "") => {
  const node = document.createElement(tag)
  node.textContent = text
  return node
}
const steps = ["start", "review", "export"]

function show(id) {
  steps.forEach((name, i) => {
    byId(name).hidden = name !== id
    const marker = byId("steps").children[i]
    if (name === id) marker.setAttribute("aria-current", "step")
    else marker.removeAttribute("aria-current")
  })
  byId(id).querySelector("h1").focus({ preventScroll: true })
  window.scrollTo(0, 0)
}

if (
  location.protocol === "file:" ||
  location.protocol === "chrome-extension:"
) {
  byId("offline").hidden = true
  byId("local").hidden = false
  const source = byId("source")
  source.href = "https://github.com/contactmeco/cardport"
  source.removeAttribute("download")
  source.target = "_blank"
  source.rel = "noopener noreferrer"
  source.textContent = "GitHub"
} else if (/^\/cardport(?:\/(?:index\.html)?)?$/.test(location.pathname)) {
  // This mount pairs the tool with a same-site importer. Never put a draft,
  // contact, tracking parameter or fragment in the destination address.
  byId("source").href = "/cardport/cardport-source.zip"
  byId("offline").href = "/cardport/index.html"
  byId("extension").href = "/cardport/cardport-extension.zip"
  byId("switch").href = "/switch"
  byId("handoff-help").textContent =
    "Paste the CSV on the next page. Nothing is sent automatically."
}

function showInfo(help) {
  byId("info-title").textContent = help ? "How it works" : "Licences"
  byId("help").hidden = !help
  byId("notices").hidden = help
  byId("info").showModal()
  byId("info").scrollTop = 0
}
byId("about").onclick = () => showInfo(true)
byId("license").onclick = () => showInfo(false)
byId("close").onclick = () => byId("info").close()

const input = byId("input")
const status = byId("import-status")
const choose = byId("choose")
const picker = byId("picker")
let richPaste
let drafts = []
let current = 0
let selected = []

function plural(n, word) {
  return n + " " + word + (n === 1 ? "" : "s")
}

function forgetPaste() {
  richPaste = undefined
  byId("clipboard").hidden = true
  byId("clipboard-message").textContent = ""
  status.textContent = ""
}

function reportImport(message) {
  status.textContent = message
  status.scrollIntoView({ block: "nearest" })
}

function importResult({ cards, warnings, source }, method) {
  const notes = [...new Set(warnings)].join(" ")
  if (!cards.length) {
    reportImport(
      notes || "No links or contacts found. Check the format and try again."
    )
    return
  }
  forgetPaste()
  input.value = ""
  const origin = byId("origin")
  origin.hidden = !source
  origin.textContent = source
    ? [source.provider, source.url, method].filter(Boolean).join(" · ")
    : ""
  drafts = cards.map((card) => ({
    ...card,
    keep: true,
    links: card.links.map((link) => ({ ...link, keep: true })),
  }))
  byId("warnings").textContent = notes
  byId("batch").hidden = cards.length === 1
  buildCardList()
  edit(0)
  show("review")
}

input.oninput = forgetPaste
byId("example").onclick = () => {
  if (input.value.trim()) {
    reportImport("Clear the text box first to try the example.")
    return
  }
  forgetPaste()
  input.value = [
    "Name: Sam Lee",
    "Headline: Designer and illustrator",
    "# Work",
    "Portfolio | https://example.com/work",
    "Book a call | https://example.com/book",
    "# Writing",
    "Read my journal | https://example.org/journal",
  ].join("\n")
  input.focus()
}

byId("review-text").onclick = () => {
  if (!input.value.trim()) {
    input.focus()
    return reportImport(
      "Paste some links or contact details, or choose a file."
    )
  }
  importResult(parseImport(input.value))
}

// Read only a paste action directed at the import box. Never query the
// clipboard. Offer rich links separately instead of silently trusting them.
input.onpaste = (event) => {
  const clipboard = event.clipboardData
  if (!clipboard) return
  if (clipboard.files.length) {
    event.preventDefault()
    readFile(clipboard.files)
    return
  }
  if (input.selectionEnd - input.selectionStart !== input.value.length) return
  const html = clipboard.getData("text/html")
  if (!/<a\s/i.test(html)) return
  const rich = parseImport(html, "html")
  const n = rich.cards.reduce((sum, card) => sum + card.links.length, 0)
  if (n) {
    event.preventDefault()
    forgetPaste()
    input.value = clipboard.getData("text/plain")
    richPaste = rich
    byId("clipboard-message").textContent =
      "This paste also includes " +
      plural(n, "link") +
      " behind the visible text."
    byId("clipboard").hidden = false
  }
}
byId("use-buttons").onclick = () => importResult(richPaste)

picker.accept = ".csv,.tsv,.vcf,.vcard,.json,.html,.htm,.txt," + QR_ACCEPT
choose.onclick = () => picker.click()
picker.onchange = () => {
  readFile(picker.files)
  picker.value = ""
}
document.addEventListener("dragover", (event) => {
  if (!event.dataTransfer.types.includes("Files")) return
  event.preventDefault()
  if (!byId("start").hidden && !byId("paste-panel").hidden)
    choose.classList.add("drag")
})
document.addEventListener("dragleave", (event) => {
  if (!event.relatedTarget) choose.classList.remove("drag")
})
document.addEventListener("drop", (event) => {
  choose.classList.remove("drag")
  if (!event.dataTransfer.files.length) return
  event.preventDefault()
  if (!byId("start").hidden && !byId("paste-panel").hidden)
    readFile(event.dataTransfer.files)
})

async function readFile(files) {
  if (choose.disabled || !files.length) return
  if (files.length > 1) return reportImport("Choose one file at a time.")
  const file = files[0]
  const extension = file.name.split(".").pop().toLowerCase()
  const image =
    file.type.startsWith("image/") || /^(?:png|jpe?g|webp)$/.test(extension)
  const formats = {
    csv: "csv",
    tsv: "csv",
    vcf: "vcf",
    vcard: "vcf",
    json: "json",
    html: "html",
    htm: "html",
    txt: "auto",
  }
  if (!image && !Object.hasOwn(formats, extension)) {
    return reportImport(
      "Choose a CSV, vCard, JSON, HTML or TXT file, or an image of a QR code."
    )
  }
  if (!image && file.size > LIMITS.bytes) {
    return reportImport(
      "Choose a file up to 2 MB. Split larger lists into smaller files."
    )
  }
  const controls = [
    choose,
    byId("web-mode"),
    byId("open-web"),
    input,
    byId("example"),
    byId("review-text"),
    byId("use-buttons"),
  ]
  controls.forEach((node) => (node.disabled = true))
  status.textContent = image ? "Reading the QR code…" : "Reading the file…"
  try {
    if (image) {
      const qr = await decodeQr(file)
      const result = parseImport(qr)
      if (!result.cards.length)
        return reportImport(
          "This code has no supported link or contact. Try a website QR code or a vCard."
        )
      importResult(result)
    } else {
      const raw = new TextDecoder("utf-8", { fatal: true }).decode(
        await file.arrayBuffer()
      )
      importResult(parseImport(raw, formats[extension]))
    }
  } catch (error) {
    reportImport(
      image
        ? error.message
        : "Couldn’t read that file. Try saving it as UTF-8 text."
    )
  } finally {
    controls.forEach((node) => (node.disabled = false))
  }
}

const fields = {
  name: "Name",
  headline: "Headline",
  company: "Company",
  location: "Location",
  email: "Email",
  phone: "Phone",
  bio: "Bio",
}
const cardList = byId("cards")
const findCard = byId("find-card")
const chooser = byId("card-chooser")
const links = byId("links")

function cardName(index) {
  const card = drafts[index]
  return (
    index +
    1 +
    ". " +
    (card.name.trim() ||
      card.company.trim() ||
      card.email.trim() ||
      "Untitled card")
  )
}

function buildCardList() {
  chooser.open = false
  findCard.value = ""
  byId("no-cards").hidden = true
  if (drafts.length === 1) return
  const rows = drafts.map((card, index) => {
    const row = el("div")
    const include = el("input")
    include.type = "checkbox"
    include.checked = true
    include.setAttribute("aria-label", "Include card " + (index + 1))
    include.onchange = () => {
      card.keep = include.checked
      if (index === current) byId("include-card").checked = card.keep
      summarize()
    }
    const button = el("button", cardName(index))
    button.type = "button"
    button.onclick = () => {
      chooser.open = false
      findCard.value = ""
      findCard.oninput()
      edit(index)
      byId("current-card").focus()
    }
    const label = el("label")
    label.append(include)
    row.append(label, button)
    return row
  })
  cardList.replaceChildren(...rows)
}

findCard.oninput = () => {
  const query = findCard.value.trim().toLowerCase()
  let found = false
  drafts.forEach((card, index) => {
    const terms = [cardName(index), card.company, card.email]
      .join(" ")
      .toLowerCase()
    const match = terms.includes(query)
    if (match) found = true
    cardList.children[index].hidden = !match
  })
  byId("no-cards").hidden = found
}

function nameCurrentCard() {
  if (drafts.length === 1) return
  const name = cardName(current)
  byId("current-card").textContent = "Editing " + name + " · Change card"
  cardList.children[current].querySelector("button").textContent = name
}

function summarize() {
  let included = 0
  let count = 0
  for (const card of drafts) {
    if (!card.keep) continue
    included++
    for (const link of card.links) if (link.keep) count++
  }
  byId("summary").textContent =
    plural(included, "card") + " and " + plural(count, "link") + " selected"
  byId("continue").disabled = !included
  byId("invalid").textContent = ""
}

function edit(index) {
  current = index
  const card = drafts[current]
  nameCurrentCard()
  byId("details").open =
    window.innerWidth > 920 || Object.keys(fields).some((key) => card[key])
  byId("include-card").checked = card.keep
  const rows = []
  for (const [key, text] of Object.entries(fields)) {
    const label = el("label", text)
    const field = el(key === "bio" ? "textarea" : "input")
    if (key === "bio") {
      field.rows = 3
      label.className = "wide"
    }
    if (key === "email" || key === "phone") {
      field.inputMode = key === "phone" ? "tel" : "email"
      field.autocapitalize = "none"
    }
    field.id = "edit-" + key
    field.spellcheck = false
    field.autocomplete = "off"
    field.maxLength = key === "bio" ? LIMITS.bio : LIMITS.text
    field.value = card[key]
    field.oninput = () => {
      card[key] = field.value
      nameCurrentCard()
      byId("invalid").textContent = ""
    }
    label.append(field)
    rows.push(label)
  }
  byId("fields").replaceChildren(...rows)
  renderLinks()
  summarize()
}

function renderLinks() {
  const list = drafts[current].links
  byId("no-links").hidden = list.length > 0
  byId("bulk-links").hidden = list.length < 4
  byId("add").disabled = list.length >= LIMITS.links
  const rows = list.map((link, index) => {
    const row = byId("link-template").content.firstElementChild.cloneNode(true)
    row.querySelector("span").textContent = "Keep link " + (index + 1)
    row.setAttribute("role", "group")
    row.setAttribute("aria-label", "Link " + (index + 1))
    const include = row.querySelector(".include")
    include.checked = link.keep
    include.onchange = () => {
      link.keep = include.checked
      summarize()
    }
    for (const key of ["label", "href", "heading"]) {
      const field = row.querySelector("." + key)
      field.maxLength = key === "href" ? LIMITS.href : LIMITS.text
      field.value = link[key] ?? ""
      field.spellcheck = false
      field.oninput = () => {
        link[key] = field.value
        byId("invalid").textContent = ""
      }
    }
    for (const [selector, target] of [
      [".move-up", index - 1],
      [".move-down", index + 1],
    ]) {
      const move = row.querySelector(selector)
      move.disabled = target < 0 || target >= list.length
      move.setAttribute(
        "aria-label",
        "Move link " + (index + 1) + (target < index ? " up" : " down")
      )
      move.onclick = () => {
        list.splice(index, 1)
        list.splice(target, 0, link)
        renderLinks()
        const next = links.children[target]
        const again = next.querySelector(selector)
        if (again.disabled) next.querySelector(".include").focus()
        else again.focus()
      }
    }
    return row
  })
  links.replaceChildren(...rows)
}

function selectLinks(keep) {
  for (const link of drafts[current].links) link.keep = keep
  renderLinks()
  summarize()
}
byId("include-links").onclick = () => selectLinks(true)
byId("exclude-links").onclick = () => selectLinks(false)
byId("include-card").onchange = (event) => {
  drafts[current].keep = event.target.checked
  cardList.children[current].querySelector("input").checked =
    event.target.checked
  summarize()
}
function selectCards(keep) {
  for (const card of drafts) card.keep = keep
  for (const box of cardList.querySelectorAll("input")) box.checked = keep
  byId("include-card").checked = keep
  summarize()
}
byId("all").onclick = () => selectCards(true)
byId("none").onclick = () => selectCards(false)
byId("add").onclick = () => {
  drafts[current].links.push({ label: "", href: "", keep: true })
  renderLinks()
  links.lastElementChild.querySelector(".label").focus()
  summarize()
}

function invalid(index, selector, message) {
  if (index !== current) edit(index)
  const field = document.querySelector(selector)
  if (byId("details").contains(field)) byId("details").open = true
  field.focus()
  field.scrollIntoView({ block: "center" })
  byId("invalid").textContent = message
}

byId("continue").onclick = () => {
  selected = []
  for (const [index, draft] of drafts.entries()) {
    if (!draft.keep) continue
    if (draft.email.trim() && !normalizeEmail(draft.email)) {
      return invalid(
        index,
        "#edit-email",
        "Correct the email or clear that field."
      )
    }
    if (draft.phone.trim() && !normalizePhone(draft.phone)) {
      return invalid(
        index,
        "#edit-phone",
        "Correct the phone number or clear that field."
      )
    }
    const kept = []
    const seen = new Set()
    for (const [i, link] of draft.links.entries()) {
      if (!link.keep) continue
      const selector = "#links > :nth-child(" + (i + 1) + ") .href"
      const url = normalizeUrl(link.href)
      if (!url)
        return invalid(
          index,
          selector,
          "Enter an HTTP or HTTPS address, or untick this link."
        )
      if (seen.has(url))
        return invalid(
          index,
          selector,
          "Duplicate address. Edit or untick this link."
        )
      seen.add(url)
      kept.push({ label: link.label, heading: link.heading, href: url })
    }
    if (!kept.length && !Object.keys(fields).some((key) => draft[key].trim())) {
      return invalid(
        index,
        "#edit-name",
        "Add a detail or keep a link on this card."
      )
    }
    selected.push({ ...draft, links: kept })
  }
  offerExports()
  show("export")
}

const outputs = {
  links: [
    "Links CSV",
    "One row per link, with order, group and label. Select one card with links.",
    "links.csv",
    "text/csv",
  ],
  csv: [
    "Contacts CSV",
    "One row per card, with extra columns for links.",
    "contacts.csv",
    "text/csv",
  ],
  vcf: [
    "vCard",
    "A .vcf file for your address book. Some apps skip link labels and groups.",
    "contacts.vcf",
    "text/vcard",
  ],
  json: [
    "JSON",
    "A CardPort backup with all selected fields and link groups.",
    "cards.json",
    "application/json",
  ],
  html: [
    "Portable HTML",
    "A single web page you can open offline or host yourself.",
    "cards.html",
    "text/html",
  ],
}
let output = ""

function offerExports() {
  const csv =
    selected.length === 1 && selected[0].links.length
      ? exportLinks(selected[0])
      : ""
  const containsDetails = selected.some((card) =>
    Object.keys(fields).some((key) => card[key].trim())
  )
  const preferred = csv && !containsDetails ? "links" : "csv"
  const choices = []
  for (const [id, [title, description]] of Object.entries(outputs)) {
    const label = el("label")
    label.className = "option"
    const option = el("input")
    option.type = "radio"
    option.value = id
    option.name = "format"
    option.checked = id === preferred
    option.disabled = id === "links" && !csv
    option.onchange = () => prepareExport(id)
    const text = el("span")
    const detail = el("span", description)
    detail.className = "hint"
    text.append(el("strong", title), detail)
    label.append(option, text)
    choices.push(label)
  }
  byId("formats-list").replaceChildren(...choices)
  byId("handoff").hidden = !csv
  byId("handoff").open = false
  byId("public-links").value = csv
  byId("copy-status").textContent = ""
  byId("preview").open = false
  prepareExport(preferred)
}

function prepareExport(id) {
  const [, , name, type] = outputs[id]
  const n = selected.reduce((sum, card) => sum + card.links.length, 0)
  const linkCount = plural(n, "link")
  byId("result").textContent =
    id === "links"
      ? linkCount + " only"
      : plural(selected.length, "card") + " with " + linkCount
  byId("risk").textContent =
    id === "links"
      ? "This file omits card details. Check labels and URLs for private information before sharing."
      : "Anyone with this file can read the contact details it contains." +
        (id === "html"
          ? " Publishing the page makes those details public."
          : " Keep it private.")
  output = id === "links" ? exportLinks(selected[0]) : exportCards(selected, id)
  byId("contents").value = output
  byId("download-status").textContent = ""
  const button = byId("download")
  button.querySelector("span").textContent = "Download " + name
  button.onclick = () => {
    const file = new Blob([output], { type: type + ";charset=utf-8" })
    const url = URL.createObjectURL(file)
    const anchor = document.createElement("a")
    anchor.href = url
    anchor.download = name
    document.body.append(anchor)
    anchor.click()
    anchor.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    byId("download-status").textContent =
      "Download requested. Check your browser’s downloads."
  }
}

byId("copy").onclick = async () => {
  const area = byId("public-links")
  const status = byId("copy-status")
  try {
    await navigator.clipboard.writeText(area.value)
    status.textContent = "Links copied. No card fields were included."
  } catch {
    area.focus()
    area.select()
    status.textContent = "Use your device’s Copy command on the selected links."
  }
}

byId("back").onclick = () => show("review")
for (const button of document.querySelectorAll(".reset")) {
  button.onclick = () => byId("reset").showModal()
}
byId("cancel").onclick = () => byId("reset").close()
byId("clear").onclick = () => {
  byId("reset").close()
  drafts = []
  current = 0
  selected = []
  output = ""
  forgetPaste()
  for (const field of [
    input,
    findCard,
    byId("contents"),
    byId("public-links"),
    picker,
  ])
    field.value = ""
  for (const container of [
    links,
    cardList,
    byId("fields"),
    byId("formats-list"),
    byId("current-card"),
  ]) {
    container.replaceChildren()
  }
  byId("invalid").textContent = ""
  byId("warnings").textContent = ""
  byId("origin").textContent = ""
  resetReader()
  show("start")
}

const resetReader = setupWebReader({ importResult, reportImport })
