import test from 'node:test'
import assert from 'node:assert/strict'
import { age, displayLicense, downloadsLabel, fundingLinks, pageUrl, ranking, repoUrl, shortVersion } from '../extension/format.js'

test('licenses hide placeholders and only suppress an already displayed match', () => {
  for (const value of ['OTHER', 'noassertion', ' Unknown ', '', null]) {
    assert.equal(displayLicense(value), undefined)
  }
  assert.equal(displayLicense('curl'), 'curl')
  assert.equal(displayLicense('mit', displayLicense(' MIT ')), undefined)
  assert.equal(displayLicense('mit', 'MIT OR Apache-2.0'), 'mit')
  assert.equal(displayLicense('mit'), 'mit')
})

test('registry ranks show only the top decile and never round to zero', () => {
  assert.equal(ranking(0.012), 'Top 0.1%')
  assert.equal(ranking(4.34), 'Top 4.3%')
  assert.equal(ranking(10.04), 'Top 10%')
  for (const value of [10.05, 90, -1, null, undefined]) assert.equal(ranking(value), undefined)
})

test('funding combines safe project and package links without duplicate destinations', () => {
  const links = fundingLinks([
    { funding_links: ['https://github.com/sponsors/team', 'https://opencollective.com/tool/'] },
    { funding_links: ['https://opencollective.com/tool', 'https://example.org/support', 'javascript:void(0)', 'https://github.com@evil.test/'] },
    null,
  ])
  assert.deepEqual(links.map(link => link.label), ['GitHub Sponsors', 'Open Collective', 'example.org'])
})

test('last sync shows elapsed time and skips missing dates', () => {
  assert.equal(age(null), undefined)
  assert.equal(age(new Date().toISOString()), 'just now')
  assert.equal(age(new Date(Date.now() - 7 * 3600000).toISOString()), '7 hours ago')
})

test('long Go pseudo-versions retain their distinguishing hash suffix', () => {
  assert.equal(shortVersion('v0.0.0-20260811085817-95adf9b7cf25'), 'v0.0.0-20260811…9b7cf25')
  assert.equal(shortVersion('4.0.5'), '4.0.5')
})

test('download labels use plain periods and omit redundant totals', () => {
  assert.equal(downloadsLabel('last-month'), 'Downloads last month')
  assert.equal(downloadsLabel('last_7_days'), 'Downloads last 7 days')
  assert.equal(downloadsLabel('total'), 'Downloads')
  assert.equal(downloadsLabel(null), 'Downloads')
})

test('repository dependencies use the HTML page and raw API links are suppressed', () => {
  const url = repoUrl({ host: 'GitHub', full_name: 'git-pkgs/proxy' }) + '/dependencies'
  assert.equal(pageUrl(url), 'https://repos.ecosyste.ms/hosts/GitHub/repositories/git-pkgs%2Fproxy/dependencies')
  assert.equal(pageUrl('https://repos.ecosyste.ms/api/v1/hosts/GitHub/repositories/git-pkgs%2Fproxy/sbom'), undefined)
  assert.equal(pageUrl('https://api.github.com/users/example'), undefined)
})
