import { prepareCoverAssets, markDraftCover } from '@/lib/asset-library/covers'
import {returnedCreativePlaceholderFilters} from '@/lib/brand-plan/creativeVisibility'
import {creativeWorkspace} from '@/lib/brand-plan/creativeRevisionContract'
import { resolveDraftAccount, draftPlatform } from '@/lib/socialAccountPlaceholder'
import { lockBrandSync } from '@/lib/socialAccountLocks'
import { SocialAccountBindingError } from '@/lib/socialAccountIdentity'
import { videoDraftReceipt } from '@/lib/videoDraftReceipt'
import { NextResponse } from 'next/server'
import { getSession, extractApiKey, getAgentFromApiKey } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { canSessionAccessBrandProject, canSessionWriteBrandProject } from '@/lib/brandAccess'
import { persistDraftSnapshotToObs } from '@/lib/integrations/huaweiObs'
import { parseBrandComplianceConfig, validateContentCompliance } from '@/lib/compliance'
import { SHORT_VIDEO_CAROUSEL } from '@/lib/shortVideoCarousel'
import { parseDraftMediaMode, ShortVideoDraftError, validateShortVideoDraft } from '@/lib/shortVideoDraft'
import { actorFromContext, writeAuditLog } from '@/lib/audit'
import { eventEmitter } from '@/lib/events'
import { sanitizePostFastDraftControls } from '@/lib/integrations/postfast'
import { calendarDraftQuery } from '@/lib/calendarDraftQuery'
import { createHash } from 'node:crypto'

const DRAFT_SELECT = {
  id: true,
  brandId: true,
  accountId: true,
  gbpLocationId: true,
  instagramPublishType: true,
  mediaMode: true,
  postfastControls: true,
  caption: true,
  captionLang: true,
  mediaUrls: true,
  coverAssetId: true,
  coverAsset: true,
  hashtags: true,
  scheduledAt: true,
  status: true,
  agentId: true,
  agentNote: true,
  rejectionNote: true,
  platformPostId: true,
  postUrl: true,
  publishedAt: true,
  deliveryFailureCode: true,
  deliveryFailureAt: true,
  creativeHooks: true,
  viralCopyScriptId: true,
  viralCopyScriptVersionId: true,
  viralCopyScriptName: true,
  viralCopyScriptSelection: true,
  viralCopyScriptProvenance: true,
  viralCopyExperimentId: true,
  viralCopyExperimentAssignmentId: true,
  viralCopyExperimentArm: true,
  viralCopyExperimentOverridden: true,
  viralCopyExperimentExcluded: true,
  createdAt: true,
  updatedAt: true,
  account: { select: { id: true, platformId: true, handle: true, displayName: true } },
  assetRefs: {
    orderBy: { order: 'asc' as const },
    include: { asset: true },
  },
  postfastDeliveryJobs: {
    orderBy: { createdAt: 'desc' as const },
    take: 1,
    select: {
      id: true,
      status: true,
      attempts: true,
      nextAttemptAt: true,
      lastErrorCode: true,
      lastErrorMessage: true,
      createdAt: true,
      updatedAt: true,
    },
  },
} as const

const DRAFT_STATUSES = new Set([
  'draft',
  'planned_unimplemented',
  'pending_review',
  'approved',
  'scheduled',
  'publishing',
  'published',
  'rejected',
  'failed',
  'archived',
])

type Params = { params: Promise<{ id: string }> }

async function getActor(request: Request) {
  const session = await getSession()
  const apiKey = extractApiKey(request)
  const authenticatedAgent = apiKey ? await getAgentFromApiKey(apiKey) : null
  if (apiKey && !authenticatedAgent) return null
  if (authenticatedAgent) return { id: authenticatedAgent.id, type: authenticatedAgent.type, role: authenticatedAgent.role, userRoles: authenticatedAgent.userRoles ?? [] }
  if (session?.user) return { id: session.user.id, type: session.user.type ?? 'HUMAN', role: session.user.role, userRoles: session.user.userRoles ?? [] }
  return null
}

function normalizeStringArray(value: unknown) {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean)
    : []
}

function isGooglePlatform(platformId?: string | null) {
  return ['google', 'google_business', 'google_maps', 'google_map', 'google_business_profile', 'google_my_business', 'gbp', 'gmb']
    .includes(String(platformId ?? '').toLowerCase().trim())
}

function optionalInstagramPublishType(value: unknown) {
  if (value === undefined || value === null || value === '') return null
  return value === 'TIMELINE' || value === 'REEL' || value === 'STORY' ? value : false
}

async function ensureAccess(request: Request, brandId: string) {
  const actor = await getActor(request)
  if (!actor) return null
  if (actor.role === 'ADMIN' || actor.userRoles.includes('ADMIN') || actor.userRoles.includes('AMC_PRINCIPAL')) {
    const brand = await prisma.brand.findUnique({ where: { id: brandId }, select: { id: true } })
    return brand ? actor : null
  }
  const ok = await canSessionAccessBrandProject(brandId, actor.id, actor.type, actor.role)
  return ok ? actor : null
}

async function ensureWriteAccess(request: Request, brandId: string) {
  const actor = await getActor(request)
  if (!actor) return null
  if (actor.role === 'ADMIN' || actor.userRoles.includes('ADMIN') || actor.userRoles.includes('AMC_PRINCIPAL')) {
    const brand = await prisma.brand.findUnique({ where: { id: brandId }, select: { id: true } })
    return brand ? actor : null
  }
  const ok = await canSessionWriteBrandProject(brandId, actor.id, actor.type)
  return ok ? actor : null
}

export async function GET(request: Request, { params }: Params) {
  const { id: brandId } = await params
  const actor = await ensureAccess(request, brandId)
  if (!actor) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const url = new URL(request.url)
  const status = url.searchParams.get('status') || ''
  const q = (url.searchParams.get('q') || '').trim()
  let calendar: ReturnType<typeof calendarDraftQuery>
  try {
    calendar = calendarDraftQuery(url.searchParams)
  } catch {
    return NextResponse.json({ error: 'Invalid calendar range or page' }, { status: 400 })
  }
  if (status && !DRAFT_STATUSES.has(status)) {
    return NextResponse.json({ error: 'Invalid draft status' }, { status: 400 })
  }

  const knowledge=await prisma.brandKnowledge.findUnique({where:{brandId},select:{marketingSolution:true,brandPlan:true}})
  const returnedPlaceholders=returnedCreativePlaceholderFilters(creativeWorkspace(knowledge))
  const [drafts, groupedCounts] = await prisma.$transaction([
    prisma.contentDraft.findMany({
      where: {
        brandId,
        ...(returnedPlaceholders.length?{NOT:{OR:returnedPlaceholders}}:{}),
        ...(calendar ? { AND: [calendar.where] } : {}),
        ...(status ? { status } : {}),
        ...(q ? {
          OR: [
            { caption: { contains: q, mode: 'insensitive' } },
            { hashtags: { has: q } },
          ],
        } : {}),
      },
      select: DRAFT_SELECT,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: 100,
      ...(calendar ? { skip: (calendar.page - 1) * calendar.pageSize } : {}),
    }),
    prisma.contentDraft.groupBy({
      by: ['status'],
      where: {
        brandId,
        ...(returnedPlaceholders.length?{NOT:{OR:returnedPlaceholders}}:{}),
        ...(calendar ? {
          AND: [calendar.where],
          ...(status ? { status } : {}),
          ...(q ? { OR: [{ caption: { contains: q, mode: 'insensitive' } }, { hashtags: { has: q } }] } : {}),
        } : {}),
      },
      _count: { _all: true },
    }),
  ])
  const countRows = groupedCounts as Array<{ status: string; _count: { _all: number } }>
  const counts = Object.fromEntries(
    countRows.map((item) => [item.status, item._count._all]),
  )
  counts.all = countRows.reduce((sum, item) => sum + item._count._all, 0)

  // Month browsing reads stored records only; avoid external URL lookups per page.
  if (calendar) {
    return NextResponse.json({
      drafts,
      counts,
      pagination: {
        page: calendar.page,
        pageSize: calendar.pageSize,
        total: counts.all,
        hasMore: calendar.page * calendar.pageSize < counts.all,
      },
    })
  }

  // Dynamically resolve postUrl for published drafts that don't have it in the database
  const needsUrlResolution = drafts.some((d: any) => d.status === 'published' && d.platformPostId && !d.postUrl)
  let resolvedDrafts = drafts.map((d: any) => ({ ...d, postUrl: d.postUrl ?? undefined as string | undefined }))

  if (needsUrlResolution) {
    const brand = await prisma.brand.findUnique({ where: { id: brandId }, select: { postfastApiKey: true } })
    if (brand?.postfastApiKey) {
      const { postfastListPosts } = await import('@/lib/integrations/postfast')
      const pfResult = await postfastListPosts(brand.postfastApiKey, { status: 'published' })
      if (pfResult.success) {
        // Build resolved drafts and collect cache updates
        const urlsToCache: { id: string; postUrl: string }[] = []
        resolvedDrafts = drafts.map((d: any) => {
          if (d.status === 'published' && d.platformPostId) {
            if (d.postUrl) return { ...d, postUrl: d.postUrl }
            const pfPost = pfResult.posts.find((p: any) => p.id === d.platformPostId)
            const resolvedUrl = pfPost?.postUrl
            if (resolvedUrl) urlsToCache.push({ id: d.id, postUrl: resolvedUrl })
            return { ...d, postUrl: resolvedUrl }
          }
          return { ...d, postUrl: d.postUrl ?? undefined }
        })
        // Batch-cache resolved URLs in a single transaction (fire & forget)
        if (urlsToCache.length > 0) {
          prisma.$transaction(
            urlsToCache.map(({ id, postUrl }) =>
              prisma.contentDraft.update({ where: { id }, data: { postUrl } })
            )
          ).catch((err: any) => console.error('Failed to batch-cache draft postUrls:', err))
        }
      }
    }
  }


  return NextResponse.json({ drafts: resolvedDrafts, counts })
}

async function createDraft(request: Request, { params }: Params) {
  const { id: brandId } = await params
  const actor = await ensureWriteAccess(request, brandId)
  if (!actor) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const body = await request.json().catch(() => ({}))
  const caption = typeof body.caption === 'string' ? body.caption.trim() : ''
  if (!caption) return NextResponse.json({ error: 'caption is required' }, { status: 400 })

  // Run compliance checks on caption before creating draft
  const complianceConfig = await parseBrandComplianceConfig(brandId)
  if (complianceConfig) {
    const validation = validateContentCompliance(caption, complianceConfig)
    if (!validation.isValid) {
      return NextResponse.json(
        { error: `内容包含品牌违禁词: ${validation.matchedProhibitedWords.join(', ')}，请调整后重新提交。` },
        { status: 400 }
      )
    }
  }

  let accountId = typeof body.accountId === 'string' && body.accountId ? body.accountId : ''
  if (!accountId) return NextResponse.json({ error: 'accountId is required' }, { status: 400 })

  const draftAccount = accountId.startsWith('unconfigured_')
    ? { platformId: draftPlatform(accountId.slice('unconfigured_'.length)) }
    : await prisma.socialAccount.findFirst({ where: { unboundAt: null, id: accountId, brandId }, select: { platformId: true } })
  if (!draftAccount) return NextResponse.json({ error: 'accountId is invalid for this brand' }, { status: 400 })
  if (body.gbpLocationId !== undefined && body.gbpLocationId !== null && typeof body.gbpLocationId !== 'string') {
    return NextResponse.json({ error: 'gbpLocationId must be a string or null' }, { status: 400 })
  }
  const gbpLocationId = isGooglePlatform(draftAccount.platformId)
    ? optionalString(body.gbpLocationId)
    : null
  const instagramPublishType = optionalInstagramPublishType(body.instagramPublishType)
  const mediaMode = parseDraftMediaMode(body.mediaMode)
  if (mediaMode === false) return NextResponse.json({ error: 'Invalid mediaMode' }, { status: 400 })
  if (instagramPublishType === false) {
    return NextResponse.json({ error: 'instagramPublishType must be TIMELINE, REEL, STORY, or null' }, { status: 400 })
  }
  const parsedPostfastControls = sanitizePostFastDraftControls(body.postfastControls)
  if (parsedPostfastControls.error) return NextResponse.json({ error: parsedPostfastControls.error }, { status: 400 })

  const assetIds = normalizeStringArray(body.assetIds)
  if (body.coverAssetId !== undefined && body.coverAssetId !== null && typeof body.coverAssetId !== 'string') {
    return NextResponse.json({ error: 'coverAssetId must be a string or null' }, { status: 400 })
  }
  const coverAssetId = typeof body.coverAssetId === 'string' ? body.coverAssetId.trim() : ''
  const coverAsset = coverAssetId
    ? await prisma.mediaAsset.findFirst({
        where: { id: coverAssetId, brandId, mimeType: { in: ['image/jpeg', 'image/png'] } },
        select: { id: true, aiTags: true },
      })
    : null
  if (coverAssetId && !coverAsset) {
    return NextResponse.json({ error: 'coverAssetId must reference a JPEG or PNG image in this brand' }, { status: 400 })
  }
  let coverProof: Awaited<ReturnType<typeof prepareCoverAssets>>[number] | null = null
  if (coverAsset) {
    try { [coverProof] = await prepareCoverAssets(prisma, brandId, [coverAsset.id]) }
    catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: (e as { status?: number }).status || 422 }) }
  }
  const status = typeof body.status === 'string' ? body.status : 'draft'
  const mediaUrls = normalizeStringArray(body.mediaUrls)
  if (!DRAFT_STATUSES.has(status)) {
    return NextResponse.json({ error: 'Invalid draft status' }, { status: 400 })
  }
  const scheduledAt = typeof body.scheduledAt === 'string' && body.scheduledAt ? new Date(body.scheduledAt) : null
  if (scheduledAt && Number.isNaN(scheduledAt.getTime())) {
    return NextResponse.json({ error: 'scheduledAt must be a valid date' }, { status: 400 })
  }
  const isPublishedStatus = status === 'published' || status === 'done'
  const publishedAt = normalizeOptionalPastDate(body.publishedAt, isPublishedStatus ? new Date() : null)
  if (publishedAt === false) {
    return NextResponse.json({ error: 'publishedAt must be a valid past date' }, { status: 400 })
  }
  const postUrl = normalizeOptionalHttpUrl(body.postUrl)
  if (postUrl === false) {
    return NextResponse.json({ error: 'postUrl must be an http(s) URL or null' }, { status: 400 })
  }
  const platformPostId = optionalString(body.platformPostId)
  if (status === 'scheduled' && !platformPostId) {
    return NextResponse.json({ code: 'DRAFT_SCHEDULE_CONFIRMATION_REQUIRED', error: '请提交排期并等待 PostFast 确认。' }, { status: 422 })
  }
  const scheduleFromDraftId = optionalString(body.scheduleFromDraftId)
  if (body.scheduleFromDraftId !== undefined && (!scheduleFromDraftId || status !== 'draft' || !scheduledAt || platformPostId || postUrl || publishedAt || body.videoJobId !== undefined || body.createTask === true)) {
    return NextResponse.json({ error: '添加排期账号需要原帖、排期时间和未提交的草稿。' }, { status: 422 })
  }
  if (mediaMode === SHORT_VIDEO_CAROUSEL && ['pending_review', 'scheduled', 'publishing'].includes(status)) {
    try {
      await validateShortVideoDraft(prisma, {
        platform: draftAccount.platformId, brandId, mediaUrls, assetIds, status, instagramPublishType, verifyReadable: true,
      })
    } catch (error) {
      if (error instanceof ShortVideoDraftError) return NextResponse.json({ error: error.message }, { status: 422 })
      throw error
    }
  }

  let newTask: any = null

  const videoJobId = typeof body.videoJobId === 'string' ? body.videoJobId.trim() : ''
  if (body.videoJobId !== undefined && (!videoJobId || videoJobId.length > 200 || status !== 'draft')) {
    return NextResponse.json({ error: 'videoJobId requires a draft-only save' }, { status: 400 })
  }
  let videoReplay = false
  let scheduleReplay = false
  const draft = await prisma.$transaction(async (tx: any) => {
    const boundAccount = await resolveDraftAccount(tx, brandId, accountId, status === 'draft' && !scheduledAt && !publishedAt && !platformPostId && !postUrl && body.createTask !== true)
    if (mediaMode === SHORT_VIDEO_CAROUSEL) {
      await validateShortVideoDraft(tx, { platform: boundAccount.platformId, brandId, mediaUrls, assetIds, status, instagramPublishType })
    }
    accountId = boundAccount.id
    body.accountId = accountId
    const scheduleKey = scheduleFromDraftId && scheduledAt
      ? createHash('sha256').update(JSON.stringify([scheduleFromDraftId, accountId, scheduledAt.toISOString()])).digest('hex')
      : null
    const scheduleScope = `draft-schedule-copy:${brandId}`
    const scheduleRequestHash = scheduleKey && createHash('sha256').update(JSON.stringify({
      caption, mediaUrls, assetIds, coverAssetId, gbpLocationId, mediaMode, instagramPublishType,
      controls: parsedPostfastControls.controls, hashtags: normalizeStringArray(body.hashtags),
    })).digest('hex')
    if (scheduleKey && scheduledAt) {
      const record = await tx.idempotencyRecord.findUnique({ where: { scope_key: { scope: scheduleScope, key: scheduleKey } } })
      if (record) {
        const existing = typeof record.response?.draftId === 'string' && await tx.contentDraft.findFirst({
          where: { id: record.response.draftId, brandId, accountId }, select: DRAFT_SELECT,
        })
        if (!existing || record.requestHash !== scheduleRequestHash || existing.scheduledAt?.getTime() !== scheduledAt.getTime()) {
          throw new SocialAccountBindingError('该账号已有排期草稿，请从草稿列表核对或编辑后重试。', 409, 'SCHEDULE_COPY_CHANGED')
        }
        scheduleReplay = true
        return existing
      }
      const source = await tx.contentDraft.findFirst({ where: { id: scheduleFromDraftId, brandId }, select: { accountId: true } })
      if (!source || source.accountId === accountId) throw new SocialAccountBindingError('请选择原帖以外的发布账号。', 422, 'SCHEDULE_COPY_SOURCE_INVALID')
    }
    if (videoJobId) {
      const receipt = await videoDraftReceipt(tx, brandId, videoJobId, normalizeStringArray(body.mediaUrls), accountId)
      if ('error' in receipt) return { videoError: receipt.error, status: receipt.status }
      if (receipt.existingId) {
        videoReplay = true
        return tx.contentDraft.findUniqueOrThrow({ where: { id: receipt.existingId }, select: DRAFT_SELECT })
      }
      body.agentNote = [receipt.marker, typeof body.agentNote === 'string' ? body.agentNote : ''].filter(Boolean).join('\n')
    }
    const created = await tx.contentDraft.create({
      data: {
        brandId,
        accountId,
        gbpLocationId,
        instagramPublishType: mediaMode === SHORT_VIDEO_CAROUSEL ? 'TIMELINE' : instagramPublishType,
        mediaMode,
        postfastControls: parsedPostfastControls.controls ?? null,
        caption,
        captionLang: typeof body.captionLang === 'string' && body.captionLang ? body.captionLang : 'en',
        mediaUrls,
        coverAssetId: coverAsset?.id ?? null,
        hashtags: normalizeStringArray(body.hashtags),
        scheduledAt,
        status,
        platformPostId,
        postUrl,
        publishedAt,
        agentId: actor.type === 'AI_AGENT' ? actor.id : typeof body.agentId === 'string' ? body.agentId : null,
        agentNote: typeof body.agentNote === 'string' ? body.agentNote : null,
        creativeHooks: typeof body.creativeHooks === 'string' ? body.creativeHooks : null,
        viralCopyScriptId: optionalString(body.viralCopyScriptId),
        viralCopyScriptVersionId: optionalString(body.viralCopyScriptVersionId),
        viralCopyScriptName: optionalString(body.viralCopyScriptName),
        viralCopyScriptSelection: optionalString(body.viralCopyScriptSelection),
      },
      select: { id: true },
    })

    if (coverProof) await markDraftCover(tx, brandId, { id: actor.id, type: actor.type }, coverProof, created.id)

    if (assetIds.length > 0) {
      const validAssets = (await tx.mediaAsset.findMany({
        where: { id: { in: assetIds }, brandId },
        select: { id: true, aiTags: true },
      })) as any
      const validAssetMap = new Map(validAssets.map((a: any) => [a.id, a]))
      let order = 0
      for (const assetId of assetIds) {
        const asset = validAssetMap.get(assetId) as any
        if (asset) {
          await tx.contentAssetRef.create({
            data: { draftId: created.id, assetId: asset.id, order: order++ },
          })
        }
      }
      
      // Sort asset IDs to avoid deadlocks under concurrent transactions
      const sortedAssets = [...validAssets].sort((a: any, b: any) => a.id.localeCompare(b.id))
      for (const asset of sortedAssets) {
        const assetAny = asset as any
        await tx.mediaAsset.update({
          where: { id: assetAny.id },
          data: {
            usedCount: { increment: 1 },
            lastUsedAt: new Date(),
            aiTags: assetAny.aiTags.filter((t: any) => t !== '排期发布' && t !== '草稿排期'),
          },
        })
      }
    }

    if (coverAsset && !assetIds.includes(coverAsset.id)) {
      await tx.mediaAsset.update({
        where: { id: coverAsset.id },
        data: {
          usedCount: { increment: 1 },
          lastUsedAt: new Date(),
          aiTags: coverAsset.aiTags.filter((tag: string) => tag !== '排期发布' && tag !== '草稿排期'),
        },
      })
    }

    if (status === 'pending_review') {
      await tx.actionItem.create({
        data: {
          brandId,
          accountId: typeof body.accountId === 'string' && body.accountId ? body.accountId : null,
          type: 'content_approval',
          priority: 'normal',
          title: `审核草稿：${caption.slice(0, 36)}`,
          description: caption,
          status: 'pending',
          agentId: actor.type === 'AI_AGENT' ? actor.id : null,
          draftId: created.id,
        },
      })
    }

    if (body.createTask === true) {
      const brandAgent = await tx.brandAgent.findFirst({
        where: { brandId, active: true },
        select: { agentId: true },
      })

      const account = await tx.socialAccount.findUnique({
        where: { id: accountId },
        select: { platformId: true },
      })

      const platformName = account
        ? account.platformId.toLowerCase() === 'instagram' ? 'Instagram'
          : account.platformId.toLowerCase() === 'xiaohongshu' ? '小红书'
          : account.platformId.toLowerCase() === 'facebook' ? 'Facebook'
          : account.platformId.toLowerCase() === 'tiktok' ? 'TikTok'
          : ['google_maps', 'google_business', 'google'].includes(account.platformId.toLowerCase()) ? 'Google Business'
          : account.platformId
        : '社媒'

      const taskTitle = `【${platformName}排期发布】由 AMC Copywriter 继续完成文案创作与发布`
      const taskDescription = `基于素材库提交的排期草稿，由平台的 AMC Copywriter 继续完成内容的完整创作（正文、Hashtags）与排期发布。\n\n草稿 ID: ${created.id}\n初始文案: ${caption}${body.creativeHooks ? `\n创意 hooks: ${body.creativeHooks}` : ''}`

      newTask = await tx.workUnit.create({
        data: {
          title: taskTitle,
          description: taskDescription,
          status: 'todo',
          brandId,
          assigneeId: brandAgent?.agentId || null,
          tags: [account?.platformId || 'social', 'copywriter'],
          priority: 'medium',
          deadline: scheduledAt,
        },
      })
    }

    if (scheduleKey && scheduleRequestHash && scheduledAt) {
      await tx.idempotencyRecord.create({ data: {
        scope: scheduleScope,
        key: scheduleKey,
        requestHash: scheduleRequestHash,
        expiresAt: new Date(Math.max(scheduledAt.getTime(), Date.now()) + 30 * 24 * 60 * 60 * 1000),
        statusCode: 201,
        response: { draftId: created.id },
      } })
    }
    return tx.contentDraft.findUniqueOrThrow({ where: { id: created.id }, select: DRAFT_SELECT })
  }).catch((error: unknown) => {
    if (error instanceof ShortVideoDraftError) return { mediaModeError: error.message } as const
    throw error
  })

  if (draft.mediaModeError) return NextResponse.json({ error: draft.mediaModeError }, { status: 422 })
  if (draft.videoError) return NextResponse.json({ error: draft.videoError }, { status: draft.status })
  if (scheduleReplay) return NextResponse.json({ ok: true, draft, replayed: true })

  if (newTask) {
    const session = await getSession()
    const apiKey = extractApiKey(request)
    const authenticatedAgent = apiKey ? await getAgentFromApiKey(apiKey) : null

    await writeAuditLog({
      actor: actorFromContext(session?.user, authenticatedAgent),
      action: 'TASK_CREATED',
      resourceId: newTask.id,
      newValue: newTask,
      metadata: { source: apiKey ? 'api' : 'web' }
    })

    eventEmitter.emit('board_update')
  }

  void persistDraftSnapshotToObs({ brandId, draftId: draft.id, data: draft }).catch((error) => {
    console.error('[POST /api/brands/:id/drafts] OBS draft snapshot failed:', error)
  })

  return NextResponse.json({ ok: true, draft, replayed: videoReplay }, { status: videoReplay ? 200 : 201 })
}

function optionalString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function normalizeOptionalHttpUrl(value: unknown): string | null | false {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  if (!trimmed) return null
  try {
    const url = new URL(trimmed)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : false
  } catch {
    return false
  }
}

function normalizeOptionalPastDate(value: unknown, fallback: Date | null): Date | null | false {
  if (value === undefined || value === null || value === '') return fallback
  if (typeof value !== 'string') return false
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime()) || parsed.getTime() > Date.now()) return false
  return parsed
}

export async function POST(request: Request, context: Params) {
  try { return await createDraft(request, context) } catch (error) {
    if (error instanceof SocialAccountBindingError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status })
    if (error && typeof error === 'object' && 'status' in error && [400,404,409,422].includes(Number(error.status))) return NextResponse.json({ error: 'message' in error ? String(error.message) : '封面保存失败' }, { status: Number(error.status) })
    throw error
  }
}
