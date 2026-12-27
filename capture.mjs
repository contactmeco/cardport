// Chrome injects just this function into the active tab. Build a new fragment
// from public fields instead of passing the document or application state on.
export function capturePage() {
  const unsupported = { error: 'Open a public profile you own, then try again.' }
  try {
    const privatePath = /(?:^|\/)(?:admin|dashboard|editor|edit|manage|accounts?|settings|billing|private|inbox|auth|login|sign-in|signin|logout|password|preview)(?:[/.?#-]|$)/i
    const privateKey = /(?:^|[?&])(?:(?:access[-_]?|refresh[-_]?)?token|auth(?:orization)?|session(?:id)?|password|(?:client[-_]?)?secret|api[_-]?key|jwt|csrf|edit|preview)$/i
    function publicUrl(url) {
      if (!/^https?:$/.test(url.protocol) || url.username || url.password) return false
      const fragment = url.hash.replace(/^#!?/, '')
      const keys = [...url.searchParams.keys(), ...new URLSearchParams(fragment).keys()]
      return !keys.some(key => privateKey.test(key)) &&
        !/^(?:admin|dashboard|editor|accounts?|auth|inbox)\./i.test(url.hostname) &&
        !privatePath.test(decodeURIComponent(url.pathname)) &&
        !privatePath.test(fragment) && !privatePath.test(url.searchParams.get('mode') || '')
    }

    const page = new URL(location.href)
    if (!publicUrl(page) || !document.body || document.body.isContentEditable) return unsupported
    const sourceUrl = page.origin + page.pathname
    if (sourceUrl.length > 2048) return unsupported

    const ignored = [
      'input, textarea, select, form, dialog, menu, script, style, template, noscript, iframe, object, canvas',
      '[hidden], [inert], [aria-hidden="true" i], [disabled], [aria-disabled="true" i]',
      '[contenteditable]:not([contenteditable="false" i]), details:not([open])',
      '[role="dialog"], [role="alertdialog"], [role="menu"], [role="toolbar"], [role="textbox"]',
      '[aria-haspopup], [role="menuitem"], .sr-only, .visually-hidden, .screen-reader-only',
    ].join(', ')
    function hidden(node) {
      if (node.matches(ignored)) return true
      const style = getComputedStyle(node)
      return style.display === 'none' || style.visibility !== 'visible' ||
        style.contentVisibility === 'hidden' || style.opacity === '0' ||
        style.clipPath === 'inset(50%)' || style.clip === 'rect(0px, 0px, 0px, 0px)'
    }
    function visible(node) {
      for (let el = node; el; el = el.parentElement) if (hidden(el)) return false
      // A rendered link below the fold is still part of the profile.
      return [...node.getClientRects()].some(rect => rect.width > 0 && rect.height > 0)
    }

    let truncated = false
    function clean(value, limit = 256) {
      const text = (value || '').replace(/\s+/g, ' ').trim()
      if (text.length <= limit) return text
      truncated = true
      return text.slice(0, limit).replace(/[\ud800-\udbff]$/, '')
    }
    function label(node) {
      let text = ''
      let icon = ''
      function read(el, depth) {
        for (const child of el.childNodes) {
          if (text.length > 512 || depth > 32) { truncated = true; break }
          if (child.nodeType === 3) text += child.nodeValue
          else if (child.nodeType === 1 && !hidden(child)) {
            if (child.matches('img, svg, [role="img"]')) {
              icon ||= child.getAttribute('alt') || child.getAttribute('aria-label') ||
                child.querySelector('title')?.textContent
            } else if (child.matches('br')) text += ' '
            else if (!child.matches('button, [role="button"]')) read(child, depth + 1)
          }
        }
      }
      read(node, 0)
      return clean(text) || clean(node.getAttribute('aria-label')) || clean(node.getAttribute('title')) || clean(icon)
    }

    function destination(raw) {
      if (!raw || raw.startsWith('#') || raw.startsWith('///') || /[\\<>\u0000-\u001f\u007f]/.test(raw)) return ''
      if (raw.length > 2048) { truncated = true; return '' }
      try {
        if (/^(mailto|tel):/i.test(raw)) {
          const value = decodeURIComponent(raw.split('?', 1)[0])
          if (/[\u0000-\u001f\u007f]/.test(value)) return ''
          if (/^mailto:[^\s@?&#,;:]+@[^\s@?&#,;:]+$/i.test(value) || /^tel:\+?[\d. ()-]+(?:;ext=\d+)?$/i.test(value)) {
            return raw.split('?', 1)[0]
          }
          return ''
        }
        const url = new URL(raw, sourceUrl)
        if (!publicUrl(url) || url.href.length > 2048 || url.href === sourceUrl || url.href === page.href) return ''
        if (url.searchParams.has('text') && !url.searchParams.has('phone') && /^\/(?:send\/?)?$/.test(url.pathname)) return ''
        if (/(?:^|\/)(?:share|sharing|sharer(?:\.php)?|shareArticle|intent)(?:\/|$)|\.vc(?:f|ard)$/i.test(url.pathname)) return ''
        return url.href
      } catch {
        return ''
      }
    }

    const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;').replaceAll('"', '&quot;')
    const parts = []
    const encoder = new TextEncoder()
    let bytes = 0
    function append(html) {
      bytes += encoder.encode(html).length
      if (bytes >= 2 * 1024 * 1024) { truncated = true; return false }
      parts.push(html)
      return true
    }

    const title = clean(document.title)
    const privateTitle = /^(?:dashboard|admin|edit (?:your |my )?(?:card|profile|page)|account settings|sign in|log in)\b/i
    if (privateTitle.test(title)) return unsupported
    if (title) append('<title>' + escape(title) + '</title>')
    const fields = new Set(['og:title', 'og:description', 'description', 'twitter:title',
      'twitter:description', 'profile:first_name', 'profile:last_name'])
    let metadata = false
    for (const meta of document.head.querySelectorAll('meta[property], meta[name]')) {
      const key = (meta.getAttribute('property') || meta.getAttribute('name') || '').toLowerCase()
      if (!fields.has(key)) continue
      const value = clean(meta.getAttribute('content'), key.endsWith('description') ? 4000 : 256)
      if (!value) continue
      fields.delete(key)
      metadata = true
      append('<meta property="' + key + '" content="' + escape(value) + '">')
    }

    const identity = 'h1, [role="heading"][aria-level="1"], .p-name, .profile-name, .profile-title, ' +
      '.card-title, .display-name, [itemprop="name"]'
    const navigation = 'nav, aside, footer, [role="navigation"], [role="contentinfo"]'
    const targets = 'a[href], :is(button, a, [role="link"], [role="button"]):is([data-href], [data-url], [data-link-url])'
    const controls = /^(?:share|copy link|report|privacy|terms|cookies?|log in|log out|sign up|save contact|add to contacts|edit profile|menu)\b/i
    let linked = false
    let named = false
    let inspected = 0
    for (const node of document.body.querySelectorAll(identity + ', h2, h3, h4, h5, h6, ' + targets)) {
      if (++inspected > 4096) { truncated = true; break }
      if (!visible(node)) continue
      const text = label(node)
      if (node.matches(targets)) {
        if (controls.test(text) || controls.test(node.getAttribute('aria-label') || '') ||
            controls.test(node.getAttribute('title') || '')) continue
        const anchor = node.getAttribute('href')
        const raw = anchor || node.getAttribute('data-href') || node.getAttribute('data-url') || node.getAttribute('data-link-url')
        const href = destination(raw?.trim())
        if (!href) continue
        const inNav = node.closest(navigation) && !/^(mailto|tel):/i.test(href)
        if (inNav && !node.getAttribute('aria-label') && !node.querySelector('img, svg, [role="img"]')) continue

        // Preserve just enough context for the shared reader to distinguish
        // provider buttons, social icons and ordinary links before deduplication.
        const attr = anchor ? 'href' : 'data-url'
        const link = '<a ' + attr + '="' + escape(href) + '">' + escape(text) + '</a>'
        if (!append(inNav ? '<footer>' + link + '</footer>' : link)) break
        linked = true
      } else if (text && !node.closest(navigation)) {
        if (node.matches(identity)) {
          if (privateTitle.test(text)) return unsupported
          if (named || node.closest('[itemtype$="/Organization"]')) continue
          if (!append('<h1>' + escape(text) + '</h1>')) break
          named = true
        } else if (!node.closest('a, button') && !append('<h2>' + escape(text) + '</h2>')) break
      }
    }
    if (!linked && !named && !title && !metadata) {
      return { error: 'No visible profile details or links found. Try a public profile or import a file.' }
    }
    const result = { html: parts.join(''), sourceUrl }
    if (truncated) result.truncated = true
    return result
  } catch {
    return unsupported
  }
}
