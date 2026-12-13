import test from 'node:test'
import assert from 'node:assert/strict'
import { directory, identify, viewedVersion } from '../extension/sites.js'
import { service } from '../extension/api.js'
import { isPublic } from '../extension/visibility.js'

const hosts = [
  { url: 'https://github.com', kind: 'github' },
  { url: 'https://git.example.org', kind: 'gitlab' },
]
const registries = [
  { name: 'npmjs.org', url: 'https://registry.npmjs.org', ecosystem: 'npm', default: true },
  { name: 'rubygems.org', url: 'https://rubygems.org', ecosystem: 'rubygems', default: true },
]
const sites = directory(hosts, registries)

test('project subpages strip branches, query strings and fragments', () => {
  assert.deepEqual(identify('https://github.com/rails/rails/blob/main/Gemfile?token=x#L1', sites),
    { repository: 'https://github.com/rails/rails' })
  assert.deepEqual(identify('https://git.example.org/group/sub/project/-/merge_requests/2', sites),
    { repository: 'https://git.example.org/group/sub/project' })
  for (const url of ['https://github.com/orgs/team', 'https://github.com/name', 'https://github.com.evil.test/a/b',
    'https://git.example.org/groups/team/-/projects', 'https://github.com/a/%ff', 'about:blank']) {
    assert.equal(identify(url, sites), undefined)
  }
})

test('registry aliases and encoded scopes identify the same package', () => {
  for (const path of ['@org/tool/v/1.2.3', '%40org%2Ftool?activeTab=versions']) {
    assert.deepEqual(identify('https://www.npmjs.com/package/' + path, sites),
      { name: '@org/tool', registry: 'npmjs.org' })
  }
  assert.equal(identify('https://www.npmjs.com/package/react', directory([], [])), undefined)
})

function area() {
  const data = {}
  return {
    get: async key => key === null ? { ...data } : { [key]: data[key] },
    set: async updates => Object.assign(data, updates),
    remove: async keys => keys.forEach(key => delete data[key]),
  }
}

const root = 'https://github.com/rails/rails'

test('lookup from both directions shares in-flight and session results, including after background restart', async t => {
  const storage = { local: area(), session: area() }
  const api = service(storage)
  const requests = []
  const pkg = { name: 'rails', repository_url: root, registry: { name: 'rubygems.org' } }
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url)
    const { pathname, searchParams } = new URL(url)
    if (pathname.endsWith('/hosts')) return Response.json([hosts[Number(searchParams.get('page')) - 1]], { headers: { 'total-pages': '2' } })
    if (pathname.endsWith('/registries')) return Response.json(registries)
    if (pathname.endsWith('/repositories/lookup')) {
      assert.equal(searchParams.get('url'), root)
      return Response.json({ full_name: 'rails/rails', stargazers_count: 123 })
    }
    if (pathname.endsWith('/packages/lookup')) assert.equal(searchParams.get('repository_url'), root)
    else assert.equal(searchParams.get('name'), 'rails')
    return Response.json([pkg])
  })
  const catalog = await api.getSites()
  assert.ok(catalog.forges.has('git.example.org'))
  const [a, b] = await Promise.all(['/issues/1', '/pull/5'].map(path => api.summary(identify(root + path, catalog))))
  assert.deepEqual(a, b)
  assert.equal(a.packages[0].name, 'rails')
  const restarted = service(storage)
  const result = await restarted.summary(identify('https://rubygems.org/gems/rails/versions/7.0.0', await restarted.getSites()))
  assert.equal(result.repo.stargazers_count, 123)
  assert.equal(requests.length, 6)
})

test('repository data survives package service errors and failed requests can retry', async t => {
  let attempts = 0
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('/repositories/')) return Response.json({ full_name: 'rails/rails' })
    if (!attempts++) return new Response(null, { status: 429 })
    return Response.json([])
  })
  const api = service({ session: area() })
  const result = await api.summary({ repository: root })
  assert.equal(result.repo.full_name, 'rails/rails')
  assert.deepEqual(result.errors, ['Package'])
  assert.deepEqual((await api.summary({ repository: root })).errors, [])
})

test('unconfirmed projects stay manual and scoped npm checks omit credentials', async t => {
  const url = 'https://git.example.org/team/internal'
  assert.equal(await isPublic({ url }, identify(url, sites)), false)
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(new URL(url).host, 'registry.npmjs.org')
    assert.equal(options.credentials, 'omit')
    return new Response(null, { status: 404 })
  })
  const npm = 'https://www.npmjs.com/package/@team/private'
  assert.equal(await isPublic({ url: npm }, identify(npm, sites)), false)
})

test('background prefetches public projects only and checks the manual lookup against the active tab', async t => {
  const local = area()
  await local.set({ catalog: { hosts, registries, expires: Date.now() + 60000 } })
  const tab = { id: 1, url: root }
  const requests = []
  let navigate, popup, visible = false
  globalThis.browser = {
    storage: { local, session: area() },
    tabs: {
      query: async () => [tab],
      onUpdated: { addListener(fn) { navigate = fn } },
      onRemoved: { addListener() {} },
    },
    action: { setIcon: async () => {} },
    scripting: { executeScript: async () => [{ result: visible }] },
    runtime: { getManifest: () => ({ version: '2.3.4' }), onMessage: { addListener(fn) { popup = fn } } },
  }
  t.after(() => { delete globalThis.browser })
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push(url)
    assert.equal(options.headers.Accept, 'application/json')
    assert.equal(options.headers['User-Agent'], 'ecosyste.ms Firefox extension/2.3.4')
    assert.equal(options.credentials, 'omit')
    if (url.includes('/repositories/')) return Response.json({ full_name: 'rails/rails' })
    return Response.json([])
  })
  await import('../extension/background.js')
  const visit = async url => {
    tab.url = url
    navigate(tab.id, { status: 'complete' }, tab)
    await new Promise(resolve => setImmediate(resolve))
  }
  await visit(root)
  const { target } = await popup({})
  await visit('https://github.com/other/private')
  assert.equal((await popup({ lookup: JSON.stringify(target) })).summary, undefined)
  assert.deepEqual(requests, [])
  const manual = await popup({})
  await popup({ lookup: JSON.stringify(manual.target) })
  assert.equal(requests.length, 2)
  visible = true
  await visit(root + '/issues/1')
  assert.equal(requests.length, 4)
  assert.equal((await popup({})).summary.repo.full_name, 'rails/rails')
  await visit(root + '/pull/2')
  assert.equal(requests.length, 4)
})

test('cached results expire and an offline directory refresh keeps the last good catalog', async t => {
  const local = area()
  const api = service({ local, session: area() })
  await local.set({ catalog: { hosts, registries, expires: 0 } })
  let hits = 0
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('/repositories/lookup')) return Response.json({ stargazers_count: ++hits })
    if (url.includes('/packages/lookup')) return Response.json([])
    throw new Error('Offline')
  })
  const target = identify(root, await api.getSites())
  assert.equal((await api.summary(target)).repo.stargazers_count, 1)
  const later = Date.now() + 16 * 60000
  t.mock.method(Date, 'now', () => later)
  assert.equal((await api.summary(target)).repo.stargazers_count, 2)
})

test('StreetPass uses the public label when GitHub metadata is missing and rejects stale labels', async t => {
  const url = 'https://github.com/tvler/streetpass'
  const target = identify(url, sites)
  let label = 'Public'
  let pathname = '/tvler/streetpass'
  let unavailable = false
  globalThis.document = {
    head: { querySelector: () => null },
    getElementById: id => id === 'repo-title-component' && {
      querySelector: selector => ({
        '[data-testid="repo-name-link"]': { pathname },
        '[data-testid="repo-visibility-label"]': { textContent: label },
      })[selector],
    },
  }
  globalThis.browser = {
    scripting: {
      async executeScript({ func, args }) {
        if (unavailable) throw new Error('Missing host permission')
        return [{ result: func(...args) }]
      },
    },
  }
  t.after(() => {
    delete globalThis.browser
    delete globalThis.document
  })
  let response = new Response(null, { status: 404 })
  const request = t.mock.method(globalThis, 'fetch', async () => response)
  assert.equal(await isPublic({ url }, target), true)
  for (label of ['Private', 'Internal']) assert.equal(await isPublic({ url }, target), false)
  assert.equal(request.mock.callCount(), 0)
  label = 'Public'
  pathname = '/rails/rails'
  assert.equal(await isPublic({ url }, target), false)
  unavailable = true
  response = Response.json({ full_name: 'tvler/streetpass', visibility: 'public' })
  assert.equal(await isPublic({ url }, target), true)
  const [endpoint, options] = request.mock.calls.at(-1).arguments
  assert.equal(endpoint, 'https://api.github.com/repos/tvler/streetpass')
  assert.equal(options.credentials, 'omit')
  response = Response.json({ full_name: 'rails/rails', visibility: 'public' })
  assert.equal(await isPublic({ url }, target), false)
})

test('stale packages ping once across page types without delaying summaries', { timeout: 2000 }, async t => {
  const storage = { local: area(), session: area() }
  await storage.local.set({ catalog: { hosts, registries, expires: Date.now() + 60000 } })
  const api = service(storage)
  const ago = hours => new Date(Date.now() - hours * 3600000).toISOString()
  const pkg = {
    name: '@team/tool', registry: { name: 'npmjs.org' }, last_synced_at: ago(13),
    rankings: { average: 0.25 }, critical: true, dependent_repos_count: 123,
    maintainers: [{ login: 'andy', email: 'andy@example.org', html_url: 'https://www.npmjs.com/~andy' }],
  }
  const pings = []
  const pending = Promise.withResolvers()
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('/ping')) {
      pings.push(new URL(url).pathname)
      await pending.promise
      return Response.json({ message: 'pong' })
    }
    if (url.includes('/repositories/lookup')) return Response.json({ full_name: 'team/tool', commit_stats: { total_committers: 8 } })
    if (url.includes('/registries/')) return Response.json([pkg])
    return Response.json([
      pkg,
      { ...pkg, name: 'other', rankings: { average: 1 } },
      { ...pkg, name: 'fresh', last_synced_at: ago(10) },
      { ...pkg, name: 'stale', rankings: {}, last_synced_at: ago(25) },
      { ...pkg, name: 'unknown', last_synced_at: null },
    ])
  })
  const summary = await api.summary({ repository: 'https://github.com/team/tool' })
  assert.equal(summary.repo.committers, 8)
  assert.equal(summary.packages[0].dependent_repos_count, 123)
  assert.equal(summary.packages[0].rank, 0.25)
  assert.equal(summary.packages[0].maintainers[0].email, undefined)
  assert.equal(summary.packages[0].maintainers[0].login, 'andy')
  const target = { registry: 'npmjs.org', name: pkg.name }
  await api.summary(target)
  assert.deepEqual(pings, ['/api/v1/registries/npmjs.org/packages/%40team%2Ftool/ping', '/api/v1/registries/npmjs.org/packages/stale/ping'])
  pending.resolve()
  await new Promise(resolve => setImmediate(resolve))
  const later = Date.now() + 20 * 60000
  t.mock.method(Date, 'now', () => later)
  await service(storage).summary(target)
  assert.equal(pings.length, 2)
})

test('the latest release is cached without retaining the full changelog', async t => {
  const api = service({ session: area() })
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json([
    { tag_name: 'v1', published_at: '2026-05-01T00:00:00Z', body: 'Details' },
  ]))
  await api.latestRelease('GitHub', 'team/tool')
  assert.deepEqual(await api.latestRelease('GitHub', 'team/tool'), { tag_name: 'v1', published_at: '2026-05-01T00:00:00Z' })
  assert.equal(request.mock.callCount(), 1)
})

test('repository summaries hide removed packages when there is at least one alternative', async t => {
  const removed = { name: 'old', status: 'removed' }
  const other = { name: 'other', status: null }
  const replacement = { name: 'replacement', status: 'deprecated' }
  let rows = [removed]
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('/repositories/lookup')) return new Response(null, { status: 404 })
    return Response.json(rows)
  })
  async function names() {
    const summary = await service({ session: area() }).summary({ repository: root })
    return summary.packages.map(pkg => pkg.name)
  }
  assert.deepEqual(await names(), ['old'])
  rows.push(other)
  assert.deepEqual(await names(), ['other'])
  rows.push(replacement)
  assert.deepEqual(await names(), ['other', 'replacement'])
})

test('removed results do not consume the five visible places across pages', async t => {
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('/repositories/lookup')) return new Response(null, { status: 404 })
    if (new URL(url).searchParams.get('page') === '2') {
      return Response.json(['b', 'c', 'd', 'e', 'f'].map(name => ({ name })))
    }
    const removed = Array.from({ length: 5 }, (_, i) => ({ name: 'old' + i, status: 'removed' }))
    return Response.json([...removed, { name: 'a' }], { headers: { Link: '<next>; rel="next"' } })
  })
  const summary = await service({ session: area() }).summary({ repository: root })
  assert.deepEqual(summary.packages.map(pkg => pkg.name), ['a', 'b', 'c', 'd', 'e'])
  assert.equal(summary.more, true)
})

test('empty registry lookups and 404s ping once without blocking the popup', { timeout: 2000 }, async t => {
  const local = area()
  await local.set({ catalog: { hosts, registries, expires: Date.now() + 60000 } })
  const api = service({ local, session: area() }, '2.3.4')
  const pings = []
  const pending = Promise.withResolvers()
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('/ping')) {
      pings.push(new URL(url).pathname)
      await pending.promise
      return Response.json({ message: 'pong' })
    }
    if (url.includes('rubygems.org')) return new Response(null, { status: 404 })
    return Response.json([])
  })
  const target = identify('https://www.npmjs.com/package/@team/tool/v/1.0.0', sites)
  const result = await api.summary(target)
  assert.deepEqual(result.packages, [])
  assert.deepEqual(result.errors, [])
  await api.summary(identify('https://www.npmjs.com/package/@team/tool', sites))
  await api.summary(identify('https://rubygems.org/gems/rails', sites))
  pending.resolve()
  assert.deepEqual(pings, [
    '/api/v1/registries/npmjs.org/packages/%40team%2Ftool/ping',
    '/api/v1/registries/rubygems.org/packages/rails/ping',
  ])
})

test('registry lookup errors do not trigger package pings', async t => {
  const local = area()
  await local.set({ catalog: { hosts, registries, expires: Date.now() + 60000 } })
  const api = service({ local, session: area() }, '2.3.4')
  const request = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 429 }))
  const result = await api.summary(identify('https://rubygems.org/gems/rails', sites))
  assert.deepEqual(result.errors, ['Package'])
  assert.equal(request.mock.callCount(), 1)
})

test('version pages select the viewed release without including query parameters or subpages', () => {
  assert.equal(viewedVersion('https://rubygems.org/gems/rails/versions/7.0.0?x=1', 'rubygems.org'), '7.0.0')
  assert.equal(viewedVersion('https://www.npmjs.com/package/@org/pkg/v/1.0.0-beta.1', 'npmjs.org'), '1.0.0-beta.1')
  assert.equal(viewedVersion('https://pypi.org/project/foo/2.1/#files', 'pypi.org'), '2.1')
  assert.equal(viewedVersion('https://crates.io/crates/foo/dependencies', 'crates.io'), undefined)
})

test('direct advisories separate version matches from paginated history and mark withdrawals', async t => {
  const api = service({ session: area() })
  const pkg = { ecosystem: 'npm', name: '@org/pkg' }
  const version = { ...pkg, version: '1.0.0+build' }
  const report = {
    identifiers: ['example'], html_url: 'https://advisories.ecosyste.ms/advisories/example',
    packages: [
      { ecosystem: 'npm', package_name: '@org/pkg', versions: [{ first_patched_version: '1.0.1' }] },
      { ecosystem: 'npm', package_name: 'other', versions: [{ first_patched_version: '5.0.0' }] },
    ],
  }
  const withdrawn = { identifiers: ['old'], withdrawn_at: '2026-01-01' }
  const request = t.mock.method(globalThis, 'fetch', async url => {
    const { origin, pathname, searchParams } = new URL(url)
    assert.equal(origin + pathname, 'https://advisories.ecosyste.ms/api/v1/advisories')
    assert.equal(searchParams.get('package_name'), pkg.name)
    assert.equal(searchParams.get('ecosystem'), 'npm')
    if (searchParams.get('version') === version.version) return Response.json([report, withdrawn])
    if (searchParams.has('version')) return Response.json([])
    if (searchParams.get('page') === '2') return Response.json([withdrawn])
    return Response.json([report], { headers: { 'total-pages': '2' } })
  })
  const matches = await api.advisories(version)
  assert.equal(matches.length, 1)
  assert.deepEqual(matches[0].fixed_versions, ['1.0.1'])
  assert.equal(matches[0].html_url, report.html_url)
  assert.deepEqual(await api.advisories({ ...pkg, version: '1.0.1' }), [])
  const history = await api.advisories(pkg)
  assert.equal(history.length, 2)
  assert.equal(history[1].withdrawn_at, withdrawn.withdrawn_at)
  assert.deepEqual(await api.advisories(version), matches)
  assert.deepEqual(await api.advisories(pkg), history)
  assert.equal(request.mock.callCount(), 4)
})

test('failed advisory lookups do not become cached empty results', async t => {
  const api = service({ session: area() })
  const pkg = { ecosystem: 'rubygems', name: 'activerecord', version: '7.0.0' }
  let attempts = 0
  t.mock.method(globalThis, 'fetch', async () => attempts++ ? Response.json([]) : new Response(null, { status: 404 }))
  await assert.rejects(api.advisories(pkg))
  assert.deepEqual(await api.advisories(pkg), [])
})

test('dependency counts still use the matching Packages version', async t => {
  const api = service({ session: area() })
  const pkg = { registry: 'npmjs.org', name: '@org/pkg', version: '1.0.0' }
  t.mock.method(globalThis, 'fetch', async url => {
    assert.ok(url.includes('/registries/npmjs.org/packages/%40org%2Fpkg/versions/'))
    return Response.json({ number: '1.0.0', dependencies: [{ package_name: 'foo' }] })
  })
  assert.equal(await api.dependencies(pkg), 1)
  assert.equal(await api.dependencies({ ...pkg, version: '2.0.0' }), null)
})

test('history keeps dated releases in descending order and excludes drafts', async t => {
  const api = service({ session: area() })
  const request = t.mock.method(globalThis, 'fetch', async url => Response.json([
    { tag_name: 'v1', published_at: '2026-01-01' }, { tag_name: 'v2', published_at: '2026-02-01', draft: true },
    { tag_name: 'v3', published_at: '2026-03-01' }, { tag_name: 'v4' },
  ]))
  const repo = { host: 'GitHub', name: 'org/project' }
  assert.deepEqual((await api.history(repo)).map(row => row.name), ['v3', 'v1'])
  await api.history(repo)
  assert.equal(request.mock.callCount(), 1)
})

test('distro variants share a visible place across pages without hiding different ecosystems', async t => {
  const variant = (ecosystem, name) => ({ name: 'git-proxy', ecosystem, registry: { name } })
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('/repositories/lookup')) return new Response(null, { status: 404 })
    if (new URL(url).searchParams.get('page') === '2') return Response.json([{ name: 'sixth' }])
    return Response.json([
      variant('freebsd', 'freebsd-14-amd64'), variant('debian', 'debian-stable'),
      variant('freebsd', 'freebsd-15-amd64'), variant('maven', 'central'), variant('maven', 'google'),
      { name: 'another', ecosystem: 'freebsd', registry: { name: 'freebsd-14-amd64' } },
    ], { headers: { Link: '<next>; rel="next"' } })
  })
  const summary = await service({ session: area() }).summary({ repository: root })
  assert.equal(summary.more, true)
  assert.deepEqual(summary.packages.map(pkg => pkg.registry),
    ['freebsd-14-amd64', 'freebsd-15-amd64', 'debian-stable', 'central', 'google', 'freebsd-14-amd64'])
})

test('repository summaries hide disabled issues but preserve a genuine zero', async t => {
  let enabled
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('/packages/lookup')) return Response.json([])
    return Response.json({ full_name: 'ijl/orjson', has_issues: enabled, open_issues_count: 0 })
  })
  for (enabled of [false, true, undefined]) {
    const api = service({ session: area() })
    const { repo } = await api.summary({ repository: 'https://github.com/ijl/orjson' })
    assert.equal(repo.open_issues_count, enabled === false ? null : 0)
  }
})

test('ecosyste.ms project pages share upstream targets and need no external visibility probe', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected visibility check') })
  const repo = 'https://repos.ecosyste.ms/hosts/GitHub/repositories/rails%2Frails'
  const pkg = 'https://packages.ecosyste.ms/registries/npmjs.org/packages/%40org%2Ftool'
  for (const [url, source] of [
    [repo, root], [repo + '/dependencies?sha=v1', root],
    [repo.replace('%2F', '/') + '/releases', root],
    [pkg + '/dependent_packages', 'https://www.npmjs.com/package/@org/tool'],
    [pkg + '/versions/1.0.0?ignored=1', 'https://www.npmjs.com/package/@org/tool'],
  ]) {
    const target = identify(url, sites)
    assert.deepEqual(target, identify(source, sites))
    assert.equal(await isPublic({ url }, target), true)
  }
  assert.equal(fetch.mock.callCount(), 0)
  assert.equal(viewedVersion(pkg + '/versions/1.0.0%2Bbuild#files', 'npmjs.org'), '1.0.0+build')
  assert.equal(viewedVersion(pkg + '/versions', 'npmjs.org'), undefined)
})

test('ecosyste.ms supports catalog-only registries and named hosts, excluding directory and API pages', () => {
  const catalog = directory([{ name: 'Example', url: 'https://git.example.org', kind: 'gitlab' }],
    [{ name: 'freebsd-14-amd64', ecosystem: 'freebsd' }])
  const repo = 'https://repos.ecosyste.ms/hosts/Example/repositories'
  const pkg = 'https://packages.ecosyste.ms/registries/freebsd-14-amd64/packages'
  assert.deepEqual(identify(repo + '/org%2Fteam%2Fapp/scorecard', catalog), { repository: 'https://git.example.org/org/team/app' })
  assert.deepEqual(identify(pkg + '/git-proxy', catalog), { registry: 'freebsd-14-amd64', name: 'git-proxy' })
  for (const url of [repo, pkg, pkg + '/', pkg + '/recent_versions_data', pkg + '/%ff',
    repo.replace('/hosts/', '/api/v1/hosts/') + '/org%2Fapp', pkg.replace('.ms/', '.ms.example/') + '/foo',
    pkg.replace('freebsd-14-amd64', 'unknown') + '/foo', repo.replace('Example', 'unknown') + '/org%2Fapp']) {
    assert.equal(identify(url, catalog), undefined)
  }
})

test('issue activity loads on demand and caches the open backlog by repository', async t => {
  const storage = { session: area() }
  const api = service(storage)
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.startsWith('https://repos.ecosyste.ms/')) return Response.json({ full_name: 'rails/rails', html_url: root })
    if (url.includes('/packages/lookup')) return Response.json([{ name: 'rails', issue_metadata: {
      issues_count: 10, issues_closed_count: 6, past_year_issues_count: 5, past_year_issues_closed_count: 3,
    } }])
    calls.push(url)
    assert.equal(options.credentials, 'omit')
    return Response.json({
      last_synced_at: new Date().toISOString(),
      issues_count: 18765, issues_closed_count: 18277, past_year_issues_count: 406, past_year_issues_closed_count: 333,
      pull_requests_count: 40439, pull_requests_closed_count: 39113,
      past_year_pull_requests_count: 3247, past_year_pull_requests_closed_count: 2640,
      past_year_avg_time_to_close_issue: 2796033, past_year_avg_time_to_close_pull_request: 891846,
    })
  })
  const summary = await api.summary({ repository: root })
  assert.equal(summary.packages[0].activity.issues.older, 2)
  assert.deepEqual(calls, [])
  const repo = summary.repo.html_url
  const [stats, second] = await Promise.all([api.issues(repo), api.issues(repo)])
  assert.deepEqual(stats.issues, { open: 488, older: 415, closeSeconds: 2796033 })
  assert.deepEqual(stats.prs, { open: 1326, older: 719, closeSeconds: 891846 })
  assert.deepEqual(second, stats)
  assert.deepEqual(await service(storage).issues(repo), stats)
  assert.deepEqual(calls, ['https://issues.ecosyste.ms/api/v1/repositories/lookup?url=https%3A%2F%2Fgithub.com%2Frails%2Frails'])
})

test('missing and inconsistent issue data do not produce misleading backlog percentages', async t => {
  const api = service({ session: area() })
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('missing')) return new Response(null, { status: 404 })
    return Response.json({
      last_synced_at: new Date().toISOString(),
      issues_count: 3, issues_closed_count: 3, past_year_issues_count: 0, past_year_issues_closed_count: 0,
      pull_requests_count: 4, pull_requests_closed_count: 3,
      past_year_pull_requests_count: 3, past_year_pull_requests_closed_count: 0,
    })
  })
  assert.equal(await api.issues('https://github.com/org/missing'), null)
  const stats = await api.issues('https://github.com/org/project')
  assert.equal(stats.issues.open, 0)
  assert.equal(stats.issues.older, null)
  assert.equal(stats.prs.older, null)
})
