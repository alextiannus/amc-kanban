import { prisma } from '@/lib/prisma'
import { ensureBrandWorkspace } from '@/lib/brandWorkspace'
import { findOrCreateBrandOwnerAccount } from '@/lib/brandOwnerAccount'
import { createMarketingCrew, addCrewMember } from '@/lib/user-management/crew'
import { resolveAssignment } from '@/lib/assignmentPool'
import {
  publishGrowthMerchantEvent,
} from '@/lib/growthDataCenter'
import { queueBrandGrowthSync, seedInitialBrandStores, syncBrandGrowthState } from '@/lib/brandGrowthSync'
import { buildBillingActivationData } from '@/lib/subscription/workflow'
import { provisionPostfastKeyForBrand } from '@/lib/postfastKeyPool'
import { triggerErpOnboardingFlow } from '@/lib/integrations/immediErp'
import { refreshBrainstorm } from '@/lib/ai-native/brainstorm'
import { fetchBrandKeywords } from '@/lib/promotion-strategy/clients'
import { brainstormTagContext } from '@/lib/ai-native/brainstorm-match'

export async function activateSubscriptionByPaymentSession(paymentSessionId: string) {
  const sub = await prisma.brandSubscription.findFirst({
    where: { paymentSessionId },
  })

  if (!sub) {
    return { ok: false as const, reason: 'not_found' as const }
  }

  if (sub.status === 'ACTIVE' && sub.paidAt) {
    return { ok: true as const, subscription: sub, alreadyActive: true as const }
  }

  const now = new Date()
  const activationData = buildBillingActivationData(sub.durationMonths, now, { feeWaived: sub.feeWaived })

  const updated = await prisma.brandSubscription.update({
    where: { id: sub.id },
    data: {
      ...activationData,
      paidAt: sub.paidAt ?? now,
      contractStartDate: sub.contractStartDate ?? activationData.contractStartDate,
      contractEndDate: sub.contractEndDate ?? activationData.contractEndDate,
      trialStartsAt: sub.trialStartsAt ?? activationData.trialStartsAt,
      trialEndsAt: sub.trialEndsAt ?? activationData.trialEndsAt,
      billingStartsAt: sub.billingStartsAt ?? activationData.billingStartsAt,
    },
  })

  if (updated.brandId) {
    publishGrowthMerchantEvent({
      brandId: updated.brandId,
      eventType: 'subscription.updated',
      occurredAt: updated.updatedAt,
      payload: {
        subscription_id: updated.id,
        status: updated.status,
        plan_id: updated.planId,
        plan_name: updated.planName,
        contract_start_date: updated.contractStartDate?.toISOString() || null,
        contract_end_date: updated.contractEndDate?.toISOString() || null,
      },
    }).catch(error => {
      console.error('[subscription] Growth event failed (non-fatal):', error)
    })
  }

  return { ok: true as const, subscription: updated, alreadyActive: false as const }
}

type CreateBrandForSubscriptionInput = {
  subscriptionId: string
  ownerId: string
  name: string
  location?: string | null
  ownerEmail: string           // REQUIRED: brand owner email — used to find/create brand owner account
  timezone?: string | null
  address?: string | null
  description?: string | null
  stores?: unknown[] | null
  notificationMode?: 'service_terms' | 'quotation'
  profile?: {
    brandType: 'store' | 'personal_ip'
    industry?: string
    services?: Array<{ id: string; name: string; label?: string; category?: string; type?: string }>
    keywords?: string[]
    source: string
    confirmedAt?: string
  }
}

async function updateCreativeBootstrapState(brandId: string, state: 'PENDING' | 'READY' | 'FAILED', error?: string) {
  const current = await prisma.brandKnowledge.findUnique({ where: { brandId }, select: { brandClaim: true } })
  const claim = current?.brandClaim && typeof current.brandClaim === 'object' && !Array.isArray(current.brandClaim) ? current.brandClaim as Record<string, unknown> : {}
  await prisma.brandKnowledge.upsert({
    where: { brandId },
    create: { brandId, negPrompts: [], brandClaim: { ...claim, creativeBootstrap: { state, updatedAt: new Date().toISOString(), ...(error ? { error } : {}) } } },
    update: { brandClaim: { ...claim, creativeBootstrap: { state, updatedAt: new Date().toISOString(), ...(error ? { error } : {}) } } },
  })
}

async function canonicalKeywordEntries(brandId: string, labels: string[]) {
  return Promise.all(labels.map(async label => {
    const catalog = await fetchBrandKeywords({ action: 'catalog', brandId, q: label })
    const normalized = label.normalize('NFKC').toLowerCase()
    const exact = (catalog.items || []).find((item: any) => String(item.label || '').normalize('NFKC').toLowerCase() === normalized)
    if (exact?.id) return { id: exact.id }
    if ((catalog.items || []).length > 1) throw new Error(`ambiguous_confirmed_keyword:${label}`)
    return catalog.items?.[0]?.id ? { id: catalog.items[0].id } : { label }
  }))
}

async function bootstrapPersonalIpCreativeFeed(userId: string, brandId: string, profile: NonNullable<CreateBrandForSubscriptionInput['profile']>) {
  try {
    await updateCreativeBootstrapState(brandId, 'PENDING')
    const brand = await prisma.brand.findUnique({ where: { id: brandId }, select: { id: true, name: true, description: true, industry: true } })
    if (!brand) throw new Error('brand_context_unavailable')
    const context = brainstormTagContext({ ...brand, productCatalog: profile.services || [] }, '')
    const current = await fetchBrandKeywords({ action: 'read', brandId, context })
    const forbidden = new Set(['会员优惠', '团购套餐', '节日活动', '当前热门', '餐饮'])
    const confirmed = [...new Set((profile.keywords || []).map(value => value.trim()).filter(value => value && !forbidden.has(value)))]
    if (!confirmed.length) throw new Error('personal_ip_keywords_required')
    await fetchBrandKeywords({ action: 'save', brandId, actorId: userId, expectedRevision: current.revision, entries: await canonicalKeywordEntries(brandId, confirmed) })
    await refreshBrainstorm(userId, brandId, { action: 'refresh', force: true })
    await updateCreativeBootstrapState(brandId, 'READY')
  } catch (error) {
    console.error('[createBrand] personal IP creative bootstrap failed:', error)
    await updateCreativeBootstrapState(brandId, 'FAILED', 'creative_match_failed').catch(() => undefined)
  }
}

export async function createBrandForActivatedSubscription(input: CreateBrandForSubscriptionInput) {
  const name = input.name.trim()
  if (!name) {
    return { ok: false as const, reason: 'name_required' as const }
  }

  const normalizedOwnerEmail = input.ownerEmail.trim().toLowerCase()
  if (!normalizedOwnerEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedOwnerEmail)) {
    return { ok: false as const, reason: 'owner_email_required' as const }
  }

  const t0 = Date.now()
  const now = new Date()
  console.log(`[createBrand] start: name=${name}, ownerEmail=${normalizedOwnerEmail}`)

  const subscription = await prisma.brandSubscription.findFirst({
    where: {
      id: input.subscriptionId,
      // Note: allow PENDING and ACTIVE — for BILLING mode, brand is created while subscription is still PENDING
      OR: [{ contractEndDate: null }, { contractEndDate: { gt: now } }],
    },
    select: { id: true, brandId: true, planName: true, planId: true, totalDueUsd: true, durationMonths: true, selectedAddons: true },
  })
  console.log(`[createBrand] findFirst subscription (${Date.now() - t0}ms): found=${!!subscription}`)

  if (!subscription) {
    return { ok: false as const, reason: 'subscription_not_active' as const }
  }

  if (subscription.brandId) {
    const existingBrand = await prisma.brand.findUnique({ where: { id: subscription.brandId } })
    console.log(`[createBrand] existing brand check (${Date.now() - t0}ms): found=${!!existingBrand}`)
    if (!existingBrand) {
      return { ok: false as const, reason: 'brand_not_found' as const }
    }

    ensureBrandWorkspace(existingBrand.id).catch((workspaceError) => {
      console.error('[createBrand] existing workspace init failed:', workspaceError)
    })

    provisionPostfastKeyForBrand({
      brandId: existingBrand.id,
      userId: existingBrand.ownerId,
    }).catch(error => {
      console.error('[createBrand] existing PostFast key allocation failed:', error)
    })

    return { ok: true as const, brand: existingBrand, alreadyCreated: true as const, agentId: null }
  }

  console.log(`[createBrand] calling findOrCreateBrandOwnerAccount (${Date.now() - t0}ms)`)
  const brandOwner = await findOrCreateBrandOwnerAccount(normalizedOwnerEmail)
  console.log(`[createBrand] findOrCreateBrandOwnerAccount done (${Date.now() - t0}ms): ok=${brandOwner.ok}`)

  if (!brandOwner.ok) {
    return { ok: false as const, reason: 'brand_owner_not_found' as const }
  }

  const brandOwnerId = brandOwner.user.id

  console.log(`[createBrand] starting $transaction brand.create (${Date.now() - t0}ms)`)
  const result = await prisma.$transaction(async (tx: any) => {
    // A delayed payment confirmation can race the webhook or its retry.
    await tx.$queryRaw`SELECT id FROM "BrandSubscription" WHERE id = ${input.subscriptionId} FOR UPDATE`
    const existingBrand = await tx.brand.findFirst({
      where: {
        ownerId: brandOwnerId,
        name,
        status: 'ACTIVE',
      },
    })
    if (existingBrand) {
      await tx.brandSubscription.update({
        where: { id: input.subscriptionId },
        data: { brandId: existingBrand.id },
      })
      await queueBrandGrowthSync({
        brandId: existingBrand.id,
        dirtyPaths: ['*'],
        mode: 'BACKFILL',
        actor: { id: input.ownerId, email: input.ownerEmail, type: 'HUMAN', roles: ['BRAND_OWNER'] },
        tx,
      })
      return { brand: existingBrand, alreadyCreated: true }
    }

    const created = await tx.brand.create({
      data: {
        ownerId: brandOwnerId,
        name,
        description: input.description?.trim() || null,
        location: input.location?.trim() || null,
        timezone: input.timezone || 'Asia/Singapore',
        address: input.address?.trim() || null,
        status: 'ACTIVE',
        industry: input.profile?.industry?.trim() || null,
        workspaceKind: 'BRAND',
      },
    })

    if (input.profile) {
      await tx.brandKnowledge.create({
        data: {
          brandId: created.id,
          negPrompts: [],
          menuItems: (input.profile.services || []) as any,
          brandClaim: {
            onboardingProfile: {
              brandType: input.profile.brandType,
              industry: input.profile.industry || null,
              services: input.profile.services || [],
              keywords: input.profile.keywords || [],
              source: input.profile.source,
              confirmedAt: input.profile.confirmedAt || null,
            },
            creativeBootstrap: { state: input.profile.brandType === 'personal_ip' ? 'PENDING' : 'NOT_REQUESTED', updatedAt: new Date().toISOString() },
          },
        },
      })
    }

    await provisionPostfastKeyForBrand({
      brandId: created.id,
      userId: brandOwnerId,
      tx,
    })

    await tx.brandSubscription.update({
      where: { id: input.subscriptionId },
      data: { brandId: created.id },
    })

    await seedInitialBrandStores(created.id, input.stores, tx)

    await queueBrandGrowthSync({
      brandId: created.id,
      dirtyPaths: ['*'],
      mode: 'BACKFILL',
      actor: { id: input.ownerId, email: input.ownerEmail, type: 'HUMAN', roles: ['BRAND_OWNER'] },
      tx,
    })

    return { brand: created, alreadyCreated: false }
  })
  const brand = result.brand
  console.log(`[createBrand] $transaction done, brand.id=${brand.id}, alreadyCreated=${result.alreadyCreated} (${Date.now() - t0}ms)`)

  if (!result.alreadyCreated && input.profile?.brandType === 'personal_ip') {
    void bootstrapPersonalIpCreativeFeed(brandOwnerId, brand.id, input.profile)
  }

  syncBrandGrowthState(brand.id).catch(error => {
    console.error('[createBrand] Growth snapshot deferred:', error)
  })

  if (result.alreadyCreated) {
    provisionPostfastKeyForBrand({
      brandId: brand.id,
      userId: brand.ownerId,
    }).catch(error => {
      console.error('[createBrand] existing PostFast key allocation failed:', error)
    })
    ensureBrandWorkspace(brand.id).catch((workspaceError) => {
      console.error('[createBrand] existing workspace init failed:', workspaceError)
    })
    return { ok: true as const, brand, alreadyCreated: true as const, agentId: null }
  }

  // 4. Outside transaction: initialize crew and compatibility mappings
  try {
    console.log(`[createBrand] createMarketingCrew start (${Date.now() - t0}ms)`)
    const crew = await createMarketingCrew(brand.id)
    console.log(`[createBrand] createMarketingCrew done, crew.id=${crew.id} (${Date.now() - t0}ms)`)

    // Brand owner is NOT a crew member — they are the client/principal.
    // Only add the submitter (ownerId) to the crew if they are a different
    // person from the brand owner (e.g. an AMC staff member who created the
    // brand on behalf of the client).
    if (brandOwnerId !== input.ownerId) {
      console.log(`[createBrand] addCrewMember(submitter) start (${Date.now() - t0}ms)`)
      await addCrewMember(crew.id, input.ownerId, 'OWNER')
      console.log(`[createBrand] addCrewMember(submitter) done (${Date.now() - t0}ms)`)
    }

    console.log(`[createBrand] brandOwner.upsert start (${Date.now() - t0}ms)`)
    await prisma.brandOwner.upsert({
      where: { brandId_userId: { brandId: brand.id, userId: brandOwnerId } },
      create: { brandId: brand.id, userId: brandOwnerId, role: 'owner' },
      update: { role: 'owner' },
    })
    console.log(`[createBrand] brandOwner.upsert done (${Date.now() - t0}ms)`)

    console.log(`[createBrand] userBusinessRole.upsert start (${Date.now() - t0}ms)`)
    await prisma.userBusinessRole.upsert({
      where: { userId_role: { userId: brandOwnerId, role: 'BRAND_OWNER' } },
      create: { userId: brandOwnerId, role: 'BRAND_OWNER' },
      update: {},
    })
    console.log(`[createBrand] userBusinessRole.upsert done (${Date.now() - t0}ms)`)

    if (brandOwnerId !== input.ownerId) {
      await prisma.brandOwner.upsert({
        where: { brandId_userId: { brandId: brand.id, userId: input.ownerId } },
        create: { brandId: brand.id, userId: input.ownerId, role: 'collaborator' },
        update: { role: 'collaborator' },
      })
    }
  } catch (syncError) {
    console.error('[createBrand] Auxiliary mappings setup failed (non-fatal):', syncError)
  }

  console.log(`[createBrand] ensureBrandWorkspace (async, non-blocking) (${Date.now() - t0}ms)`)
  ensureBrandWorkspace(brand.id).catch((workspaceError) => {
    console.error('[createBrand] workspace init failed:', workspaceError)
  })

  console.log(`[createBrand] resolveAssignment (async, non-blocking) (${Date.now() - t0}ms)`)

  // Assign an AMC principal from the pool asynchronously
  resolveAssignment({
    subjectType: 'brand_create',
    subjectId: brand.id,
    industry: input.description || null,
    region: input.timezone || null,
    createdBy: 'system',
  }).then((result: any) => {
    console.log('[createBrandForActivatedSubscription] Background principal assignment succeeded:', result.selectedAgentId)
  }).catch((assignmentError: any) => {
    console.error('[createBrandForActivatedSubscription] Background principal assignment failed:', assignmentError)
  })

  // MM subscriptions send their durable quotation instead of a second terms email.
  if (input.notificationMode !== 'quotation') {
    // Send congrats onboarding email with e-contract (non-blocking)
    const mmHost = process.env.NEXT_PUBLIC_MM_HOST || 'https://amc-mm.immedi.ai'
    prisma.user.findUnique({
      where: { id: brandOwner.user.id },
      select: { nickname: true }
    }).then((u: { nickname: string | null } | null) => {
      const finalNickname = u?.nickname || normalizedOwnerEmail.split('@')[0]
      import('@/lib/email').then(({ sendBrandCongratsEmailWithContract }) => {
        sendBrandCongratsEmailWithContract({
          to: normalizedOwnerEmail,
          nickname: finalNickname,
          brandName: brand.name,
          planName: subscription.planName,
          mmInviteLink: mmHost,
        }).then((res: any) => {
          console.log(`[createBrand] Onboarding email sent: success=${res.success}`)
        }).catch((err: any) => {
          console.error('[createBrand] Failed to send onboarding email:', err)
        })
      }).catch((importErr: any) => {
        console.error('[createBrand] Failed to import email lib:', importErr)
      })
    }).catch((dbErr: any) => {
      console.error('[createBrand] Failed to fetch user nickname for email:', dbErr)
    })
  }

  // Lookup salesperson (the AMC staff member who referred/invited the brand owner)
  let salespersonName: string | null = null
  let salespersonEmail: string | null = null
  try {
    const ownerUser = await prisma.user.findUnique({
      where: { id: input.ownerId },
      select: {
        referredById: true,
        referredBy: { select: { id: true, nickname: true, email: true } },
      },
    })
    if (ownerUser?.referredBy) {
      salespersonName  = ownerUser.referredBy.nickname || ownerUser.referredBy.email
      salespersonEmail = ownerUser.referredBy.email
    }
  } catch (lookupErr) {
    console.warn('[createBrand] salesperson lookup failed (non-fatal):', lookupErr)
  }

  // Fire-and-forget ERP onboarding flow (Sales Order + Finance + Follow-up tasks)
  triggerErpOnboardingFlow({
    subscription: {
      id:             subscription.id,
      planId:         subscription.planId,
      planName:       subscription.planName,
      totalDueUsd:    subscription.totalDueUsd ?? 0,
      durationMonths: subscription.durationMonths,
      selectedAddons: subscription.selectedAddons ?? undefined,
    },
    brandName:       brand.name,
    salespersonName,
    salespersonEmail,
    trialEndsAt:     subscription.trialEndsAt ?? undefined,
  }).catch((erpErr: unknown) => {
    console.error('[createBrand] ERP onboarding flow failed (non-fatal):', erpErr)
  })

  return { ok: true as const, brand, alreadyCreated: false as const, agentId: null }
}
