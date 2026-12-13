import { age, displayLicense, downloadsLabel, fundingLinks, packageGroups, pageUrl, ranking, repoUrl, shortVersion } from './format.js'

const main = document.querySelector('main')
const numbers = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })
const dates = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })

function add(parent, tag, text, className) {
  const node = document.createElement(tag)
  if (text != null) node.textContent = text
  if (className) node.className = className
  parent.append(node)
  return node
}

function link(parent, name, url) {
  if (!pageUrl(url)) return add(parent, 'span', name)
  const a = add(parent, 'a', name)
  a.href = url
  a.target = '_blank'
  a.rel = 'noreferrer'
  return a
}

function metrics(parent, values) {
  const list = add(parent, 'dl')
  for (const [label, value, url] of values) {
    if (value == null) continue
    const item = add(list, 'div')
    add(item, 'dt', label)
    const count = add(item, 'dd')
    count.title = value.toLocaleString()
    if (url) link(count, numbers.format(value), url)
    else count.textContent = numbers.format(value)
  }
}

function details(parent, parts) {
  const text = parts.filter(Boolean).join(' · ')
  if (text) add(parent, 'small', text)
}

function description(parent, text) {
  if (!text) return
  const paragraph = add(parent, 'p')
  let start = 0
  for (const match of text.matchAll(/(?<!!)\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g)) {
    paragraph.append(text.slice(start, match.index))
    link(paragraph, match[1], match[2])
    start = match.index + match[0].length
  }
  paragraph.append(text.slice(start))
}

function date(label, iso) {
  if (Number.isFinite(Date.parse(iso))) return label + ' ' + dates.format(new Date(iso))
}

function version(parent, value) {
  if (value) add(parent, 'span', shortVersion(value), 'version').title = value
}

function badge(parent, text, style = '') {
  return add(parent, 'span', text, 'badge ' + style)
}

function highlights(parent, pkg) {
  const badges = add(parent, 'div', null, 'badges')
  if (pkg.status && pkg.status !== 'active') badge(badges, pkg.status, 'warning')
  if (pkg.critical) {
    badge(badges, 'Critical', 'critical').title = 'High share of registry downloads or dependent repositories'
    if (pkg.maintainers?.length === 1) badge(badges, 'Sole maintainer', 'warning')
  }
  const rank = ranking(pkg.rank)
  if (rank) badge(badges, rank).title = 'Overall ranking on ' + pkg.registry
}

function maintainers(parent, pkg, collapsed) {
  const people = pkg.maintainers ?? []
  if (!people.length) return
  const container = add(parent, collapsed ? 'details' : 'div', null, 'maintainers')
  add(container, collapsed ? 'summary' : 'small', people.length === 1 ? 'Maintainer' : 'Maintainers')
  const list = add(container, 'div', null, 'people')
  function show(expanded) {
    list.replaceChildren()
    for (const person of expanded ? people : people.slice(0, 3)) {
      link(list, person.login || person.name || 'Profile', person.html_url)
    }
    if (people.length > 3) {
      const toggle = add(list, 'button', expanded ? 'Show less' : '+' + (people.length - 3) + ' more')
      toggle.setAttribute('aria-expanded', String(expanded))
      toggle.onclick = () => {
        show(!expanded)
        list.querySelector('button').focus()
      }
    }
  }
  show(false)
}

function packageUrl(pkg) {
  return 'https://packages.ecosyste.ms/registries/' + encodeURIComponent(pkg.registry) + '/packages/' + encodeURIComponent(pkg.name)
}

function dependents(pkg) {
  return [
    ['Dependent packages', pkg.dependent_packages_count, packageUrl(pkg) + '/dependent_packages'],
    ['Dependent repos', pkg.dependent_repos_count, pkg.usage_url],
  ]
}

function packageGroup(section, { distro, entries }) {
  if (entries.length === 1) return packageRow(section, entries[0])
  const first = entries[0]
  const row = add(section, 'div', null, 'package')
  link(row, first.name, pageUrl(first.registry_url) || packageUrl(first))
  const list = add(row, 'details')
  const versions = new Set(entries.map(pkg => pkg.latest_release_number))
  const shared = versions.size === 1 && first.latest_release_number
  const label = [distro, entries.length + ' registries', shared && shortVersion(shared)]
  const heading = add(list, 'summary', label.filter(Boolean).join(' · '))
  if (shared) heading.title = shared
  for (const pkg of entries) {
    const line = add(list, 'div', null, 'history')
    link(line, pkg.registry, packageUrl(pkg))
    if (!shared) version(line, pkg.latest_release_number)
    highlights(list, pkg)
  }
  const people = new Map()
  for (const person of entries.flatMap(pkg => pkg.maintainers)) {
    people.set(person.html_url || person.login || person.name, person)
  }
  maintainers(row, { maintainers: [...people.values()] }, true)
}

function packageRow(section, pkg) {
  const row = add(section, 'div', null, 'package')
  link(row, pkg.name, pageUrl(pkg.registry_url) || packageUrl(pkg))
  const info = add(row, 'small', null, 'inline')
  add(info, 'span', pkg.registry)
  version(info, pkg.latest_release_number)
  highlights(row, pkg)
  const counts = add(row, 'div', null, 'counts')
  for (const [label, count, url] of dependents(pkg)) {
    if (!count) continue
    const text = label === 'Dependent packages' ? 'packages' : 'repos'
    link(counts, numbers.format(count) + ' ' + (count === 1 ? text.slice(0, -1) : text), url).title = label + ' · ' + count.toLocaleString()
  }
  if (counts.childElementCount) counts.prepend('Used by')
  maintainers(row, pkg, true)
}

function packageInfo(parent, pkg, license, viewed) {
  const section = add(parent, 'section')
  details(main, [pkg.registry, viewed && 'Viewing ' + shortVersion(viewed)])
  const title = add(main, 'div', null, 'title')
  link(add(title, 'h1'), pkg.name, packageUrl(pkg))
  highlights(title, pkg)
  description(section, pkg.description)
  const info = add(section, 'small', null, 'inline')
  if (pkg.latest_release_number) version(info, (viewed ? 'Latest ' : '') + pkg.latest_release_number)
  const released = date('Released', pkg.latest_release_published_at)
  if (released) add(info, 'span', released)
  details(section, [date('First published', pkg.first_release_published_at), license])
  metrics(section, [[downloadsLabel(pkg.downloads_period), pkg.downloads], ...dependents(pkg)])
  maintainers(section, pkg, false)
}

async function releaseInfo(parent, repo, url) {
  const { host, full_name } = repo
  const release = await browser.runtime.sendMessage({ release: { host, full_name } })
  if (!release) return
  const line = add(parent, 'div', null, 'inline release')
  link(line, 'Last release', url + '/releases')
  version(line, release.tag_name)
  details(line, [date('', release.published_at)])
}

function repository(parent, repo, primary, packageLicense) {
  const section = add(parent, 'section')
  const title = add(primary ? main : section, 'div', null, primary ? '' : 'title')
  details(title, [repo.host, repo.fork && 'Fork'])
  if (repo.archived) badge(title, 'Archived', 'warning')
  const url = repoUrl(repo)
  link(add(title, primary ? 'h1' : 'h2'), repo.full_name, primary && repo.host ? url : repo.html_url)
  if (primary) description(section, repo.description)
  metrics(section, [['Stars', repo.stargazers_count], ['Forks', repo.forks_count], ['Open issues', repo.open_issues_count]])
  details(section, [repo.language, displayLicense(repo.license, packageLicense)?.toUpperCase()])
  const committers = repo.committers == null ? null : repo.committers.toLocaleString() + (repo.committers === 1 ? ' committer' : ' committers')
  details(section, [date('Pushed', repo.pushed_at), committers])
  if (primary && repo.host) releaseInfo(section, repo, url).catch(console.warn)
}

function funding(parent, records) {
  const links = fundingLinks(records)
  if (!links.length) return
  const section = add(parent, 'section')
  add(section, 'small', 'Support this project')
  const list = add(section, 'div', null, 'funding')
  for (const { href, label, icon } of links) {
    const a = link(list, label, href)
    a.title = href
    if (icon) {
      const img = new Image(14, 14)
      img.alt = ''
      img.src = icon + '.svg'
      a.prepend(img)
    }
  }
}

function synced(iso) {
  const relative = age(iso)
  if (!relative) return
  const footer = add(main, 'footer')
  const time = add(add(footer, 'small', 'Synced '), 'time', relative)
  time.dateTime = iso
  time.title = new Date(iso).toLocaleString()
}

function render(target, summary, viewed) {
  const { repo, packages, more, errors } = summary
  const pkg = target.registry && packages[0]
  const packageLicense = displayLicense(pkg?.licenses)
  const overview = document.createElement('div')
  if (pkg) packageInfo(overview, pkg, packageLicense, viewed)
  if (repo) repository(overview, repo, !!target.repository, packageLicense)
  if (repo || pkg) tabs(overview, summary, pkg, viewed)
  else main.append(overview)
  if (target.repository && packages.length) {
    const section = add(overview, 'section')
    add(section, 'small', more ? 'Top packages by dependents' : 'Packages')
    for (const group of packageGroups(packages)) packageGroup(section, group)
  }
  funding(overview, [repo, ...packages])
  if (errors.length) {
    add(overview, 'p', errors.length === 2 ? 'Project data unavailable.' : errors[0] + ' data unavailable.')
    button('Retry', target, overview)
  } else if (!repo && !packages.length) {
    add(main, 'p', 'No data for this project on ecosyste.ms yet.')
  }
  synced(target.repository ? repo?.last_synced_at : packages[0]?.last_synced_at)
}

function button(label, target, parent = main) {
  add(parent, 'button', label).onclick = () => load(target)
}

async function load(lookup) {
  main.textContent = 'Looking up this page…'
  try {
    const { target, summary, version } = await browser.runtime.sendMessage({ lookup: JSON.stringify(lookup) })
    main.replaceChildren()
    if (summary) render(target, summary, version)
    else if (target) {
      add(main, 'h2', target.repository || target.registry + ' / ' + target.name)
      add(main, 'p', 'This project may be private. Looking it up shares its name with ecosyste.ms.')
      button('Look up once', target)
    } else {
      add(main, 'p', 'Open a repository or package page to see its summary.')
    }
  } catch {
    main.textContent = 'Couldn’t load project data. '
    button('Retry', lookup)
  }
}

function closeTime(seconds) {
  if (!Number.isFinite(seconds)) return
  if (seconds < 3600) return Math.max(1, Math.round(seconds / 60)) + 'm'
  if (seconds < 86400) return Math.round(seconds / 3600) + 'h'
  return Math.round(seconds / 86400) + 'd'
}

function showIssues(parent, repo, stats) {
  parent.replaceChildren()
  if (!stats) return
  const columns = []
  if (repo.has_issues !== false && stats.issues) columns.push(['Issues', stats.issues])
  if (repo.pull_requests_enabled !== false && stats.prs) columns.push(['PRs', stats.prs])
  metrics(parent, [['Active maintainers', stats.active],
    ['PRs merged in past year', repo.pull_requests_enabled === false ? null : stats.merged]])
  const table = add(parent, 'table', null, 'backlog')
  const header = add(table, 'tr')
  add(header, 'th', 'Backlog')
  for (const [name] of columns) add(header, 'th', name).scope = 'col'
  function row(label, values) {
    if (values.every(value => value == null)) return
    const line = add(table, 'tr')
    add(line, 'th', label).scope = 'row'
    for (const value of values) add(line, 'td', value ?? '–')
  }
  row('Open', columns.map(([, data]) => data.open?.toLocaleString()))
  row('Open over a year', columns.map(([, data]) => data.older == null ? null : Math.round(data.older / data.open * 100) + '%'))
  row('Avg. close time (past year)', columns.map(([, data]) => closeTime(data.closeSeconds)))
  if (table.rows.length === 1) table.remove()
}

async function issueActivity(section, repo, fallback) {
  if (repo.has_issues === false && repo.pull_requests_enabled === false) return
  const parent = add(section, 'div')
  if (fallback) showIssues(parent, repo, fallback)
  else add(parent, 'small', 'Loading issue and PR activity…')
  if (!repo.html_url) return showIssues(parent, repo, fallback)
  const stats = await browser.runtime.sendMessage({ issues: repo.html_url }).catch(() => null)
  showIssues(parent, repo, stats ?? fallback)
}

async function activity(panel, repo, pkg, packages) {
  if (repo) {
    const section = add(panel, 'section')
    metrics(section, [['Commits', repo.commits], ['Committers', repo.committers]])
    const share = 1 - Number(repo.distribution)
    if (repo.commits && repo.distribution != null && share >= 0 && share <= 1) {
      details(section, [Math.round(share * 100) + '% of commits by the top committer'])
    }
    details(section, [date('Last push', repo.pushed_at)])
    issueActivity(section, repo, packages.find(item => item.activity)?.activity)
  }
  const section = add(panel, 'section')
  add(section, 'h2', pkg ? 'Package versions' : 'Releases')
  if (pkg) details(section, [pkg.versions != null && pkg.versions.toLocaleString() + ' versions', date('First published', pkg.first_release_published_at)])
  const status = add(section, 'small', 'Loading recent releases…')
  const history = pkg ? { name: pkg.name, registry: pkg.registry } : { name: repo.full_name, host: repo.host }
  try {
    const rows = await browser.runtime.sendMessage({ history })
    if (!rows.length) {
      status.textContent = 'No published releases listed.'
      return
    }
    status.remove()
    if (rows.length > 2) {
      const days = (Date.parse(rows[0].date) - Date.parse(rows.at(-1).date)) / (rows.length - 1) / 86400000
      const gap = days < 1 ? 'under a day' : Math.round(days) + (Math.round(days) === 1 ? ' day' : ' days')
      details(section, ['Average gap between releases', gap])
    }
    for (const row of rows.slice(0, 4)) {
      const line = add(section, 'div', null, 'history')
      version(line, row.name)
      add(line, 'small', date('', row.date))
    }
  } catch {
    status.textContent = 'Release history unavailable.'
  }
}

function advisory(parent, item, historical = false) {
  const row = add(parent, 'div', null, 'advisory')
  const id = item.identifiers?.find(value => value.startsWith('CVE-')) || item.identifiers?.[0]
  link(row, id || 'Advisory', item.html_url)
  if (item.withdrawn_at) badge(row, 'Withdrawn')
  else if (item.severity) badge(row, item.severity.toLowerCase(), historical ? '' : 'warning')
  add(row, 'div', item.title)
  if (historical) details(row, [date('Published', item.published_at)])
  if (!item.withdrawn_at && item.fixed_versions.length) details(row, ['Patched in ' + item.fixed_versions.join(', ')])
}

async function advisoryHistory(section, identity) {
  const list = add(section, 'details', null, 'advisory-history')
  const heading = add(list, 'summary', 'Loading advisory history…')
  try {
    const reports = await browser.runtime.sendMessage({ advisories: identity })
    if (!reports.length) return list.remove()
    const withdrawn = reports.filter(item => item.withdrawn_at).length
    heading.textContent = 'All versions · ' + reports.length + (reports.length === 1 ? ' advisory' : ' advisories')
    if (withdrawn) heading.textContent += ' (' + withdrawn + ' withdrawn)'
    function show() {
      if (!list.open) return
      list.removeEventListener('toggle', show)
      for (const item of reports) advisory(list, item, true)
    }
    list.addEventListener('toggle', show)
    show()
  } catch {
    list.remove()
    add(section, 'small', 'Advisory history unavailable.')
  }
}

function security(panel, repo, packages, viewed, tab) {
  if (repo?.host && repo.full_name) {
    const section = add(panel, 'section', null, 'checks')
    if (Number.isFinite(repo.score)) add(section, 'strong', 'OpenSSF Scorecard · ' + repo.score + '/10')
    link(section, 'Dependencies', repoUrl(repo) + '/dependencies')
  }
  const checks = []
  for (const { distro, entries } of packageGroups(packages)) {
    let parent = panel
    if (entries.length > 1) {
      parent = add(add(panel, 'section'), 'details')
      add(parent, 'summary', entries[0].name + ' · ' + distro + ' · ' + entries.length + ' registries')
    }
    for (const pkg of entries) addCheck(parent, pkg)
  }
  if (!checks.length) add(panel, 'small', 'No package version available to check.')
  return () => checks.forEach(check => check())

  function addCheck(parent, pkg) {
    const version = viewed || pkg.latest_release_number
    if (!pkg.ecosystem || !pkg.name) return
    const identity = { ecosystem: pkg.ecosystem, name: pkg.name }
    const section = add(parent, 'section')
    if (parent === panel) add(section, 'h2', pkg.name)
    details(section, [pkg.registry, version && (viewed ? 'Viewing ' : 'Latest ') + version])
    const status = add(section, 'small', version ? 'Checking advisories…' : 'No version available to check.')
    const counts = add(section, 'small')
    const matches = add(section, 'div')
    if (version) {
      browser.runtime.sendMessage({ advisories: { ...identity, version } }).then(reports => {
        if (!reports.length) {
          status.textContent = 'No advisories listed for this version.'
          return
        }
        status.textContent = 'Affected by ' + reports.length + (reports.length === 1 ? ' advisory' : ' advisories')
        if (parent !== panel) parent.open = true
        tab.classList.add('alert')
        tab.setAttribute('aria-label', 'Security, affected version')
        for (const item of reports) advisory(matches, item)
      }).catch(() => { status.textContent = 'Version check unavailable.' })
    }
    checks.push(() => {
      advisoryHistory(section, identity)
      if (!version || !pkg.registry) return
      browser.runtime.sendMessage({ dependencies: { registry: pkg.registry, name: pkg.name, version } }).then(count => {
        if (count != null) counts.textContent = count + (count === 1 ? ' direct dependency' : ' direct dependencies')
      }).catch(() => counts.remove())
    })
  }
}

function tabs(overview, { repo, packages }, pkg, viewed) {
  const bar = add(main, 'div', null, 'tabs')
  bar.setAttribute('role', 'tablist')
  bar.setAttribute('aria-label', 'Project details')
  const panels = [overview, document.createElement('div'), document.createElement('div')]
  const buttons = ['Overview', 'Activity', 'Security'].map((label, index) => {
    const tab = add(bar, 'button', label)
    const panel = panels[index]
    main.append(panel)
    tab.id = 'tab-' + index
    panel.id = 'panel-' + index
    tab.setAttribute('role', 'tab')
    tab.setAttribute('aria-controls', panel.id)
    panel.setAttribute('role', 'tabpanel')
    panel.setAttribute('aria-labelledby', tab.id)
    panel.tabIndex = 0
    tab.onclick = () => select(index)
    tab.onkeydown = event => {
      const next = { ArrowRight: (index + 1) % 3, ArrowLeft: (index + 2) % 3, Home: 0, End: 2 }[event.key]
      if (next == null) return
      event.preventDefault()
      buttons[next].focus()
      select(next)
    }
    return tab
  })
  const load = [null, () => activity(panels[1], repo, pkg, packages), security(panels[2], repo, packages, viewed, buttons[2])]
  function select(index) {
    buttons.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === index))
      tab.tabIndex = i === index ? 0 : -1
      panels[i].hidden = i !== index
    })
    load[index]?.()
    load[index] = null
  }
  select(0)
}

load()
