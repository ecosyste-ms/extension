import { service } from './api.js'
import { identify, viewedVersion } from './sites.js'
import { isPublic } from './visibility.js'

const api = service(browser.storage, browser.runtime.getManifest().version)
const tabs = new Map()

async function inspect(tab) {
  if (!/^https?:/.test(tab.url) || tab.incognito) return {}
  const target = identify(tab.url, await api.getSites())
  if (!target) return {}
  const visible = await isPublic(tab, target).catch(() => false)
  return { target, visible }
}

function current(tab) {
  const previous = tabs.get(tab.id)
  if (previous?.url === tab.url) return previous.result
  const result = inspect(tab)
  tabs.set(tab.id, { url: tab.url, result })
  result.catch(() => {
    if (tabs.get(tab.id)?.result === result) tabs.delete(tab.id)
  })
  return result
}

async function update(tab) {
  const result = current(tab)
  const { target, visible } = await result
  if (tabs.get(tab.id)?.result !== result) return
  await browser.action.setIcon({ tabId: tab.id, path: target ? 'ecosystems-mark.svg' : 'inactive.svg' })
  if (visible) await api.summary(target)
}

browser.tabs.onUpdated.addListener((id, change, tab) => {
  if (change.status === 'loading') tabs.delete(id)
  if (change.status === 'complete' || (change.url && tab.status === 'complete')) {
    update(tab).catch(console.warn)
  }
})
browser.tabs.onRemoved.addListener(id => tabs.delete(id))

browser.runtime.onMessage.addListener(async message => {
  if (message.release) return api.latestRelease(message.release.host, message.release.full_name)
  if (message.issues) return api.issues(message.issues)
  if (message.history) return api.history(message.history)
  if (message.advisories) return api.advisories(message.advisories)
  if (message.dependencies) return api.dependencies(message.dependencies)
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true })
  const { target, visible } = await current(tab)
  if (!target) return {}
  if (!visible && message.lookup !== JSON.stringify(target)) return { target }
  return { target, version: viewedVersion(tab.url, target.registry), summary: await api.summary(target) }
})
