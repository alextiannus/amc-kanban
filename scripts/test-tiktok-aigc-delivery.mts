import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import ts from 'typescript'
import * as postContract from '../src/lib/video-assistant/post-contract.ts'
import * as draftScheduling from '../src/lib/draftScheduling.ts'

let job: any
let fail = true
const requests: any[] = []
const db: any = {
  brand: { findUnique: async ({ where, select }: any) => {
    const row: any = { id: 'brand', postfastApiKey: 'mock' }
    assert.equal(where.id, row.id)
    return Object.fromEntries(Object.keys(select).filter(key => select[key]).map(key => [key, row[key]]))
  } },
  socialAccount: { findFirst: async () => ({ id: 'account', unboundAt: null }) },
  contentDraft: { updateMany: async () => ({ count: 1 }), update: async ({ data }: any) => ({ id: 'draft', ...data }) },
  actionItem: { updateMany: async () => ({ count: 1 }) },
  postfastDeliveryJob: {
    findFirst: async () => null, findUnique: async () => null,
    create: async ({ data }: any) => (job = { id: 'job', attempts: 1, leaseToken: 'lease', ...data }),
    updateMany: async ({ data }: any) => { job = { ...job, ...data }; return { count: 1 } },
  },
  $transaction: async (task: any) => typeof task === 'function' ? task(db) : Promise.all(task),
}
const deps: Record<string, any> = {
  './daily-publishing/sources': { validateDailyDraft: async () => { throw new Error('Unexpected daily-draft validation in legacy queue fixture') } },
  './video-assistant/post-contract': postContract,
  './role-permissions/delegation': { requireActorPermission: async (_actorId: string, permission: string, brandId: string) => {
    assert.equal(permission, 'content.publish')
    assert.equal(brandId, 'brand')
  } },
  './role-permissions/store': { PolicyError: class extends Error {} },
  'node:crypto': { createHash, randomUUID },
  '@/lib/prisma': { prisma: db },
  '@/lib/socialAccountBinding': { lockAccountBinding: async () => {}, assertAccountBound: () => {} },
  '@/lib/socialAccountLocks': { lockBrandSync: async () => {} },
  '@/lib/shortVideoCarousel': { SHORT_VIDEO_CAROUSEL: 'SHORT_VIDEO_CAROUSEL' },
  '@/lib/draftScheduling': draftScheduling,
  '@/lib/integrations/huaweiObs': { persistDraftSnapshotToObs: async () => {} },
  '@/lib/syncDraftStatuses': { POSTFAST_RESULT_UNKNOWN: 'POSTFAST_RESULT_UNKNOWN' },
  './feedbackService': { processDraftCuration: async () => {} },
  '@/lib/integrations/postfast': {
    postfastPublish: async (input: any) => {
      requests.push(input)
      return fail ? { success: false, error: 'HTTP 503' } : { success: true, postId: 'post' }
    },
    postfastUploadPublicUrlStream: async () => { throw new Error('Stored upload must be reused') },
  },
}
const source = readFileSync(new URL('../src/lib/postfastDelivery.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source + '\nexport { processClaimedJob };', {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
const loaded = { exports: {} as any }
new Function('require', 'module', 'exports', compiled)((name: string) => {
  assert(name in deps, name)
  return deps[name]
}, loaded, loaded.exports)

for (const field of ['tiktokIsAigc', 'tiktokBrandOrganic']) {
  for (const enabled of [true, false, undefined]) {
    for (const immediate of [true, false]) {
      const publish = {
        platform: 'tiktok', accountId: 'account', caption: 'AI content', [field]: enabled,
        firstComment: 'Preserved', scheduledAt: new Date(Date.now() + 3600000).toISOString(),
        mediaItems: [{ storageKey: 'video/already-uploaded', metadata: { kind: 'video', sizeBytes: 80000000 } }],
      }
      await loaded.exports.enqueuePostfastDelivery({
        brandId: 'brand', draftId: 'draft', actorId: 'owner', draftUpdatedAt: new Date(),
        immediatePublish: immediate, scheduled: !immediate, publish,
      })
      assert.equal(job.payload.publish[field], enabled)
      publish[field] = !enabled // The job must own a snapshot, not reference mutable input.
      fail = true
      assert.equal(await loaded.exports.processClaimedJob(job, Date.now() + 120000), 'retried')
      assert.equal(job.payload.publish[field], enabled)
      fail = false
      job.payload.publish.brandId = 'stale-brand' // The persisted job scope overrides an old payload.
      assert.equal(await loaded.exports.processClaimedJob(job, Date.now() + 120000), 'succeeded')
      for (const input of requests.slice(-2)) {
        assert.equal(input.brandId, 'brand', 'initial and retried delivery must retain the job brand')
        assert.equal(input[field], enabled)
        assert.equal(input.firstComment, 'Preserved')
        assert.equal(input.mediaItems[0].storageKey, 'video/already-uploaded')
      }
    }
  }
}
console.log('PASS AIGC/own-brand queue snapshots and retry delivery for immediate/scheduled, on/off/legacy settings')

const future = new Date(Date.now() + 3600_000).toISOString()
await loaded.exports.enqueuePostfastDelivery({
  brandId: 'brand', draftId: 'draft', actorId: 'owner', draftUpdatedAt: new Date(),
  immediatePublish: false, scheduled: true, initialSchedule: true,
  publish: { platform: 'tiktok', accountId: 'account', caption: 'Scheduled content', scheduledAt: future, mediaItems: [] },
})
assert.equal(job.payload.initialSchedule, true)
const beforeExpired = requests.length
job.payload.publish.scheduledAt = new Date(Date.now() - 1000).toISOString()
assert.equal(await loaded.exports.processClaimedJob(job, Date.now() + 120000), 'failed')
assert.equal(job.lastErrorCode, 'POST_SCHEDULE_EXPIRED')
assert.equal(requests.length, beforeExpired, 'expired first schedules must not publish immediately')
