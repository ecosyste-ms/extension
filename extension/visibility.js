const publicRegistries = new Set([
  'rubygems.org', 'pypi.org', 'crates.io', 'nuget.org', 'packagist.org',
  'pub.dev', 'hex.pm', 'cocoapods.org', 'hackage.haskell.org', 'formulae.brew.sh',
  'repo1.maven.org', 'open-vsx.org', 'opam.ocaml.org', 'metacpan.org',
  'package.elm-lang.org', 'deno.land', 'proxy.golang.org',
])

async function anonymous(url) {
  const response = await fetch(url, {
    credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(6000),
  })
  return response.ok ? response.json() : null
}

function githubPublic(name) {
  const meta = key => document.head.querySelector('meta[name="octolytics-dimension-repository_' + key + '"]')?.content
  const title = document.getElementById('repo-title-component')
  const link = title?.querySelector('[data-testid="repo-name-link"]')
  const label = title?.querySelector('[data-testid="repo-visibility-label"]')?.textContent.trim()
  if (link?.pathname.toLowerCase() === '/' + name && label) {
    if (label === 'Public') return true
    if (label === 'Private' || label === 'Internal') return false
  }
  if (meta('nwo')?.toLowerCase() === name) {
    if (meta('public') === 'true') return true
    if (meta('public') === 'false') return false
  }
  return null
}

export async function isPublic(tab, target) {
  if (!tab.url.startsWith('https://')) return false
  const origin = new URL(tab.url).origin
  if (origin === 'https://repos.ecosyste.ms' || origin === 'https://packages.ecosyste.ms') return true
  const { registry, name, repository } = target
  if (registry) {
    if (registry === 'npmjs.org') {
      if (!name.startsWith('@')) return true
      const pkg = await anonymous('https://registry.npmjs.org/' + encodeURIComponent(name) + '/latest')
      return pkg?.name === name
    }
    if (registry === 'hub.docker.com') {
      const image = await anonymous('https://hub.docker.com/v2/repositories/' + name + '/')
      return image?.is_private === false
    }
    return publicRegistries.has(registry)
  }

  const { host, pathname } = new URL(repository)
  const path = pathname.slice(1)
  switch (host) {
    case 'github.com': {
      const [frame] = await browser.scripting.executeScript({
        target: { tabId: tab.id }, func: githubPublic, args: [path.toLowerCase()],
      }).catch(() => [])
      if (typeof frame?.result === 'boolean') return frame.result
      const repo = await anonymous('https://api.github.com/repos/' + path)
      return repo?.visibility === 'public' && repo.full_name?.toLowerCase() === path.toLowerCase()
    }
    case 'gitlab.com': {
      const project = await anonymous('https://gitlab.com/api/v4/projects/' + encodeURIComponent(path))
      return project?.visibility === 'public'
    }
    case 'codeberg.org': {
      const repo = await anonymous('https://codeberg.org/api/v1/repos/' + path)
      return repo?.private === false
    }
    case 'bitbucket.org': {
      const repo = await anonymous('https://api.bitbucket.org/2.0/repositories/' + path)
      return repo?.is_private === false
    }
    default: return false
  }
}
