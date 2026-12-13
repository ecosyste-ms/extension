const routes = {
  npm: /^package\/((?:@[^/]+\/)?[^/]+)/,
  rubygems: /^gems\/([^/]+)/,
  pypi: /^project\/([^/]+)/,
  cargo: /^crates\/([^/]+)/,
  nuget: /^packages\/([^/]+)/i,
  packagist: /^packages\/([^/]+\/[^/]+)/,
  pub: /^packages\/([^/]+)/,
  hex: /^packages\/([^/]+)/,
  cocoapods: /^pods\/([^/]+)/,
  hackage: /^package\/([^/]+)/,
  homebrew: /^formula\/([^/]+)/,
  docker: /^(?:r\/([^/]+\/[^/]+)|_\/([^/]+))/,
  maven: /^artifact\/([^/]+)\/([^/]+)/,
  openvsx: /^extension\/([^/]+)\/([^/]+)/,
  opam: /^packages\/([^/]+)/,
  cpan: /^dist\/([^/]+)/,
  elm: /^packages\/([^/]+\/[^/]+)/,
  deno: /^x\/([^/@]+)/,
  go: /^(?:mod\/)?([^@]+\/[^@]+)/,
}

const aliases = {
  npm: ['npmjs.com'],
  maven: ['central.sonatype.com', 'mvnrepository.com'],
  go: ['pkg.go.dev'],
}

function domain(host) {
  return host.replace(/^www\./, '')
}

export function directory(hosts, registries) {
  const forges = new Map()
  const packages = new Map()
  const hostNames = new Map()
  for (const { name, url, kind } of hosts) {
    if (!URL.canParse(url)) continue
    const site = new URL(url)
    if (name) hostNames.set(name.toLowerCase(), site.origin)
    forges.set(domain(site.host), { kind, origin: site.origin })
  }
  for (const { name, url, ecosystem, default: primary } of registries) {
    if (!Object.hasOwn(routes, ecosystem) || !URL.canParse(url)) continue
    const names = [new URL(url).host, name, ...(primary ? aliases[ecosystem] ?? [] : [])]
    for (const host of names) {
      if (primary || !packages.has(domain(host))) packages.set(domain(host), { name, ecosystem })
    }
  }
  return { forges, packages, hostNames, registries: new Set(registries.map(row => row.name)) }
}

const reserved = new Set([
  'about', 'account', 'admin', 'api', 'apps', 'auth', 'dashboard', 'explore',
  'features', 'groups', 'help', 'issues', 'login', 'marketplace', 'new',
  'notifications', 'organizations', 'orgs', 'projects', 'pulls', 'search',
  'security', 'sessions', 'settings', 'sponsors', 'topics', 'users', '-',
])

function packagePage(page) {
  const match = /^\/registries\/([^/]+)\/packages\/(.+?)(?:\/(?:dependent_packages|maintainers|related_packages|advisories|versions(?:\/([^/]+))?))?\/?$/.exec(page.pathname)
  if (!match || match[2] === 'recent_versions_data') return
  const registry = decodeURIComponent(match[1])
  const name = decodeURIComponent(match[2])
  const version = match[3] && decodeURIComponent(match[3])
  return { registry, name, version }
}

function repoPage(page, sites) {
  const match = /^\/hosts\/([^/]+)\/repositories\/(.+?)(?:\/(?:dependencies|releases|readme|funding|scorecard))?\/?$/.exec(page.pathname)
  if (!match) return
  const host = decodeURIComponent(match[1]).toLowerCase()
  const origin = sites.hostNames.get(host) || sites.forges.get(host === 'github' ? 'github.com' : host)?.origin
  const path = decodeURIComponent(match[2]).split('/')
  if (!origin || path.length < 2 || path.some(part => !part || part === '.' || part === '..' || /[?#\\]/.test(part))) return
  return { repository: origin + '/' + path.map(encodeURIComponent).join('/') }
}

export function identify(url, sites) {
  if (!URL.canParse(url)) return
  const page = new URL(url)
  if (!['https:', 'http:'].includes(page.protocol)) return
  const host = domain(page.host)
  let path
  try {
    if (page.origin === 'https://repos.ecosyste.ms') return repoPage(page, sites)
    if (page.origin === 'https://packages.ecosyste.ms') {
      const pkg = packagePage(page)
      if (pkg && sites.registries.has(pkg.registry)) return { registry: pkg.registry, name: pkg.name }
      return
    }
    path = decodeURIComponent(page.pathname.slice(1)).replace(/\/+$/, '')
  } catch {
    return
  }

  const registry = sites.packages.get(host)
  if (registry) {
    const match = routes[registry.ecosystem].exec(path)
    if (match) {
      let name = match[1]
      switch (registry.ecosystem) {
        case 'docker': name ??= 'library/' + match[2]; break
        case 'maven': name += ':' + match[2]; break
        case 'openvsx': name += '/' + match[2]; break
        case 'hackage': name = name.replace(/-\d+(\.\d+)*$/, ''); break
        case 'pypi': name = name.toLowerCase().replace(/[-_.]+/g, '-'); break
      }
      return { registry: registry.name, name }
    }
  }

  const forge = sites.forges.get(host)
  if (!forge || /%2f/i.test(page.pathname)) return
  const parts = path.split('/')
  if (reserved.has(parts[0].toLowerCase()) || parts[1] === '-') return
  const end = forge.kind === 'gitlab' ? parts.indexOf('-') : 2
  const project = parts.slice(0, end === -1 ? undefined : end)
  if (project.length < 2 || project.some(part => !/^[\w.-]+$/.test(part))) return
  const name = project.join('/').replace(/\.git$/, '')
  return { repository: forge.origin + '/' + name }
}

export function viewedVersion(url, registry) {
  const page = new URL(url)
  if (page.origin === 'https://packages.ecosyste.ms') return packagePage(page)?.version
  const path = page.pathname
  const patterns = {
    'npmjs.org': /^\/package\/(?:@[^/]+\/)?[^/]+\/v\/([^/]+)/,
    'rubygems.org': /^\/gems\/[^/]+\/versions\/([^/]+)/,
    'pypi.org': /^\/project\/[^/]+\/([^/]+)/,
    'crates.io': /^\/crates\/[^/]+\/([^/]+)/,
    'nuget.org': /^\/packages\/[^/]+\/([^/]+)/i,
    'pub.dev': /^\/packages\/[^/]+\/versions\/([^/]+)/,
    'hex.pm': /^\/packages\/[^/]+\/([^/]+)/,
  }
  const value = patterns[registry]?.exec(path)?.[1]
  if (value && /^v?\d[\w.+-]*$/.test(value)) return value
}
