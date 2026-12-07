import { timingSafeEqual } from 'node:crypto'
import { prisma } from '@/lib/prisma'

type Engagement = {
  likes: number
  dislikes: number
  replications: number
  imports: number
  brands: number
  sources: number
}

export async function POST(request: Request) {
  const expected = Buffer.from(process.env.CONTENT_SERVICE_INTERNAL_TOKEN?.trim() || '')
  const token = Buffer.from(request.headers.get('x-content-service-token') || '')
  if (!expected.length || token.length !== expected.length || !timingSafeEqual(expected, token)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const input = await request.json().catch(() => null)
  if (!input || !isIsoInstant(input.startAt) || !isIsoInstant(input.endAt) || input.startAt >= input.endAt ||
      (input.brandIds !== null && (!Array.isArray(input.brandIds) ||
        !input.brandIds.every((id: unknown) => typeof id === 'string' && id.length > 0)))) {
    return Response.json({ error: 'Invalid metrics period or brand scope' }, { status: 400 })
  }

  // AuditLog uses Prisma's UTC timestamp without time zone. Cast both bounds explicitly.
  const [summary] = await prisma.$queryRaw<Engagement[]>`
    WITH actions AS (
      SELECT action, metadata->>'brandId' AS brand_id, metadata->>'decision' AS decision,
        CASE WHEN action='CREATIVE_LIBRARY_IMPORTED' THEN "resourceId"
          ELSE nullif(metadata->>'sourceId','') END AS source_id
      FROM "AuditLog"
      WHERE "timestamp" >= (${input.startAt}::timestamptz AT TIME ZONE 'UTC')
        AND "timestamp" < (${input.endAt}::timestamptz AT TIME ZONE 'UTC')
        AND "resourceType"='BrandCreative' AND "actorType"='HUMAN'
        AND action IN ('BRAINSTORM_DECISION_SAVED','RETURNED_CREATIVE_DECISION_SAVED','BRAND_IDEA_SELECTED',
          'CALENDAR_CREATIVE_DISLIKED','CREATIVE_REPLICATION_COPIED','CREATIVE_LIBRARY_IMPORTED')
        AND (${input.brandIds === null} OR metadata->>'brandId' IN
          (SELECT jsonb_array_elements_text(${JSON.stringify(input.brandIds ?? [])}::jsonb)))
    )
    SELECT count(*) FILTER (WHERE (action IN ('BRAINSTORM_DECISION_SAVED','RETURNED_CREATIVE_DECISION_SAVED')
        AND decision='like') OR action='BRAND_IDEA_SELECTED')::int AS likes,
      count(*) FILTER (WHERE (action='BRAINSTORM_DECISION_SAVED' AND decision='dislike')
        OR action='CALENDAR_CREATIVE_DISLIKED')::int AS dislikes,
      count(*) FILTER (WHERE action='CREATIVE_REPLICATION_COPIED')::int AS replications,
      count(*) FILTER (WHERE action='CREATIVE_LIBRARY_IMPORTED')::int AS imports,
      count(DISTINCT brand_id) FILTER (WHERE action IN ('CREATIVE_REPLICATION_COPIED','CREATIVE_LIBRARY_IMPORTED'))::int AS brands,
      count(DISTINCT source_id) FILTER (WHERE action IN ('CREATIVE_REPLICATION_COPIED','CREATIVE_LIBRARY_IMPORTED'))::int AS sources
    FROM actions`
  const favorites = await prisma.brandMarketingSolution.count({
    where: {
      kind: 'CREATIVE_FAVORITE', status: 'SAVED',
      createdAt: { gte: new Date(input.startAt), lt: new Date(input.endAt) },
      ...(input.brandIds === null ? {} : { brandId: { in: input.brandIds } }),
    },
  })

  return Response.json({ ...summary, favorites }, { headers: { 'Cache-Control': 'no-store' } })
}

function isIsoInstant(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value
}
