// Only an explicit toolbar click grants temporary access to a tab. The new
// review tab receives a tab number, never the profile or its URL.
chrome.action.onClicked.addListener((tab) => {
  const target =
    Number.isInteger(tab.id) && /^https?:\/\//.test(tab.url ?? "")
      ? "#read=" + tab.id
      : "#unsupported"
  chrome.tabs.create({ url: chrome.runtime.getURL("index.html") + target })
})
