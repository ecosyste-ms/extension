import { packageGroups } from './format.js'
import { directory, identify } from './sites.js'

const repos = 'https://repos.ecosyste.ms/api/v1/'
const packages = 'https://packages.ecosyste.ms/api/v1/'
const day = 86400000
const quarterHour = 900000

function pick(row, fields) {
  return Object.fromEntries(fields.split(' ').map(field => [field, row[field]]))
}

function issueStats(data) {
  if (!data) return null
  function counts(kind) {
    const total = data[kind + 's_count']
    const closed = data[kind + 's_closed_count']
    const recent = data['past_year_' + kind + 's_count']
    const recentClosed = data['past_year_' + kind + 's_closed_count']
    const open = Number.isInteger(total) && Number.isInteger(closed) && total >= closed ? total - closed : null
    const recentOpen = Number.isInteger(recent) && Number.isInteger(recentClosed) ? recent - recentClosed : null
    const older = open > 0 && recentOpen != null && recentOpen >= 0 && recentOpen <= open ? open - recentOpen : null
    return { open, older, closeSeconds: data['past_year_avg_time_to_close_' + kind] }
  }
  return {
    active: data.active_maintainers?.length,
    merged: data.past_year_merged_pull_requests_count,
    issues: counts('issue'),
    prs: counts('pull_request'),
  }
}

function compactPackage(pkg) {
  return {
    ...pick(pkg, 'name ecosystem registry_url repository_url licenses status critical funding_links last_synced_at'),
    ...pick(pkg, 'latest_release_number latest_release_published_at first_release_published_at'),
    ...pick(pkg, 'downloads downloads_period dependent_packages_count dependent_repos_count usage_url'),
    versions: pkg.versions_count,
    activity: issueStats(pkg.issue_metadata),
    rank: pkg.rankings?.average,
    maintainers: (pkg.maintainers ?? []).map(person => pick(person, 'login name html_url')),
    description: pkg.description?.slice(0, 400),
    registry: pkg.registry?.name,
  }
}

export function service(storage, version) {
  const userAgent = 'ecosyste.ms Firefox extension/' + version

  async function request(url) {
    const response = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': userAgent },
      credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15000),
    })
    if (response.status === 404) return null
    if (!response.ok) throw new Error('HTTP ' + response.status)
    return { data: await response.json(), headers: response.headers }
  }

  async function list(url, fields) {
    const rows = []
    let page = 1
    while (true) {
      const result = await request(url + '?per_page=1000&page=' + page)
      if (!Array.isArray(result?.data)) throw new Error('Missing directory')
      for (const row of result.data) rows.push(pick(row, fields))
      if (page >= Number(result.headers.get('total-pages') || 1)) return rows
      page++
    }
  }

  let sites
  let refreshAt = 0
  const pending = new Map()

  function once(key, load) {
    if (!pending.has(key)) pending.set(key, load().finally(() => pending.delete(key)))
    return pending.get(key)
  }

  async function getSites() {
    if (sites && Date.now() < refreshAt) return sites
    return once('directory', async () => {
      let { catalog } = await storage.local.get('catalog')
      try {
        if (!catalog || Date.now() >= catalog.expires) {
          const [hosts, registries] = await Promise.all([
            list(repos + 'hosts', 'name url kind'),
            list(packages + 'registries', 'name url ecosystem default'),
          ])
          catalog = { hosts, registries, expires: Date.now() + day }
          await storage.local.set({ catalog })
        }
        refreshAt = catalog.expires
      } catch (error) {
        if (!catalog) throw error
        refreshAt = Date.now() + quarterHour
      }
      sites = directory(catalog.hosts, catalog.registries)
      return sites
    })
  }

  function cached(key, load, lifetime = quarterHour) {
    return once(key, async () => {
      const entry = (await storage.session.get(key))[key]
      if (entry && entry.expires > Date.now()) return entry.value
      const value = await load()
      const entries = Object.entries(await storage.session.get(null))
      const oldest = entries.sort((a, b) => a[1].expires - b[1].expires)
      const expired = oldest.filter(([, item], i) => item.expires <= Date.now() || i <= entries.length - 100)
      if (expired.length) await storage.session.remove(expired.map(([id]) => id))
      await storage.session.set({ [key]: { value, expires: Date.now() + lifetime } })
      return value
    })
  }

  function pingPackage({ registry, name }, cooldown = day) {
    if (!registry || !name) return
    const url = packages + 'registries/' + encodeURIComponent(registry) + '/packages/' + encodeURIComponent(name) + '/ping'
    cached('ping:' + url, async () => {
      await request(url)
      return true
    }, cooldown).catch(console.warn)
  }

  function packageRecord(data) {
    const pkg = compactPackage(data)
    const cooldown = Number.isFinite(pkg.rank) && pkg.rank < 1 ? day / 2 : day
    if (Date.now() - Date.parse(pkg.last_synced_at) >= cooldown) pingPackage(pkg, cooldown)
    return pkg
  }

  function latestRelease(host, name) {
    const url = repos + 'hosts/' + encodeURIComponent(host) + '/repositories/' + encodeURIComponent(name) + '/releases?per_page=1'
    return cached(url, async () => {
      const release = (await request(url))?.data[0]
      return release?.published_at && !release.draft ? pick(release, 'tag_name published_at') : null
    })
  }

  function repository(url) {
    return cached('repo:' + url, async () => {
      const result = await request(repos + 'repositories/lookup?' + new URLSearchParams({ url }))
      if (!result) return null
      const repo = result.data
      return {
        ...pick(repo, 'full_name language license stargazers_count forks_count pushed_at archived fork'),
        html_url: repo.html_url || url,
        open_issues_count: repo.has_issues === false ? null : repo.open_issues_count,
        ...pick(repo, 'last_synced_at funding_links has_issues pull_requests_enabled'),
        commits: repo.commit_stats?.total_commits,
        distribution: repo.commit_stats?.dds,
        score: repo.scorecard?.data?.score,
        committers: repo.commit_stats?.total_committers,
        description: repo.description?.slice(0, 400),
        host: repo.host?.name,
      }
    })
  }

  function related(url) {
    return cached('related:' + url, async () => {
      const params = new URLSearchParams({ repository_url: url, sort: 'dependent_packages_count', per_page: 6 })
      let firstPage
      const remaining = []
      let groups = []
      for (let page = 1; groups.length < 6; page++) {
        if (page > 1) params.set('page', page)
        const result = await request(packages + 'packages/lookup?' + params)
        const batch = result?.data ?? []
        firstPage ??= batch
        remaining.push(...batch.filter(pkg => pkg.status !== 'removed'))
        groups = packageGroups(remaining)
        if (!batch.length || !result.headers.get('link')?.includes('rel="next"')) break
      }
      if (!remaining.length) groups = packageGroups(firstPage)
      const rows = groups.slice(0, 5).flatMap(group => group.entries)
      return { packages: rows.map(packageRecord), more: groups.length > 5 }
    })
  }

  async function summary(target) {
    const errors = []
    const failed = source => () => { errors.push(source); return null }
    if (target.repository) {
      const [repo, matches] = await Promise.all([
        repository(target.repository).catch(failed('Repository')),
        related(target.repository).catch(failed('Package')),
      ])
      return { repo, packages: [], ...matches, errors }
    }
    const { registry, name } = target
    const pkg = await cached(JSON.stringify(target), async () => {
      const result = await request(packages + 'registries/' + encodeURIComponent(registry) + '/lookup?' + new URLSearchParams({ name }))
      if (result && !Array.isArray(result.data)) throw new Error('Invalid package lookup response')
      if (result?.data.length) return packageRecord(result.data[0])
      pingPackage(target)
      return null
    }).catch(failed('Package'))
    const source = identify(pkg?.repository_url, await getSites())
    const repo = source?.repository ? await repository(source.repository).catch(failed('Repository')) : null
    return { repo, packages: pkg ? [pkg] : [], errors }
  }

  function versionPath(registry, name) {
    return packages + 'registries/' + encodeURIComponent(registry) + '/packages/' + encodeURIComponent(name) + '/versions'
  }

  function issues(repository) {
    const url = 'https://issues.ecosyste.ms/api/v1/repositories/lookup?' + new URLSearchParams({ url: repository })
    return cached(url, async () => {
      const data = (await request(url))?.data
      return data?.last_synced_at ? issueStats(data) : null
    })
  }

  function history({ registry, name, host }) {
    const path = registry ? versionPath(registry, name)
      : repos + 'hosts/' + encodeURIComponent(host) + '/repositories/' + encodeURIComponent(name) + '/releases'
    const url = path + '?per_page=6'
    return cached(url, async () => {
      const rows = (await request(url))?.data ?? []
      return rows.filter(row => !row.draft && Number.isFinite(Date.parse(row.published_at)))
        .map(row => ({ name: row.number || row.tag_name, date: row.published_at }))
        .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
    })
  }

  function dependencies({ registry, name, version }) {
    const url = versionPath(registry, name) + '/' + encodeURIComponent(version)
    return cached('dependencies:' + url, async () => {
      const row = (await request(url))?.data
      return row?.number === version ? row.dependencies?.length ?? null : null
    })
  }

  function advisories({ ecosystem, name, version }) {
    if (!ecosystem || !name) throw new Error('Missing package identity')
    const params = new URLSearchParams({ ecosystem, package_name: name })
    if (version) params.set('version', version)
    params.set('per_page', 100)
    const url = 'https://advisories.ecosyste.ms/api/v1/advisories?' + params
    return cached(url, async () => {
      const reports = []
      for (let page = 1; ; page++) {
        const result = await request(page === 1 ? url : url + '&page=' + page)
        if (!Array.isArray(result?.data)) throw new Error('Advisory lookup unavailable')
        for (const item of result.data) {
          if (version && item.withdrawn_at) continue
          const fixes = (item.packages ?? [])
            .filter(pkg => pkg.ecosystem?.toLowerCase() === ecosystem.toLowerCase() &&
              pkg.package_name?.toLowerCase() === name.toLowerCase())
            .flatMap(pkg => pkg.versions ?? [])
            .map(range => range.first_patched_version).filter(Boolean)
          reports.push({
            ...pick(item, 'identifiers title severity html_url published_at withdrawn_at'),
            fixed_versions: [...new Set(fixes)],
          })
        }
        if (!result.data.length || !(page < Number(result.headers.get('total-pages')) ||
          result.headers.get('link')?.includes('rel="next"'))) break
      }
      return reports
    })
  }

  return { getSites, summary, latestRelease, issues, history, advisories, dependencies }
}
