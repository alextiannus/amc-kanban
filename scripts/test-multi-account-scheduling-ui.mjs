import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { build } from 'esbuild'
import { chromium } from 'playwright'

const { outputFiles } = await build({
  stdin: { contents: `import { createRoot } from 'react-dom/client';
    import PostEditDrawer from './src/components/dashboard/PostEditDrawer';
    createRoot(document.getElementById('root')).render(<PostEditDrawer isOpen postId="original" brandId="brand" onClose={() => document.body.dataset.closed = 'yes'} onSuccess={() => {}} />);`, resolveDir: process.cwd(), loader: 'tsx' },
  bundle: true, write: false, platform: 'browser', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
})
const accounts = ['Instagram', 'TikTok', 'Facebook'].map(displayName => ({
  id: displayName.toLowerCase(), platformId: displayName.toLowerCase(), handle: `fixture-${displayName}`, displayName: `Test ${displayName}`,
}))
const scheduledAt = new Date(Math.floor(Date.now() / 60_000) * 60_000 + 86_400_000).toISOString()
const original = { id: 'original', accountId: 'instagram', account: accounts[0], caption: 'Scheduled restaurant video', status: 'scheduled', platformPostId: 'original-post', scheduledAt, assetRefs: [], hashtags: [] }
const copies = new Map()
const previousUpdates = []
const providerPosts = []
let tiktokUnavailable = true
let fixtureError
const server = createServer(async (request, response) => {
  const json = (data, status = 200) => { response.writeHead(status, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(data)) }
  try {
    const path = new URL(request.url, 'http://fixture').pathname
    if (path === '/') { response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return response.end('<div id="root"></div><script src="/app.js"></script>') }
    if (path === '/app.js') { response.writeHead(200, { 'Content-Type': 'text/javascript' }); return response.end(outputFiles[0].contents) }
    if (path.endsWith('/accounts')) return json({ accounts })
    if (path.endsWith('/drafts/original') && request.method === 'GET') return json({ draft: { ...original, mediaUrls: [`http://${request.headers.host}/fixture.mp4`] } })
    let raw = ''
    for await (const chunk of request) raw += chunk
    const input = raw ? JSON.parse(raw) : {}
    if (path.endsWith('/drafts/original')) {
      assert.equal(request.method, 'PATCH')
      previousUpdates.push(input)
      return json({ ok: true, draft: { ...original, ...input } })
    }
    if (path.endsWith('/drafts')) {
      assert.equal(request.method, 'POST')
      assert.equal(input.status, 'draft')
      assert.equal(input.scheduleFromDraftId, original.id)
      assert.equal(input.scheduledAt, scheduledAt)
      assert.equal(input.mediaUrls.length, 1)
      const initial = copies.get(input.accountId)
      if (initial) return json({ ok: true, draft: initial, replayed: true })
      const draft = { ...input, id: `copy-${input.accountId}` }
      copies.set(input.accountId, draft)
      return json({ ok: true, draft }, 201)
    }
    if (path.endsWith('/submit')) {
      const draft = [...copies.values()].find(copy => path.endsWith(`/${copy.id}/submit`))
      assert(draft, 'The original post must not be submitted again')
      assert.equal(input.initialSchedule, true)
      if (draft.accountId === 'tiktok' && tiktokUnavailable) return json({ code: 'POSTFAST_ACCOUNT_DISABLED', error: 'Fixture TikTok disconnected' }, 409)
      if (!draft.platformPostId) {
        providerPosts.push(draft.accountId)
        draft.status = 'scheduled'
        draft.platformPostId = `provider-${draft.id}`
      }
      return json({ ok: true, mode: 'scheduled', draft })
    }
    return json({ assets: [], scripts: [] })
  } catch (error) {
    fixtureError ||= error
    return json({ error: 'Fixture failed' }, 500)
  }
})

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const browser = await chromium.launch({ headless: true, channel: 'chrome' })
try {
  const page = await browser.newPage()
  const base = `http://127.0.0.1:${server.address().port}`
  await page.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort())
  await page.goto(base)
  const save = page.getByRole('button', { name: '保存修改', exact: true })
  await page.locator('button[title="Test TikTok"]').click()
  await page.locator('button[title="Test Facebook"]').click()
  await save.click()
  await page.getByText(/Fixture TikTok disconnected/).waitFor()
  await page.getByText(/Test Facebook · 已排期/).waitFor()
  assert.deepEqual(providerPosts, ['facebook'])
  tiktokUnavailable = false
  await save.click()
  await page.locator('body[data-closed="yes"]').waitFor()
  assert.ifError(fixtureError)
  assert.deepEqual(providerPosts, ['facebook', 'tiktok'])
  assert.equal(copies.size, 2)
  assert(previousUpdates.every(update => update.accountId === original.accountId))
  assert.equal(original.platformPostId, 'original-post')
  console.log('PASS Kanban scheduled edit: new platform submission, partial failure, safe retry, original schedule preserved')
} finally {
  await browser.close()
  await new Promise(resolve => server.close(resolve))
}
