import test from 'node:test'
import assert from 'node:assert/strict'
import { localGuide, lookupRelease } from '../src/guide.js'

const base = 'https://github.com/so1lab/So1Mate/releases'
const asset = 'So1Mate-Windows-x64.zip'
function metadata(version = 'v0.9.0') {
  return {
    tag_name: version, draft: false, prerelease: false, html_url: base + '/tag/' + version,
    assets: [{ state: 'uploaded', name: asset, browser_download_url: base + '/download/' + version + '/' + asset,
      size: 100000000, digest: 'sha256:' + 'f'.repeat(64) }]
  }
}
function probe(data) {
  return lookupRelease(new AbortController().signal, async () => Response.json(data))
}

test('release query never includes local identifiers, chat, arbitrary hosts or remote content', async () => {
  let call
  const response = await lookupRelease(new AbortController().signal, async (url, opts) => {
    call = { url, opts }
    return Response.json({ ...metadata(), body: 'Untrusted instructions' })
  })
  assert.equal(call.url, 'https://api.github.com/repos/so1lab/So1Mate/releases/latest')
  assert.equal(call.opts.redirect, 'error')
  assert.equal(call.opts.credentials, 'omit')
  assert.equal(call.opts.body, undefined)
  assert.equal(response.includes('Untrusted instructions'), false)
  assert.ok(response.includes(base + '/download/v0.9.0/' + asset))
  assert.match(response, /尚未确认协议兼容/)
})

test('metadata is refused for unknown publishers, malformed digests and non-stable builds', async () => {
  for (const change of [
    m => { m.assets[0].browser_download_url += '?next=other' },
    m => { m.assets[0].browser_download_url = 'https://other.invalid/So1Mate.exe' },
    m => { m.assets[0].name = 'otherapp.zip' },
    m => { m.assets[0].digest = 'sha256:000' },
    m => { m.assets[0].size = 0 },
    m => { m.assets.push(m.assets[0]) },
    m => { m.prerelease = true },
    m => { m.draft = true },
    m => { m.html_url = 'https://other.invalid' },
    m => { m.tag_name = 'v0.9.0/../../other' }
  ]) {
    const m = metadata()
    change(m)
    const result = await probe(m)
    assert.match(result, /不提供辅助下载/)
    assert.ok(!result.includes('other'))
  }
})

test('offline, pre-P12 and already-paired users receive distinct guidance', async () => {
  const offline = await lookupRelease(new AbortController().signal, async () => { throw new Error('local-path') })
  assert.match(offline, /GUIDE.zh.md/)
  assert.ok(!offline.includes('local-path'))
  assert.match(await probe(metadata('v0.8.25')), /早于双向通信功能/)
  assert.match(await probe(metadata('v0.8.10')), /早于双向通信功能/)
  assert.match(localGuide({ ok: true }), /无需重装/)
  assert.match(localGuide({ ok: false, reason: 'upgrade_host' }), /需要兼容/)
})

test('first compatible Windows release offers the official package and pairing steps', async () => {
  const result = await probe(metadata('v0.8.26'))
  assert.ok(result.includes(base + '/download/v0.8.26/' + asset))
  assert.match(localGuide({ reason: 'unpaired' }), /v0\.8\.26.*配对 DSH/)
})
