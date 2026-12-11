import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import * as draftScheduling from '../src/lib/draftScheduling.ts'
import { SocialAccountBindingError } from '../src/lib/socialAccountIdentity.ts'
import { submitDraftSchedule } from '../src/lib/submitDraftSchedule.ts'
import * as shortVideoCarousel from '../src/lib/shortVideoCarousel.ts'

process.env.DATABASE_URL = 'postgresql://fixture:fixture@127.0.0.1:1/amc_schedule_fixture'
const { sanitizePostFastDraftControls } = await import('../src/lib/integrations/postfast.ts')
const shortVideoDraft = await import('../src/lib/shortVideoDraft.ts')

function loadRoute(file: string, dependencies: Record<string, unknown>) {
  const source = readFileSync(file, 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
  const module = { exports: {} as any }
  new Function('require', 'module', 'exports', outputText)((name: string) => {
    assert(name in dependencies, `Unexpected dependency: ${name}`)
    return dependencies[name]
  }, module, module.exports)
  return module.exports
}

const scheduledAt = new Date(Date.now() + 86_400_000)
const source = { id: 'original', brandId: 'brand', accountId: 'instagram', status: 'scheduled', platformPostId: 'ig-post', scheduledAt }
const drafts = new Map<string, any>([[source.id, source]])
const receipts = new Map<string, any>()
const accounts = new Map(['instagram', 'tiktok', 'facebook'].map(id => [id, { id, platformId: id, handle: id, brandId: 'brand' }]))
let autoPilot = true
const db = {
  brand: { findUnique: async () => ({ id: 'brand', autoPilot, postfastApiKey: 'fixture' }) },
  brandSubscription: { findFirst: async () => null },
  actionItem: { updateMany: async () => {}, upsert: async () => {} },
  socialAccount: { findFirst: async ({ where }: any) => where.brandId === 'brand' ? accounts.get(where.id) : null },
  contentDraft: {
    findFirst: async ({ where }: any) => {
      const draft = drafts.get(where.id)
      return draft?.brandId === where.brandId && (!where.accountId || where.accountId === draft.accountId) ? draft : null
    },
    create: async ({ data }: any) => {
      const draft = { ...data, id: `draft-${drafts.size}`, updatedAt: new Date(), account: accounts.get(data.accountId), assetRefs: [] }
      drafts.set(draft.id, draft)
      return draft
    },
    findUniqueOrThrow: async ({ where }: any) => drafts.get(where.id),
    update: async ({ where, data }: any) => {
      const draft = { ...drafts.get(where.id), ...data, updatedAt: new Date() }
      drafts.set(where.id, draft)
      return draft
    },
    updateMany: async ({ where, data }: any) => {
      const record = drafts.get(where.id)
      if (record?.updatedAt !== where.updatedAt || !where.status.in.includes(record.status) || record.platformPostId) return { count: 0 }
      await db.contentDraft.update({ where, data })
      return { count: 1 }
    },
  },
  idempotencyRecord: {
    findUnique: async ({ where }: any) => receipts.get(JSON.stringify(where.scope_key)),
    create: async ({ data }: any) => { receipts.set(JSON.stringify({ scope: data.scope, key: data.key }), data) },
  },
  $transaction: (work: (tx: unknown) => unknown) => work(db),
}
const dependencies = {
  'node:crypto': { createHash }, 'next/server': { NextResponse: { json: Response.json } },
  '@/lib/prisma': { prisma: db }, '@/lib/auth': { getSession: async () => ({ user: { id: 'owner' } }), extractApiKey: () => null },
  '@/lib/brandAccess': { canSessionWriteBrandProject: async () => true, canSessionAccessBrandProject: async () => true },
  '@/lib/socialAccountPlaceholder': { resolveDraftAccount: async (_tx: unknown, _brand: string, id: string) => accounts.get(id) },
  '@/lib/socialAccountIdentity': { SocialAccountBindingError }, '@/lib/socialAccountLocks': {}, '@/lib/videoDraftReceipt': {},
  '@/lib/integrations/huaweiObs': { persistDraftSnapshotToObs: async () => {} },
  '@/lib/compliance': { parseBrandComplianceConfig: async () => null },
  '@/lib/integrations/postfast': { sanitizePostFastDraftControls }, '@/lib/shortVideoCarousel': shortVideoCarousel,
  '@/lib/shortVideoDraft': shortVideoDraft, '@/lib/asset-library/covers': {}, '@/lib/audit': {}, '@/lib/events': {},
  '@/lib/brand-plan/creativeVisibility': {}, '@/lib/brand-plan/creativeRevisionContract': {}, '@/lib/calendarDraftQuery': {},
}
const { POST } = loadRoute('src/app/api/brands/[id]/drafts/route.ts', dependencies)
const path = '/api/brands/brand/drafts'
const payload = {
  caption: 'Same restaurant video', accountId: 'tiktok', mediaUrls: ['https://example.test/video.mp4'],
  scheduledAt: scheduledAt.toISOString(), status: 'draft', scheduleFromDraftId: source.id,
  postfastControls: { tiktokIsAigc: true },
}
const create = (value: unknown) => POST(new Request(`http://localhost${path}`, { method: 'POST', body: JSON.stringify(value) }), { params: Promise.resolve({ id: 'brand' }) })
const rejected = await create({ ...payload, status: 'scheduled', scheduleFromDraftId: undefined })
assert.equal(rejected.status, 422)
assert.equal((await rejected.json()).code, 'DRAFT_SCHEDULE_CONFIRMATION_REQUIRED')
const first = await create(payload)
assert.equal(first.status, 201)
const { draft: tiktok } = await first.json()
assert.equal(tiktok.status, 'draft')
assert.deepEqual(tiktok.mediaUrls, payload.mediaUrls)
assert.equal(tiktok.postfastControls.tiktokIsAigc, true)
const second = await create(payload)
assert.equal(second.status, 200)
assert.equal((await second.json()).draft.id, tiktok.id)
assert.equal(drafts.size, 2)
assert.equal((await create({ ...payload, caption: 'Different content' })).status, 409)
assert.equal(drafts.get(source.id).platformPostId, 'ig-post')

const stubSubmit = (data: unknown, status = 200): typeof fetch => async (url, init) => {
  assert.equal(url, `${path}/${tiktok.id}/submit`)
  assert.deepEqual(JSON.parse(String(init?.body)), { initialSchedule: true })
  return Response.json(data, { status })
}
const submitPath = `${path}/${tiktok.id}`
assert.deepEqual(await submitDraftSchedule(submitPath, stubSubmit({ ok: true, mode: 'scheduled' })), { mode: 'unknown' })
assert.deepEqual(await submitDraftSchedule(submitPath, stubSubmit({ ok: true, mode: 'scheduled', postId: 'tt-post' })), { mode: 'scheduled' })
assert.deepEqual(await submitDraftSchedule(submitPath, stubSubmit({ ok: true, mode: 'approval_required' })), { mode: 'approval_required' })
assert.deepEqual(await submitDraftSchedule(submitPath, stubSubmit({ ok: true, mode: 'queued', jobId: 'job' }, 202)), { mode: 'queued' })
assert.deepEqual(await submitDraftSchedule(submitPath, stubSubmit({ code: 'POSTFAST_RESULT_CONFIRMATION_REQUIRED' }, 409)), { mode: 'unknown' })
assert.deepEqual(await submitDraftSchedule(submitPath, stubSubmit({ error: 'Account disconnected' }, 422)), { mode: 'failed', error: 'Account disconnected' })

let connected = true
const providerRequests: any[] = []
const { submitDraftForDelivery } = loadRoute('src/lib/draftSubmission.ts', {
  ...dependencies,
  './daily-publishing/sources': { validateDailyDraft: async () => true }, './video-assistant/post-contract': {},
  '@/lib/draftScheduling': draftScheduling,
  '@/lib/postfastPublishAccount': { checkPostfastPublishAccount: async () => connected ? { success: true } : { success: false, status: 409, code: 'POSTFAST_ACCOUNT_DISABLED', error: 'Disconnected' } },
  '@/lib/socialAccountBinding': { SocialAccountBindingError, withBoundAccount: (_accountId: string, work: Function) => work({}, db) },
  '@/lib/integrations/postfast': {
    sanitizePostFastDraftControls,
    postfastDeletePost: async () => assert.fail('Initial schedules must never cancel a PostFast post'),
    postfastPublish: async (input: any) => { providerRequests.push(input); return { success: true, postId: `provider-${providerRequests.length}` } },
  },
  '@/lib/publishMedia': { buildPostfastMediaItems: () => [], buildPostfastCoverImage: () => undefined },
  '@/lib/publishMediaValidation': { validateDraftMediaForPlatform: async () => [] }, '@/lib/schedulingRecommendation': {},
  '@/lib/mediaPublishPolicy': { shouldValidateMediaForDraftDelivery: () => true },
  '@/lib/mediaValidation': { blockingMediaIssues: () => [], mediaValidationWarnings: () => [] },
  '@/lib/postfastDelivery': { findActivePostfastDeliveryJob: async () => null },
  '@/lib/audit': { writeAuditLog: async () => {} }, '@/lib/postfastDeliveryPolicy': { shouldQueuePostfastDelivery: () => false },
  '@/lib/syncDraftStatuses': { POSTFAST_RESULT_UNKNOWN: 'POSTFAST_RESULT_UNKNOWN' }, './feedbackService': { processDraftCuration: async () => {} },
})
const { PATCH } = loadRoute('src/app/api/brands/[id]/drafts/[draftId]/submit/route.ts', { ...dependencies, '@/lib/draftSubmission': { submitDraftForDelivery } })
const schedule = (id: string) => PATCH(new Request(`http://localhost${path}/${id}/submit`, { method: 'PATCH', body: JSON.stringify({ initialSchedule: true }) }), {
  params: Promise.resolve({ id: 'brand', draftId: id }),
})
connected = false
assert.equal((await schedule(tiktok.id)).status, 409)
assert.equal(providerRequests.length, 0)
connected = true
const scheduled = await schedule(tiktok.id)
assert.equal(scheduled.status, 200)
assert.equal((await scheduled.json()).draft.platformPostId, 'provider-1')
assert.equal((await schedule(tiktok.id)).status, 200, 'repeat reads the successful schedule')
assert.equal(providerRequests.length, 1)
assert.equal(providerRequests[0].accountId, 'tiktok')
assert.equal(providerRequests[0].scheduledAt, scheduledAt.toISOString())
assert.equal(drafts.get(source.id).platformPostId, 'ig-post')

const pending = (await (await create({ ...payload, accountId: 'facebook' })).json()).draft
autoPilot = false
assert.equal((await (await schedule(pending.id)).json()).mode, 'approval_required')
assert.equal(providerRequests.length, 1)
await db.contentDraft.update({ where: { id: pending.id }, data: { status: 'draft', scheduledAt: new Date(Date.now() - 1000) } })
const expired = await schedule(pending.id)
assert.equal(expired.status, 422)
assert.equal((await expired.json()).code, 'POST_SCHEDULE_EXPIRED')
assert.equal(drafts.get(pending.id).status, 'draft')
assert.equal(providerRequests.length, 1)
await db.contentDraft.update({ where: { id: pending.id }, data: { status: 'failed', deliveryFailureCode: 'POSTFAST_RESULT_UNKNOWN' } })
assert.equal((await schedule(pending.id)).status, 409)
assert.equal(draftScheduling.hasPostfastScheduleLeadTime(new Date(Date.now() - 1)), false)
console.log('PASS scheduled multi-account copy, deduplication, original post preservation and receipt handling')
