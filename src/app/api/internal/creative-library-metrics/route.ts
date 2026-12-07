import { timingSafeEqual } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { creativeWorkspace } from '@/lib/brand-plan/creativeRevisionContract'
import { creativeSourceId } from '@/lib/brand-plan/creativeVisibility'

type Engagement = {
  likes: number
  dislikes: number
  replications: number
  imports: number
  brands: number
  sources: number
}

type FeedbackRow = {
  id: string | null
  brandId: string | null
  brandName: string | null
  sourceId: string | null
  ideaId: string | null
  resourceId: string | null
  occurredAt: Date
  page: number
  total: number
}

const PAGE_SIZE = 20
const noStore = { headers: { 'Cache-Control': 'no-store' } }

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
  if (input.feedback !== undefined && (input.feedback !== 'like' && input.feedback !== 'dislike' ||
      !Number.isSafeInteger(input.page) || input.page < 1 || input.page > 2_147_483_647)) {
    return Response.json({ error: 'Invalid feedback page' }, { status: 400 })
  }

  // AuditLog uses Prisma's UTC timestamp without time zone. Cast both bounds explicitly.
  const actions = Prisma.sql`
    WITH actions AS (
      SELECT id, action, "timestamp" AS occurred_at, "resourceId" AS resource_id,
        metadata->>'brandId' AS brand_id, metadata->>'ideaId' AS idea_id,
        CASE WHEN action IN ('CREATIVE_LIBRARY_IMPORTED','BRAINSTORM_DECISION_SAVED') THEN "resourceId"
          ELSE nullif(metadata->>'sourceId','') END AS source_id,
        CASE WHEN (action IN ('BRAINSTORM_DECISION_SAVED','RETURNED_CREATIVE_DECISION_SAVED')
            AND metadata->>'decision'='like') OR action='BRAND_IDEA_SELECTED' THEN 'like'
          WHEN (action='BRAINSTORM_DECISION_SAVED' AND metadata->>'decision'='dislike')
            OR action='CALENDAR_CREATIVE_DISLIKED' THEN 'dislike'
        END AS feedback
      FROM "AuditLog"
      WHERE "timestamp" >= (${input.startAt}::timestamptz AT TIME ZONE 'UTC')
        AND "timestamp" < (${input.endAt}::timestamptz AT TIME ZONE 'UTC')
        AND "resourceType"='BrandCreative' AND "actorType"='HUMAN'
        AND action IN ('BRAINSTORM_DECISION_SAVED','RETURNED_CREATIVE_DECISION_SAVED','BRAND_IDEA_SELECTED',
          'CALENDAR_CREATIVE_DISLIKED','CREATIVE_REPLICATION_COPIED','CREATIVE_LIBRARY_IMPORTED')
        AND (${input.brandIds === null} OR metadata->>'brandId' IN
          (SELECT jsonb_array_elements_text(${JSON.stringify(input.brandIds ?? [])}::jsonb)))
    )`
  if (input.feedback !== undefined) return listFeedback(actions, input.feedback, input.page)

  const [summary]: Engagement[] = await prisma.$queryRaw(Prisma.sql`
    ${actions}
    SELECT count(*) FILTER (WHERE feedback='like')::int AS likes,
      count(*) FILTER (WHERE feedback='dislike')::int AS dislikes,
      count(*) FILTER (WHERE action='CREATIVE_REPLICATION_COPIED')::int AS replications,
      count(*) FILTER (WHERE action='CREATIVE_LIBRARY_IMPORTED')::int AS imports,
      count(DISTINCT brand_id) FILTER (WHERE action IN ('CREATIVE_REPLICATION_COPIED','CREATIVE_LIBRARY_IMPORTED'))::int AS brands,
      count(DISTINCT source_id) FILTER (WHERE action IN ('CREATIVE_REPLICATION_COPIED','CREATIVE_LIBRARY_IMPORTED'))::int AS sources
    FROM actions`)
  const favorites = await prisma.brandMarketingSolution.count({
    where: {
      kind: 'CREATIVE_FAVORITE', status: 'SAVED',
      createdAt: { gte: new Date(input.startAt), lt: new Date(input.endAt) },
      ...(input.brandIds === null ? {} : { brandId: { in: input.brandIds } }),
    },
  })

  return Response.json({ ...summary, favorites }, noStore)
}

async function listFeedback(actions: Prisma.Sql, feedback: 'like' | 'dislike', requestedPage: number) {
  const rows: FeedbackRow[] = await prisma.$queryRaw(Prisma.sql`
    ${actions}, filtered AS (SELECT * FROM actions WHERE feedback=${feedback}),
    totals AS (SELECT count(*)::int AS total FROM filtered),
    page AS (SELECT total, least(${requestedPage}::int, greatest(1, ceil(total::numeric / ${PAGE_SIZE})::int)) AS page FROM totals)
    SELECT page.total, page.page, event.id, event.brand_id AS "brandId", brand.name AS "brandName",
      event.source_id AS "sourceId", event.idea_id AS "ideaId", event.resource_id AS "resourceId",
      event.occurred_at AT TIME ZONE 'UTC' AS "occurredAt"
    FROM page
    LEFT JOIN LATERAL (
      SELECT * FROM filtered ORDER BY occurred_at DESC, id DESC
      LIMIT ${PAGE_SIZE} OFFSET ((page.page - 1)::bigint * ${PAGE_SIZE})
    ) event ON true
    LEFT JOIN "Brand" brand ON brand.id=event.brand_id
    ORDER BY event.occurred_at DESC, event.id DESC`)
  const events = rows.filter(row => row.id !== null)
  await resolveHistoricalSources(events)
  const { total, page } = rows[0]
  const items = events.map(({ id, brandName, sourceId, occurredAt }) => ({ id, brandName, sourceId, occurredAt }))
  return Response.json({ items, total, page, pageSize: PAGE_SIZE, totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)) }, noStore)
}

async function resolveHistoricalSources(events: FeedbackRow[]) {
  const legacyIdeas = events.filter(event => !event.sourceId && event.brandId && event.ideaId &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(event.ideaId))
  if (legacyIdeas.length) {
    const keys = legacyIdeas.map(({ brandId, ideaId }) => ({ brand_id: brandId, idea_id: ideaId }))
    const ideas: Array<{ brandId: string; ideaId: string; sourceId: string }> = await prisma.$queryRaw`
      SELECT i.brand_id AS "brandId", i.id::text AS "ideaId", i.source_id AS "sourceId"
      FROM jsonb_to_recordset(${JSON.stringify(keys)}::jsonb) AS wanted(brand_id text, idea_id uuid)
      JOIN amc_iaic.brand_ideas i ON i.id=wanted.idea_id AND i.brand_id=wanted.brand_id`
    for (const event of legacyIdeas) {
      event.sourceId = ideas.find(idea => idea.brandId === event.brandId && idea.ideaId === event.ideaId)?.sourceId ?? null
    }
  }

  const unresolved = events.filter(event => !event.sourceId && event.brandId && event.resourceId)
  const brandIds = [...new Set(unresolved.map(event => event.brandId!))]
  if (!brandIds.length) return
  const knowledge = await prisma.brandKnowledge.findMany({
    where: { brandId: { in: brandIds } },
    select: { brandId: true, brandPlan: true, marketingSolution: true },
  })
  const workspaces = new Map<string, unknown[]>(knowledge.map((value: { brandId: string }) => [
    value.brandId, Object.values(creativeWorkspace(value).publishingCalendar?.months ?? {}).flat(),
  ]))
  for (const event of unresolved) {
    const candidates = workspaces.get(event.brandId!)?.filter((item: any) => item?.id === event.resourceId)
    if (candidates?.length === 1) event.sourceId = creativeSourceId(candidates[0])
  }
}

function isIsoInstant(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value
}
