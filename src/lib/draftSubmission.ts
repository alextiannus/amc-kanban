import {validateDailyDraft} from './daily-publishing/sources'
import {postRevision,postInclude} from './video-assistant/post-contract'
import { checkPostfastPublishAccount } from '@/lib/postfastPublishAccount'
import { withBoundAccount, SocialAccountBindingError } from '@/lib/socialAccountBinding'
import { prisma } from '@/lib/prisma'
import {
  postfastDeletePost,
  postfastGetGBPLocationsForInternalAccount,
  postfastPublish,
  sanitizePostFastDraftControls,
} from '@/lib/integrations/postfast'
import { persistDraftSnapshotToObs } from '@/lib/integrations/huaweiObs'
import { getSchedulingRecommendations } from '@/lib/schedulingRecommendation'
import { buildPostfastCoverImage, buildPostfastMediaItems } from '@/lib/publishMedia'
import { validateDraftMediaForPlatform } from '@/lib/publishMediaValidation'
import { SHORT_VIDEO_CAROUSEL } from '@/lib/shortVideoCarousel'
import { shouldValidateMediaForDraftDelivery } from '@/lib/mediaPublishPolicy'
import {
  blockingMediaIssues,
  mediaValidationWarnings,
  type MediaValidationIssue,
  type MediaTechnicalMetadata,
} from '@/lib/mediaValidation'
import { writeAuditLog } from '@/lib/audit'
import { POSTFAST_RESULT_UNKNOWN } from '@/lib/syncDraftStatuses'
import {
  enqueuePostfastDelivery,
  findActivePostfastDeliveryJob,
} from '@/lib/postfastDelivery'
import { shouldQueuePostfastDelivery } from '@/lib/postfastDeliveryPolicy'
import { hasPostfastScheduleLeadTime, initialScheduleDraftWhere, INITIAL_SCHEDULE_STATUSES } from '@/lib/draftScheduling'


type SubmitDraftInput = {
  brandId: string
  draftId: string
  approvedVideoPost?:{revision:string;scheduledAt:string;contentRevision:string}
  actorId: string
  forcePublish?: boolean
  note?: string | null
  /** Override auto-scheduling urgency. 'urgent' = publish ASAP; default 'normal' = smart slot */
  urgency?: 'normal' | 'urgent'
  immediatePublish?: boolean
  initialSchedule?: boolean
  confirmedUnknownResult?: boolean
  retryTaskId?: string
}

function isFuture(value?: Date | null) {
  return !!value && value.getTime() > Date.now()
}

function normalizePublishPlatform(platform?: string | null) {
  const normalized = String(platform ?? '').toLowerCase().trim()
  if (['google_business', 'google_maps', 'google_map', 'google_business_profile', 'google_my_business', 'gbp', 'gmb'].includes(normalized)) {
    return 'google'
  }
  return normalized
}

function mergeMediaWarnings(...groups: Array<MediaValidationIssue[] | undefined>) {
  const seen = new Set<string>()
  return groups.flatMap((group) => group ?? []).filter((warning) => {
    const key = [
      warning.assetId ?? '',
      warning.filename,
      warning.platform ?? '',
      warning.field,
      String(warning.actual),
      String(warning.limit),
    ].join('|')
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/**
 * Compute a smart recommended publish time through the shared service.
 * Called when a draft has no scheduledAt set — ensures all content goes
 * through the unified scheduling algorithm (2-day gap, preferred slots).
 *
 * Returns null if the API is unavailable (caller should handle gracefully).
 */
async function fetchRecommendedScheduleTime(
  brandId: string,
  platform: string,
  urgency: 'normal' | 'urgent' = 'normal',
): Promise<Date | null> {
  try {
    const data = await getSchedulingRecommendations({ brandId, platform, urgency })
    const iso = data.recommendations?.[0]?.recommendedAt
    return iso ? new Date(iso) : null
  } catch {
    return null
  }
}

export async function submitDraftForDelivery(input: SubmitDraftInput) {
  const brand = await prisma.brand.findUnique({
    where: { id: input.brandId },
    select: {
      id: true,
      name: true,
      autoPilot: true,
      postfastApiKey: true,
    },
  })
  if (!brand) return { ok: false as const, status: 404, error: 'Brand not found' }

  const draft = await prisma.contentDraft.findFirst({
    where: { id: input.draftId, brandId: input.brandId },
    include: {
      account: { select: { id: true, platformId: true, handle: true, displayName: true, unboundAt: true, connectionStatus: true, disabledReason: true } },
      assetRefs: { orderBy: { order: 'asc' }, include: { asset: true } },
      coverAsset: true,
    },
  })
  if (!draft) return { ok: false as const, status: 404, error: 'Draft not found' }
  const scheduleExpired = { ok: false as const, status: 422, code: 'POST_SCHEDULE_EXPIRED', error: '请重新选择至少 1 分钟后的发布时间。' }
  if (input.initialSchedule) {
    if (draft.status === 'scheduled' && draft.platformPostId) {
      return { ok: true as const, mode: 'scheduled' as const, draft, postId: draft.platformPostId }
    }
    if (draft.status === 'published' || draft.status === 'done') {
      return { ok: true as const, mode: 'published' as const, draft }
    }
    if (draft.status === 'pending_review') {
      return { ok: true as const, mode: 'approval_required' as const, draft }
    }
    if (draft.status === 'publishing' && !draft.deliveryFailureCode) {
      const job = await findActivePostfastDeliveryJob(draft.id)
      if (job && job.status !== 'RESULT_UNKNOWN') {
        return { ok: true as const, mode: 'queued' as const, queued: true as const, jobId: job.id, status: job.status, draft }
      }
    }
    if (draft.deliveryFailureCode === POSTFAST_RESULT_UNKNOWN || draft.deliveryFailureCode === 'POSTFAST_PUBLISH_TIMEOUT'
      || !INITIAL_SCHEDULE_STATUSES.includes(draft.status) || draft.platformPostId || draft.publishedAt) {
      return { ok: false as const, status: 409, code: 'POSTFAST_RESULT_CONFIRMATION_REQUIRED', error: '请先核对这条草稿的排期结果。' }
    }
    if (!hasPostfastScheduleLeadTime(draft.scheduledAt)) return scheduleExpired
  }
  const shortVideoMode = draft.mediaMode === SHORT_VIDEO_CAROUSEL
  if (shortVideoMode && (draft.publishedAt || ['published', 'done'].includes(draft.status))) {
    return { ok: false as const, status: 409, error: '此多段视频已发布。' }
  }
  if(input.approvedVideoPost){
    const current=await prisma.contentDraft.findFirst({where:{id:input.draftId,brandId:input.brandId},include:postInclude})
    if(!current||postRevision(current)!==input.approvedVideoPost.revision||!['draft','pending_review'].includes(current.status)||current.platformPostId||current.deliveryFailureCode||Date.parse(input.approvedVideoPost.scheduledAt)<=Date.now())return {ok:false as const,status:409,code:'POST_APPROVAL_STALE',error:'发布草稿、素材或排期已变化，请重新确认。'}
  }
  if(!await validateDailyDraft(draft))return {ok:false as const,status:409,code:'DAILY_SOURCE_CHANGED',error:'日更来源已变化或撤回，请重新选材审核。'}
  if((draft.viralCopyScriptProvenance as any)?.dailyPublishing&&input.forcePublish&&!input.approvedVideoPost)return {ok:false as const,status:403,code:'DAILY_APPROVAL_REQUIRED',error:'请在日更储备页核实来源使用权并确认精确排期。'}
  const safeControls=sanitizePostFastDraftControls(draft.postfastControls)
  if(safeControls.error)return {ok:false as const,status:422,code:'POSTFAST_CONTROLS_INVALID',error:safeControls.error}
  // AMCMM generation mandate never grants publication, even when legacy brand autopilot is on.
  if ((draft.viralCopyScriptProvenance as any)?.autopilot?.runId || (draft.viralCopyScriptProvenance as any)?.videoAssistant || (draft.viralCopyScriptProvenance as any)?.dailyPublishing) {
    brand.autoPilot = false
    if (input.forcePublish) {
      const confirmer = await prisma.user.findUnique({where:{id:input.actorId},select:{type:true,status:true}})
      if (confirmer?.type !== 'HUMAN' || confirmer.status !== 'ACTIVE') return {ok:false as const,status:403,error:'自动驾驶内容须由主理人确认发布。'}
    }
  }
  if (draft.account?.unboundAt) return { ok: false as const, status: 409, code: 'ACCOUNT_UNBOUND', error: '该账号已解除绑定，请先选择有效的绑定账号。' }
  const immediatePublish = !input.initialSchedule && !!(input.immediatePublish || input.note === '立即发布')

  if (draft.deliveryFailureCode === POSTFAST_RESULT_UNKNOWN && !input.confirmedUnknownResult) {
    return {
      ok: false as const,
      status: 409,
      code: 'POSTFAST_RESULT_CONFIRMATION_REQUIRED',
      error: 'PostFast 的上次发布结果无法确认。请先检查对应社交平台，确认内容尚未发布后再重新排期。',
    }
  }

  if (draft.deliveryFailureCode === POSTFAST_RESULT_UNKNOWN && input.confirmedUnknownResult) {
    await writeAuditLog({
      actor: { id: input.actorId, type: 'HUMAN' },
      action: 'CONFIRM_UNKNOWN_POSTFAST_RESULT_NOT_PUBLISHED',
      resourceId: draft.id,
      resourceType: 'ContentDraft',
      oldValue: { status: draft.status, deliveryFailureCode: draft.deliveryFailureCode },
      reason: 'User confirmed the social platform was checked before retrying delivery.',
      metadata: { brandId: input.brandId },
    })
  }

  if (shortVideoMode && draft.status === 'publishing') {
    const active = await findActivePostfastDeliveryJob(draft.id)
    if (active && active.status !== 'RESULT_UNKNOWN') {
      return { ok: true as const, mode: 'queued' as const, queued: true as const, jobId: active.id, status: active.status, draft }
    }
    return { ok: false as const, status: 409, code: 'SHORT_VIDEO_DELIVERY_IN_PROGRESS', error: '多段视频的发布结果待确认，请先刷新草稿状态。' }
  }

  // ── 快速校验（在抢锁之前，避免空跑）────────────────────────────────────────
  if (!draft.caption || !draft.caption.trim()) {
    return { ok: false as const, status: 400, error: '草稿正文不能为空。' }
  }

  // P1 HARD BLOCK: never publish AI placeholder captions.
  // This covers the race condition where trigger-copywriter hasn't finished yet
  // and a reviewer tries to approve the draft before real content is generated.
  const AI_PLACEHOLDER = '【AI 正在创作中...】'
  if (draft.caption.includes(AI_PLACEHOLDER) || draft.caption.trim() === AI_PLACEHOLDER) {
    return {
      ok: false as const,
      status: 400,
      error: 'AI 正在生成文案中，请稍候再审核。草稿尚未包含真实内容，暂不可发布。',
    }
  }

  if (!draft.account?.platformId) {
    return { ok: false as const, status: 400, error: '请先为草稿选择发布账号。' }
  }

  const platformId = normalizePublishPlatform(draft.account.platformId)
  if (platformId === 'google') {
    if (!draft.gbpLocationId) {
      return {
        ok: false as const,
        status: 422,
        code: 'GOOGLE_LOCATION_REQUIRED',
        error: '请先为 Google Business 草稿选择发布门店。',
      }
    }
    if (!brand.postfastApiKey) {
      return {
        ok: false as const,
        status: 422,
        code: 'GOOGLE_LOCATION_UNAVAILABLE',
        error: '品牌尚未配置 PostFast，无法校验 Google Business 门店。',
      }
    }
    const locationsResult = await postfastGetGBPLocationsForInternalAccount(
      brand.postfastApiKey,
      draft.accountId || draft.account.id,
    )
    if (!locationsResult.success || locationsResult.locations.length === 0) {
      return {
        ok: false as const,
        status: 422,
        code: 'GOOGLE_LOCATION_UNAVAILABLE',
        error: locationsResult.error || '当前 Google Business 账号没有可用门店，请检查账号连接和门店同步。',
      }
    }
    const selectedLocationExists = locationsResult.locations.some((location) =>
      location.id === draft.gbpLocationId || location.placeId === draft.gbpLocationId
    )
    if (!selectedLocationExists) {
      return {
        ok: false as const,
        status: 422,
        code: 'GOOGLE_LOCATION_NOT_FOUND',
        error: '草稿选择的 Google Business 门店已不存在，请重新选择门店后再提交。',
      }
    }
  }
  const shouldValidateForPublish = shouldValidateMediaForDraftDelivery({
    autoPilot: brand.autoPilot,
    forcePublish: input.forcePublish,
    accountHandle: draft.account.handle,
  })
  let validationWarnings: MediaValidationIssue[] = []
  const inspectedMedia = shortVideoMode ? new Map<string, MediaTechnicalMetadata>() : undefined
  if (shouldValidateForPublish || shortVideoMode) {
    const mediaIssues = await validateDraftMediaForPlatform({
      platform: platformId,
      instagramPublishType: draft.instagramPublishType,
      mediaMode: draft.mediaMode,
      inspectedMedia,
      mediaUrls: draft.mediaUrls,
      assetRefs: draft.assetRefs,
      coverAsset: draft.coverAsset,
    })
    const blockingIssues = blockingMediaIssues(mediaIssues)
    validationWarnings = mediaValidationWarnings(mediaIssues)
    if (blockingIssues.length > 0) {
      return {
        ok: false as const,
        status: 422,
        code: 'MEDIA_VALIDATION_FAILED',
        error: '素材不符合发布要求',
        issues: blockingIssues,
        warnings: validationWarnings,
      }
    }
  }

  if (!draft.accountId) {
    return { ok: false as const, status: 400, error: '请先为草稿选择发布账号（确定发布平台）。' }
  }

  if (shouldValidateForPublish && brand.postfastApiKey) {
    const health = await checkPostfastPublishAccount({ apiKey: brand.postfastApiKey, brandId: brand.id, accountId: draft.accountId, platform: platformId })
    if (!health.success) return { ok: false as const, status: health.status, code: health.code, error: health.error }
  }

  // 已经排期的post，一定要先确认之前的排期成功取消掉，否则不要安排新的发布避免重复
  if (draft.platformPostId && !draft.publishedAt && !shortVideoMode) {
    if (!brand.postfastApiKey) {
      return { ok: false as const, status: 400, error: '品牌尚未配置 PostFast API Key，无法取消排期。' }
    }
    const cancelResult = await postfastDeletePost(brand.postfastApiKey, draft.platformPostId)
    if (!cancelResult.success) {
      const isNotFound = cancelResult.error?.includes('404') ||
        cancelResult.error?.toLowerCase().includes('not found') ||
        cancelResult.error?.includes('does not exist')

      if (isNotFound) {
        console.warn(`[submitDraftForDelivery] Old post ${draft.platformPostId} not found in PostFast (already published or deleted), clearing and proceeding`)
        await prisma.contentDraft.update({
          where: { id: draft.id },
          data: { platformPostId: null },
        })
        draft.platformPostId = null
      } else {
        // 取消失败（未知错误）— 阻断流程，防止重复帖子
        await prisma.contentDraft.update({
          where: { id: draft.id },
          data: {
            status: 'failed',
            deliveryFailureCode: 'POSTFAST_CANCEL_FAILED',
            deliveryFailureAt: new Date(),
            agentNote: `当前排期取消失败，无法重新排期。${cancelResult.error || ''}`
          },
        })
        return {
          ok: false as const,
          status: 400,
          error: `当前排期取消失败，无法重新排期。（${cancelResult.error || '未知错误'}）`,
        }
      }
    } else {
      // 成功取消，清除 platformPostId
      await prisma.contentDraft.update({
        where: { id: draft.id },
        data: { platformPostId: null },
      })
      draft.platformPostId = null
    }
  }

  // Approval-only submissions do not need a publish lock. Delivery submissions
  // acquire it later, atomically with durable-job creation for large videos.
  const needsPublishingLock = brand.autoPilot || input.forcePublish

  if (!brand.autoPilot && !input.forcePublish) {
    if (shortVideoMode && draft.platformPostId) {
      return { ok: false as const, status: 409, code: 'SHORT_VIDEO_ALREADY_SCHEDULED', error: '此多段视频已排期，请通过重新排期操作修改。' }
    }
    const updated = await prisma.$transaction(async (tx: any) => {
      if (shortVideoMode || input.initialSchedule) {
        const locked = await tx.contentDraft.updateMany({
          where: { id: draft.id, ...(input.initialSchedule ? initialScheduleDraftWhere(draft.updatedAt) : { updatedAt: draft.updatedAt, publishedAt: null }) },
          data: { status: 'pending_review', rejectionNote: null, ...(input.initialSchedule ? { deliveryFailureCode: null, deliveryFailureAt: null } : {}) },
        })
        if (locked.count !== 1) return null
      }
      const nextDraft = await tx.contentDraft.update({
        where: { id: draft.id },
        data: { status: 'pending_review', rejectionNote: null },
        include: {
          account: { select: { id: true, platformId: true, handle: true, displayName: true, unboundAt: true } },
          assetRefs: { orderBy: { order: 'asc' }, include: { asset: true } },
          coverAsset: true,
        },
      })

      await tx.actionItem.upsert({
        where: { draftId: draft.id },
        create: {
          brandId: input.brandId,
          accountId: draft.accountId,
          type: 'content_approval',
          priority: 'normal',
          title: `审核草稿：${draft.caption.slice(0, 36)}`,
          description: draft.caption,
          status: 'pending',
          agentId: draft.agentId,
          draftId: draft.id,
        },
        update: {
          accountId: draft.accountId,
          title: `审核草稿：${draft.caption.slice(0, 36)}`,
          description: draft.caption,
          status: 'pending',
          resolvedAt: null,
          resolvedBy: null,
          resolvedNote: null,
        },
      })

      return nextDraft
    })
    if (!updated) return { ok: false as const, status: 409, code: 'SHORT_VIDEO_DRAFT_CHANGED', error: '草稿在校验期间已更新，请刷新后重新提交。' }

    void persistDraftSnapshotToObs({ brandId: input.brandId, draftId: draft.id, data: updated }).catch((error) => {
      console.error('[submitDraftForDelivery] OBS pending snapshot failed:', error)
    })

    return {
      ok: true as const,
      mode: 'approval_required' as const,
      draft: updated,
      warnings: validationWarnings,
    }
  }

  if (!draft.account?.platformId) {
    return { ok: false as const, status: 400, error: '请先为草稿选择发布账号。' }
  }

  if (draft.account.handle === 'unconfigured') {
    // Unconfigured accounts (e.g. 小红书/Facebook not yet connected) cannot be
    // auto-published. Content is saved as a plain 'draft' so it does NOT appear
    // in the calendar. Users must manually export and publish to the platform.
    const updated = await prisma.contentDraft.update({
      where: { id: draft.id },
      data: {
        status: 'draft',
        publishedAt: null,
        scheduledAt: null,
        deliveryFailureCode: null,
        deliveryFailureAt: null,
        agentNote: '该平台尚未配置发布渠道，内容已保存为草稿，请手动复制内容发布到对应平台。',
        rejectionNote: null,
      },
      include: {
        account: { select: { id: true, platformId: true, handle: true, displayName: true, unboundAt: true } },
        assetRefs: { orderBy: { order: 'asc' }, include: { asset: true } },
        coverAsset: true,
      },
    })

    void persistDraftSnapshotToObs({ brandId: input.brandId, draftId: draft.id, data: updated }).catch((error) => {
      console.error('[submitDraftForDelivery] OBS draft snapshot failed:', error)
    })

    return {
      ok: true as const,
      mode: 'draft' as any,
      draft: updated,
    }
  }


  if (!brand.postfastApiKey) {
    await prisma.contentDraft.update({
      where: { id: draft.id },
      data: {
        status: 'failed',
        deliveryFailureCode: 'POSTFAST_NOT_CONFIGURED',
        deliveryFailureAt: new Date(),
        agentNote: '发布失败：品牌尚未配置 PostFast API Key。',
      },
    })
    return { ok: false as const, status: 400, error: '品牌尚未配置 PostFast API Key。' }
  }



  // status is already 'publishing' — set by the atomic lock above. Only clear rejectionNote.
  if (!input.approvedVideoPost && !shortVideoMode && !input.initialSchedule) await prisma.contentDraft.update({ where: { id: draft.id }, data: { rejectionNote: null } })


  // ── Auto-schedule: if no scheduledAt, get the optimal time from the scheduling API ──
  // This is the unified enforcement point: ALL submissions (AI, human, voice, bulk)
  // go through the smart scheduling algorithm. Only urgency='urgent' gets a near-slot.
  let resolvedScheduledAt = input.approvedVideoPost?new Date(input.approvedVideoPost.scheduledAt):draft.scheduledAt
  const isRescheduleRequested = !input.initialSchedule && typeof input.note === 'string' &&
    (input.note.includes('重新智能排期') || input.note.includes('智能重新排期'))

  if (immediatePublish) {
    // PostFast API docs: status only accepts DRAFT or SCHEDULED.
    // scheduledAt is required when status=SCHEDULED (the default), and MUST be in the future.
    // For "immediate" publish, set scheduledAt 2 minutes ahead — PostFast picks it up within minutes.
    resolvedScheduledAt = new Date(Date.now() + 2 * 60 * 1000)
    console.log(`[submitDraftForDelivery] IMMEDIATE PUBLISH: setting scheduledAt 2 min ahead → ${resolvedScheduledAt.toISOString()}`)
  } else if (!resolvedScheduledAt || isRescheduleRequested) {
    const recommended = await fetchRecommendedScheduleTime(
      input.brandId,
      draft.account.platformId,
      input.urgency ?? 'normal',
    )
    if (recommended && (!shortVideoMode || isFuture(recommended))) {
      resolvedScheduledAt = recommended
      // Persist the recommended time back to DB for visibility/audit trail
      if (!shortVideoMode) {
        await prisma.contentDraft.update({
          where: { id: draft.id },
          data: { scheduledAt: resolvedScheduledAt },
        })
      }
      console.log(`[submitDraftForDelivery] Auto-scheduled ${draft.id} → ${resolvedScheduledAt.toISOString()} (platform: ${draft.account.platformId})`)
    } else if (shortVideoMode && isRescheduleRequested) {
      return { ok: false as const, status: 503, code: 'SHORT_VIDEO_SCHEDULE_UNAVAILABLE', error: '暂时无法推荐新的排期，请稍后重试。' }
    } else {
      // Recommend API unavailable — fall through to immediate publish (graceful degradation)
      console.warn(`[submitDraftForDelivery] Could not get schedule recommendation for draft ${draft.id}, publishing immediately`)
    }
  }

  // For immediate publish: even though we pass scheduledAt 2 minutes ahead to PostFast
  // (required by their API), the user explicitly chose immediate publish — the post will
  // be live within minutes. Write 'published' directly so the UI reflects reality.
  // For scheduled posts: only mark as 'scheduled' if the time is genuinely in the future.
  if (input.initialSchedule && !hasPostfastScheduleLeadTime(resolvedScheduledAt)) return scheduleExpired
  const scheduled = !immediatePublish && isFuture(resolvedScheduledAt)

  const mediaItems = buildPostfastMediaItems({
    mediaUrls: draft.mediaUrls,
    assetRefs: draft.assetRefs,
    inspectedMedia,
  })
  const coverImage = shortVideoMode ? undefined : buildPostfastCoverImage(draft.coverAsset)

  if (input.approvedVideoPost || shortVideoMode || shouldQueuePostfastDelivery(mediaItems)) {
    const draftUpdatedAt = shortVideoMode || input.initialSchedule ? draft.updatedAt : (await prisma.contentDraft.findUniqueOrThrow({ where: { id: draft.id } })).updatedAt
    let job
    try {
      job = await enqueuePostfastDelivery({
        brandId: input.brandId,
        draftId: draft.id,
        actorId: input.actorId,
        note: input.note,
        immediatePublish,
        initialSchedule: input.initialSchedule,
        scheduled,
        draftUpdatedAt,
        previousSchedule: shortVideoMode && draft.platformPostId
          ? { postId: draft.platformPostId, scheduledAt: draft.scheduledAt, apiKey: brand.postfastApiKey }
          : undefined,
        approvedRevision:input.approvedVideoPost?.revision,
        approvedContentRevision:input.approvedVideoPost?.contentRevision,
        retryTaskId: input.retryTaskId,
        publish: {
          platform: platformId,
          accountId: draft.accountId || undefined,
          gbpLocationId: draft.gbpLocationId || undefined,
          mediaMode: draft.mediaMode || undefined,
          instagramPublishType: draft.instagramPublishType === 'TIMELINE' || draft.instagramPublishType === 'REEL' || draft.instagramPublishType === 'STORY'
            ? draft.instagramPublishType
            : undefined,
          caption: draft.caption,
          mediaItems,
          coverImage,
          hashtags: draft.hashtags,
          scheduledAt: resolvedScheduledAt?.toISOString(),
          ...safeControls.controls,
        },
        warnings: validationWarnings,
      })
    } catch (error: unknown) {
      if (error instanceof SocialAccountBindingError) return { ok: false as const, status: error.status, code: error.code, error: error.message }
      if (error instanceof Error && error.message.includes('already publishing')) {
        return { ok: false as const, status: 409, error: '发布正在进行中，请稍候再试。' }
      }
      throw error
    }
    if (input.initialSchedule && job.status === 'RESULT_UNKNOWN') {
      return { ok: false as const, status: 409, code: 'POSTFAST_RESULT_CONFIRMATION_REQUIRED', error: '请先核对这条草稿的排期结果。' }
    }
    const queuedDraft = await prisma.contentDraft.findUniqueOrThrow({
      where: { id: draft.id },
      include: {
        account: { select: { id: true, platformId: true, handle: true, displayName: true, unboundAt: true } },
        assetRefs: { orderBy: { order: 'asc' }, include: { asset: true } },
        coverAsset: true,
      },
    })
    void persistDraftSnapshotToObs({ brandId: input.brandId, draftId: draft.id, data: queuedDraft }).catch((error) => {
      console.error('[submitDraftForDelivery] OBS queued snapshot failed:', error)
    })
    await writeAuditLog({
      actor: { id: input.actorId, type: 'HUMAN' },
      action: 'POSTFAST_DRAFT_PUBLISH_QUEUED',
      resourceId: draft.id,
      resourceType: 'ContentDraft',
      metadata: { brandId: input.brandId, jobId: job.id, platform: platformId, accountId: draft.accountId, scheduled },
    })
    return {
      ok: true as const,
      mode: 'queued' as const,
      queued: true as const,
      jobId: job.id,
      status: job.status,
      draft: queuedDraft,
      warnings: validationWarnings,
    }
  }

  if (needsPublishingLock) {
    let lockResult: { count: number }
    try {
      lockResult = await withBoundAccount(draft.accountId!, async (_account, tx) => tx.contentDraft.updateMany({
        where: {
          id: input.draftId,
          brandId: input.brandId,
          ...(input.initialSchedule ? initialScheduleDraftWhere(draft.updatedAt) : { status: { not: 'publishing' } }),
        },
        data: {
          status: 'publishing',
          deliveryFailureCode: null,
          deliveryFailureAt: null,
          ...(input.initialSchedule ? { rejectionNote: null } : {}),
        },
      }))
    } catch (error) {
      if (error instanceof SocialAccountBindingError) return { ok: false as const, status: error.status, code: error.code, error: error.message }
      throw error
    }
    if (lockResult.count === 0) {
      const activeJob = await findActivePostfastDeliveryJob(input.draftId)
      if (activeJob && (!input.initialSchedule || activeJob.status !== 'RESULT_UNKNOWN')) {
        const currentDraft = await prisma.contentDraft.findUnique({ where: { id: input.draftId } })
        return {
          ok: true as const,
          mode: 'queued' as const,
          queued: true as const,
          jobId: activeJob.id,
          status: activeJob.status,
          draft: currentDraft,
          warnings: validationWarnings,
        }
      }
      if (input.initialSchedule) return { ok: false as const, status: 409, code: 'POSTFAST_RESULT_CONFIRMATION_REQUIRED', error: '草稿状态已变化，请刷新核对。' }
      return { ok: false as const, status: 409, error: '发布正在进行中，请稍候再试。' }
    }
  }

  console.log(`[submitDraftForDelivery] Calling postfastPublish — platform: ${platformId}, scheduledAt: ${resolvedScheduledAt?.toISOString() ?? 'undefined (immediate)'}, immediatePublish: ${input.immediatePublish}, draftId: ${draft.id}`)
  const result = await postfastPublish({
    apiKey: brand.postfastApiKey,
    brandId: brand.id,
    platform: platformId,
    accountId: draft.accountId || undefined,
    gbpLocationId: draft.gbpLocationId || undefined,
    mediaMode: draft.mediaMode || undefined,
    instagramPublishType: draft.instagramPublishType === 'TIMELINE' || draft.instagramPublishType === 'REEL' || draft.instagramPublishType === 'STORY'
      ? draft.instagramPublishType
      : undefined,
    caption: draft.caption,
    mediaItems,
    coverImage,
    hashtags: draft.hashtags,
    scheduledAt: resolvedScheduledAt?.toISOString(),
    ...safeControls.controls,
  })
  console.log(`[submitDraftForDelivery] postfastPublish result: success=${result.success}, postId=${result.postId ?? 'none'}, error=${result.error ?? 'none'}`)

  const updated = await prisma.contentDraft.update({
    where: { id: draft.id },
    data: result.success
      ? {
          status: scheduled ? 'scheduled' : 'published',
          platformPostId: result.postId || null,
          postUrl: result.url || null,
          publishedAt: scheduled ? null : new Date(),
          deliveryFailureCode: null,
          deliveryFailureAt: null,
          agentNote: input.note || (scheduled ? '已按最新草稿重新排期。' : '已按最新草稿发布。'),
          rejectionNote: null,
        }
      : result.code === 'MEDIA_VALIDATION_FAILED' ||
        result.code === 'MEDIA_INSPECTION_UNAVAILABLE' ||
        result.code === 'POSTFAST_PUBLISH_TIMEOUT' ||
        result.code === POSTFAST_RESULT_UNKNOWN
      ? {
          status: result.code === 'POSTFAST_PUBLISH_TIMEOUT' || result.code === POSTFAST_RESULT_UNKNOWN ? 'publishing' : draft.status,
          deliveryFailureCode: result.code === 'POSTFAST_PUBLISH_TIMEOUT' || result.code === POSTFAST_RESULT_UNKNOWN
            ? result.code
            : null,
          deliveryFailureAt: result.code === 'POSTFAST_PUBLISH_TIMEOUT' || result.code === POSTFAST_RESULT_UNKNOWN ? new Date() : null,
          ...(result.code === 'POSTFAST_PUBLISH_TIMEOUT' || result.code === POSTFAST_RESULT_UNKNOWN
            ? { agentNote: 'PostFast 建帖结果暂时无法确认，系统正在自动核对，不会盲目重复创建帖子。' }
            : {}),
        }
      : {
          status: 'failed',
          deliveryFailureCode: result.code || 'POSTFAST_PUBLISH_FAILED',
          deliveryFailureAt: new Date(),
          agentNote: `发布失败：${result.error || 'unknown error'}`,
        },
    include: {
      account: { select: { id: true, platformId: true, handle: true, displayName: true, unboundAt: true } },
      assetRefs: { orderBy: { order: 'asc' }, include: { asset: true } },
      coverAsset: true,
    },
  })

  if (result.success) {
    await prisma.actionItem.updateMany({
      where: { draftId: draft.id, brandId: input.brandId, status: 'pending' },
      data: {
        status: 'approved',
        resolvedAt: new Date(),
        resolvedBy: input.actorId,
        resolvedNote: input.note || (brand.autoPilot ? '自动驾驶模式提交发布' : '主理人批准发布'),
      },
    })

    // Closed-loop feedback: process and save SFT/DPO dataset
    const { processDraftCuration } = await import('./feedbackService')
    processDraftCuration(input.brandId, draft.id, draft.caption).catch((err) => {
      console.error('[submitDraftForDelivery] feedback curation loop failed:', err)
    })

    await writeAuditLog({
      actor: { id: input.actorId, type: 'HUMAN' },
      action: 'POSTFAST_DRAFT_PUBLISH_SUCCEEDED',
      resourceId: draft.id,
      resourceType: 'ContentDraft',
      metadata: { brandId: input.brandId, platform: platformId, accountId: draft.accountId, postId: result.postId, scheduled, scheduledAt: result.scheduledAt || resolvedScheduledAt?.toISOString() },
    })
  }

  void persistDraftSnapshotToObs({ brandId: input.brandId, draftId: draft.id, data: updated }).catch((error) => {
    console.error('[submitDraftForDelivery] OBS delivered snapshot failed:', error)
  })

  const warnings = mergeMediaWarnings(validationWarnings, result.warnings)
  return result.success
    ? {
        ok: true as const,
        mode: scheduled ? 'scheduled' as const : 'published' as const,
        draft: updated,
        postId: result.postId,
        url: result.url,
        warnings,
      }
    : {
        ok: false as const,
        status: result.code === 'MEDIA_VALIDATION_FAILED'
          ? 422
          : result.code === 'MEDIA_INSPECTION_UNAVAILABLE'
            ? 503
            : result.code === 'POSTFAST_PUBLISH_TIMEOUT'
              ? 504
              : result.code === POSTFAST_RESULT_UNKNOWN
                ? 504
              : 400,
        code: result.code,
        issues: result.issues,
        warnings,
        error: result.error || '发布失败',
        draft: updated,
      }
}
