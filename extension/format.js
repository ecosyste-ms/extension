const platforms = new Map([
  ['opencollective.com', ['Open Collective', 'opencollective']],
  ['patreon.com', ['Patreon', 'patreon']],
  ['ko-fi.com', ['Ko-fi']],
  ['liberapay.com', ['Liberapay']],
  ['buymeacoffee.com', ['Buy Me a Coffee']],
  ['tidelift.com', ['Tidelift']],
  ['polar.sh', ['Polar']],
])

export function fundingLinks(records) {
  const links = new Map()
  for (const record of records) {
    for (const href of record?.funding_links ?? []) {
      if (!URL.canParse(href)) continue
      const url = new URL(href)
      if (url.protocol !== 'https:' || url.username || url.password) continue
      const host = url.host.replace(/^www\./, '')
      const github = host === 'github.com' && url.pathname.startsWith('/sponsors/')
      const [label, icon] = github ? ['GitHub Sponsors', 'githubsponsors'] : platforms.get(host) ?? [host]
      const key = host + url.pathname.replace(/\/$/, '') + url.search + url.hash
      if (!links.has(key)) links.set(key, { href, label, icon })
    }
  }
  return [...links.values()]
}

export function displayLicense(value, shown) {
  const license = value?.trim()
  if (!license || /^(other|noassertion|unknown)$/i.test(license)) return
  if (license.toLowerCase() === shown?.toLowerCase()) return
  return license
}

export function downloadsLabel(period) {
  if (!period || period === 'total') return 'Downloads'
  return 'Downloads ' + period.replace(/[-_]+/g, ' ')
}

export function shortVersion(value) {
  const text = String(value)
  return text.length > 23 ? text.slice(0, 15) + '…' + text.slice(-7) : text
}

export function ranking(rank) {
  if (!Number.isFinite(rank) || rank < 0 || rank >= 10.05) return
  return 'Top ' + Math.max(0.1, Math.round(rank * 10) / 10) + '%'
}

export function age(iso) {
  const minutes = Math.floor((Date.now() - Date.parse(iso)) / 60000)
  if (!Number.isFinite(minutes)) return
  if (minutes < 1) return 'just now'
  const [amount, unit] = minutes < 60 ? [minutes, 'minute']
    : minutes < 1440 ? [Math.floor(minutes / 60), 'hour']
    : [Math.floor(minutes / 1440), 'day']
  return new Intl.RelativeTimeFormat().format(-amount, unit)
}

const distributions = new Map([
  ['adelie', 'Adélie'], ['alpine', 'Alpine'], ['debian', 'Debian'], ['freebsd', 'FreeBSD'],
  ['gentoo', 'Gentoo'], ['guix', 'Guix'], ['ips', 'IPS'], ['nixpkgs', 'Nixpkgs'],
  ['openbsd', 'OpenBSD'], ['pkgsrc', 'pkgsrc'], ['postmarketos', 'postmarketOS'], ['ubuntu', 'Ubuntu'],
])

export function packageGroups(packages) {
  const groups = new Map()
  for (const pkg of packages) {
    const distro = distributions.get(pkg.ecosystem)
    const key = distro && pkg.name ? distro + '/' + pkg.name : pkg
    if (!groups.has(key)) groups.set(key, { distro, entries: [] })
    groups.get(key).entries.push(pkg)
  }
  return [...groups.values()]
}

export function pageUrl(value) {
  if (!URL.canParse(value)) return
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.hostname.startsWith('api.') || /^\/api(?:\/|$)/i.test(url.pathname)) return
  return value
}

export function repoUrl(repo) {
  return 'https://repos.ecosyste.ms/hosts/' + encodeURIComponent(repo.host) + '/repositories/' + encodeURIComponent(repo.full_name)
}
