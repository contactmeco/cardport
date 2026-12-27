# CardPort

Move your own links and contacts between apps. CardPort turns a public profile, copied links, an export or a QR image into CSV, vCard, JSON or HTML. Review the results and keep just the details you want. CardPort is free, open source and made by Contactme Limited.

[Download the app](https://github.com/contactmeco/cardport/releases/latest/download/cardport.html) · [Chrome and Edge extension](https://github.com/contactmeco/cardport/releases/latest/download/cardport-extension.zip) · [Source ZIP](https://github.com/contactmeco/cardport/releases/latest/download/cardport-source.zip)

## Import a public profile

Choose a page you own or have permission to export. Check the site's terms first. Some sites restrict automated reads. If you cannot use an automated reader, use an authorised export. CardPort does not sign in to another service, solve challenges or crawl a directory.

| Starting point | How to import | What leaves the device |
| --- | --- | --- |
| Saved file or copied buttons | Choose **Paste or upload**. | Nothing during conversion. |
| A page open on your desktop | Click the CardPort browser extension. | The extension makes no requests. The site has already loaded in your browser. |
| A public HTTPS URL | Run the [command line](#command-line) with `--url`. | The site receives the request and can see your IP address. |
| A URL and your own provider key | In the downloaded app choose **From a website** and select Firecrawl or Exa. | The selected provider receives the URL and key. It can charge your account. |

For Linktree, Popl, Blinq and HiHello pages, the HTML reader recognises common profile patterns, labelled buttons, social icons and contact links. It also understands headings, web links and public person metadata on ordinary sites. A source label describes the page the reader detected. It does not verify identity or affiliation. Review redirects, contact details and button labels. Page layouts vary and some services hide destinations behind interactive controls.

### Browser extension

1. Download and unzip [cardport-extension.zip](https://github.com/contactmeco/cardport/releases/latest/download/cardport-extension.zip).
2. Open `chrome://extensions` or `edge://extensions`. Enable **Developer mode**, choose **Load unpacked** and select the folder containing `manifest.json`.
3. Open the public version of your profile and wait for its links to appear. Click **CardPort** in the browser's extensions menu.
4. A new tab shows your selection. Remove unwanted links, then choose **Links CSV** for a spreadsheet or another format for the full card.

The extension uses [activeTab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab) and [scripting](https://developer.chrome.com/docs/extensions/reference/api/scripting) to read the page you click on. It has no persistent website permissions. It skips form inputs and hidden elements, but it cannot determine whether everything you see is public. Only use it on a public profile. It has no access to API keys in the downloaded app.

### Firecrawl or Exa

Open your own downloaded `cardport.html` as a local file. Select **From a website**, choose a provider, enter the public URL and your own API key, then press **Read with Firecrawl** or **Read with Exa**. The website and extension offer instructions instead of a key field. If your browser blocks a local-file request, use the CLI.

CardPort requests one page from [Firecrawl Scrape](https://docs.firecrawl.dev/api-reference/endpoint/scrape) or [Exa Contents](https://exa.ai/docs/reference/get-contents). The key goes directly to that service in an HTTP header. CardPort clears the input on submission and provider changes. It does not save keys, use Contact Me credentials, forward the page to Contact Me, or automatically retry a failed request. The selected service's terms, retention and usage charges apply. Keep private tokens out of URLs.

## Use it offline

1. [Download cardport.html](https://github.com/contactmeco/cardport/releases/latest/download/cardport.html). Open it in a modern browser with JavaScript enabled. You can disconnect first.
2. Paste links, copy a selection from a page you own, or choose one file. **Try an example** fills the box with sample data.
3. Review warnings, edit fields, untick unwanted links and reorder the rest. For a batch, open **Change card** to search and select records. Clear any contact details you want to omit.
4. Choose a format, preview the contents and download. Keep the original export until you have checked the result in the destination app. **Start over** clears the draft in this tab.

Local conversion works offline without an account, analytics or background lookups. The HTML parser reads text without running scripts or loading remote images.

## Moving a page or digital business card

For a Linktree or similar page, copy your own buttons into the empty paste box. If your browser supplies rich text, choose **Use the links behind the buttons**. You can also save a local HTML copy or paste a list from the page editor. A profile URL on its own imports **one link**.

For a Popl, Blinq or HiHello card, try your saved vCard, an exported contact file, a screenshot of one QR code, or a list of destination links. A QR image can encode a website address or a contact card. A website code gives you the address alone. When the destination is an old provider’s redirect, replace it with the final link before closing that account.

These services are independent of CardPort. File formats differ. Check the imported labels, addresses and order before relying on them.

### Example text

```text
Name: Sam Lee
Headline: Designer and illustrator
# Work
Portfolio | https://example.com/work
Book a call | https://example.com/book
# Writing
[Journal](https://example.org/journal)
```

### Input formats and limits

| Input | What to expect |
| --- | --- |
| Plain text | Web addresses, labels, Markdown links, headings and explicit contact fields. For predictable labels put each destination on a separate line. |
| CSV or TSV | A header like `label,url` or `title,url` gives one list of links. `name,url` gives separate contacts. Common contact-export columns and comma, tab or semicolon delimiters are supported. |
| vCard | Common text properties from vCard 3.0 and 4.0. One email and phone per card, preferring the marked value or the first. Addresses become a location. Photos, attachments and provider-specific fields may be lost. |
| JSON | A CardPort object, a card, an array of cards, or a list of links. Use CardPort JSON to preserve supported fields and link groups. |
| Saved HTML | Web links, headings, recognised profile buttons and public metadata. Relative links require an explicit source URL. Scripts and embedded frames are ignored. |
| QR image | Browser only. Choose or paste a PNG, JPEG or WebP up to 10 MiB and 40 megapixels. Crop to one clear code. |

Text and files must be UTF-8, at most 2 MiB per import, with up to 500 cards and 200 links per card. URLs are limited to 2,048 characters, bios to 4,000 and other fields to 256. Long text can be shortened, invalid fields skipped and duplicate URLs combined within each card. Inspect warnings for changes. An export can exceed the input size limit. Split large batches before importing them again.

### Outputs and privacy

- **Links CSV** contains one card’s ordered links with `order,heading,label,url` columns. No contact fields are included.
- **Contacts CSV** has one row per card, including numbered link columns. CSV fields that might be formulas get a leading apostrophe. Check how your spreadsheet handles phone numbers and labels.
- **vCard** creates a version 3.0 address book file. Other apps may ignore link groups or labels.
- **JSON** retains the supported card fields and link order.
- **Portable HTML** is a static, script-free page containing the selected cards. Opening a destination on the page visits that site.

Exported files are **unencrypted**. A published HTML file exposes all included fields. Only process data you have permission to move. Keep private files out of public folders. Review labels, addresses, query strings, fragments and personal details before sharing anything. Your browser, operating system or clipboard manager may retain downloads or copies after the tab closes.

To move one card’s links to Contact Me, select just that card and open **Move links to Contact Me** in the export step. Review the exact CSV. You can copy it for any compatible importer, or [start a Contact Me page](https://contactme.co/new) and add each address manually. No automatic transfer occurs. The link carries no imported data. The destination has its own limits and publishing steps.

## Command line

Use Node.js 18 or newer. The CLI and core converters have zero runtime dependencies and work directly from the extracted source folder.

```sh
node cli.mjs --help
node cli.mjs --to csv contacts.vcf > contacts.csv
node cli.mjs --from text --to html < profile.txt > profile.html
node cli.mjs --to links --card 2 contacts.json > links.csv
node cli.mjs --url https://example.org/profile --to links > profile-links.csv
```

Direct mode reads one public HTTPS page on port 443. It accepts up to two HTTPS redirects and 2 MiB of uncompressed UTF-8 HTML within ten seconds. It sends no cookies and executes no page scripts. A URL in a local file or pasted text remains a link. Only `--url` initiates a request.

For a provider, set `FIRECRAWL_API_KEY` or `EXA_API_KEY` in your process environment using your preferred secret manager. Keep keys out of command arguments, source files and shell history.

```sh
node cli.mjs --provider firecrawl --url https://example.org/profile --to links > profile-links.csv
node cli.mjs --provider exa --url https://example.org/profile --to json > profile.json
```

Use `--from auto|text|csv|vcf|json|html` and `--to json|csv|vcf|html|links`. Defaults are auto-detection and JSON. Omit the input file or supply `-` to read stdin. Use `--card N` to pick a card by its 1-based position. A batch needs an explicit selection for `--to links`. Output goes to stdout and warnings to stderr. Redirect to a new file so the shell does not overwrite your input.

## JavaScript

```js
import { parseImport, exportCards, exportLinks } from "./core.mjs"

const { cards, warnings } = parseImport("Portfolio | https://example.org/work")
if (warnings.length) console.warn(warnings)
if (cards.length) {
  const page = exportCards(cards, "html")
  const csv = exportLinks(cards[0])
}
```

The native JSON envelope is `{ "format": "cardport", "version": 1, "cards": [...] }`. A card has `name`, `headline`, `company`, `location`, `email`, `phone`, `bio` and an ordered `links` array. Each link has `label`, `href` and optional `heading`. See [core.d.mts](./core.d.mts) for types, constants and validation helpers. In a browser bundle, [qr.mjs](./qr.mjs) provides `await decodeQr(file)`, returning the decoded string for `parseImport`.

## Build and test

Run these commands in the extracted folder. Dependency installation requires network access or a populated npm cache.

```sh
npm ci --ignore-scripts
npm test
npm run build
```

Open `dist/index.html` directly. The source template needs the build step. The build packages the decoder and font, hashes the inline script and stylesheet, and creates `cardport-extension.zip` and `cardport-source.zip`. Serve all three files together for self-hosting. Use `npm run build -- path/to/output` to choose a different directory. The hosted app’s **Download local app** button saves the same page as `cardport.html`. The specific `/cardport` mount expects a companion importer at the same site’s `/switch` path.

For a quick browser check, disconnect, open the built file, try the example, untick a link and export each format. Verify the excluded link is absent and only the links CSV omits all card fields. Try a saved QR image and a two-contact CSV. The app should make no HTTP requests during import, review or export.

## Licence

[MIT](./LICENSE) © 2026 Contactme Limited. The standalone HTML also contains [jsQR](https://github.com/cozmo/jsQR) under Apache-2.0 and the Latin [Archivo](https://github.com/Omnibus-Type/Archivo) variable font under OFL-1.1. Their licence texts are available inside the app under **Licences**.
