import assert from 'node:assert/strict'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
const mockPrisma = {
  $extends: () => mockPrisma,
  async $queryRaw(strings: TemplateStringsArray, ...params: unknown[]) {
    const sql = strings.reduce((query, part, index) => query + (index ? '$' + index : '') + part, '')
    return (await db.query(sql, params)).rows
  },
  brandMarketingSolution: {
    async count({ where }: { where: { kind: string; status: string; createdAt: { gte: Date; lt: Date }; brandId?: { in: string[] } } }) {
      const result = await db.query<{ count: number }>(`select count(*)::int as count from favorites
        where kind=$1 and status=$2 and created_at >= $3 and created_at < $4
          and ($5::text[] is null or brand_id=any($5::text[]))`,
      [where.kind, where.status, where.createdAt.gte.toISOString(), where.createdAt.lt.toISOString(), where.brandId?.in ?? null])
      return result.rows[0].count
    },
  },
}
;(globalThis as any).prisma = mockPrisma
process.env.CONTENT_SERVICE_INTERNAL_TOKEN = 'fixture-token'
const { POST } = await import('../src/app/api/internal/creative-library-metrics/route.ts')
const period = { startAt: '2026-11-29T16:00:00.000Z', endAt: '2026-12-06T16:00:00.000Z' }
const request = (brandIds: unknown, token = 'fixture-token') => new Request('http://kanban.fixture/api/internal/creative-library-metrics', {
  method: 'POST', headers: { 'x-content-service-token': token, 'Content-Type': 'application/json' },
  body: JSON.stringify({ ...period, brandIds }),
})

try {
  await db.exec(`create table "AuditLog" (
    "timestamp" timestamp not null, action text not null, "resourceId" text not null,
    "resourceType" text not null default 'BrandCreative', "actorType" text not null default 'HUMAN', metadata jsonb
  ); create table favorites(kind text, status text, created_at timestamptz, brand_id text);`)
  await db.exec(`insert into "AuditLog" ("timestamp", action, "resourceId", metadata) values
    ('2026-11-29 15:59:59.999', 'BRAINSTORM_DECISION_SAVED', 'old', '{"decision":"like","brandId":"a"}'),
    ('2026-11-29 16:00:00', 'BRAINSTORM_DECISION_SAVED', 'cre_one', '{"decision":"like","brandId":"a"}'),
    ('2026-12-01 12:00:00', 'RETURNED_CREATIVE_DECISION_SAVED', 'creative_one', '{"decision":"like","brandId":"b"}'),
    ('2026-12-02 12:00:00', 'BRAND_IDEA_SELECTED', 'creative_two', '{"brandId":"b"}'),
    ('2026-12-03 12:00:00', 'CALENDAR_CREATIVE_DISLIKED', 'creative_three', '{"sourceId":"cre_two","brandId":"b"}'),
    ('2026-12-03 12:00:00', 'CREATIVE_LIBRARY_IMPORTED', 'cre_one', '{"brandId":"a"}'),
    ('2026-12-04 12:00:00', 'CREATIVE_REPLICATION_COPIED', 'copy_one', '{"sourceId":"cre_one","brandId":"a"}'),
    ('2026-12-04 12:00:00', 'CREATIVE_REPLICATION_COPIED', 'copy_two', '{"sourceId":"cre_two","brandId":"b"}'),
    ('2026-12-06 16:00:00', 'CREATIVE_REPLICATION_COPIED', 'copy_next', '{"sourceId":"cre_next","brandId":"a"}');
    insert into favorites values ('CREATIVE_FAVORITE','SAVED','2026-12-04 12:00:00+00','b');`)
  assert.equal((await POST(request(null, 'wrong-token'))).status, 401)
  assert.equal((await POST(request('a'))).status, 400)
  const all = await POST(request(null))
  assert.equal(all.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await all.json(), { likes: 3, dislikes: 1, imports: 1, replications: 2, sources: 2, brands: 2, favorites: 1 })
  assert.deepEqual(await (await POST(request(['a']))).json(), { likes: 1, dislikes: 0, imports: 1, replications: 1, sources: 1, brands: 1, favorites: 0 })
  assert.deepEqual(await (await POST(request([]))).json(), { likes: 0, dislikes: 0, imports: 0, replications: 0, sources: 0, brands: 0, favorites: 0 })
  console.log('Creative library engagement authentication, period boundaries and brand scoping passed')
} finally {
  await db.close()
}
