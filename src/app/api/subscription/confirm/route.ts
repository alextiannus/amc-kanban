import { settleSession } from '@/lib/payments/settlement'
import { BRAND_ORDER, fulfillBrandPayment } from '@/lib/subscription/onlinePayment'
import { after, NextResponse } from 'next/server'
import { getSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { activateSubscriptionByPaymentSession, createBrandForActivatedSubscription } from '@/lib/subscription/service'
import { triggerErpOnboardingFlow } from '@/lib/integrations/immediErp'
import Stripe from 'stripe'
import { sendSubscriptionSuccessEmail } from '@/lib/email'
import { queueSubscriptionQuotation, dispatchSubscriptionQuotation } from '@/lib/subscription/quotationService'

const stripeKey = process.env.STRIPE_SECRET_KEY
const stripe = stripeKey ? new Stripe(stripeKey) : null

export async function POST(request: Request) {
  const session = await getSession()
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  if (!stripe) {
    return NextResponse.json({ error: 'Online payment is not configured. Missing STRIPE_SECRET_KEY.' }, { status: 503 })
  }

  const body = await request.json()
  const checkoutSessionId = String(body.checkoutSessionId ?? '')
  const subscriptionId = String(body.subscriptionId ?? '')

  if (!checkoutSessionId || !subscriptionId) {
    return NextResponse.json({ error: 'checkoutSessionId and subscriptionId are required' }, { status: 400 })
  }

  const sub = await prisma.brandSubscription.findFirst({
    where: { id: subscriptionId, createdById: session.user.id },
  })
  if (!sub) return NextResponse.json({ error: 'Subscription order not found' }, { status: 404 })

  const checkout = await stripe.checkout.sessions.retrieve(checkoutSessionId)

  if (checkout.id !== sub.paymentSessionId) {
    return NextResponse.json({ error: 'Checkout session does not match the subscription order' }, { status: 400 })
  }

  if (checkout.metadata?.amc_payment) {
    const order = await prisma.paymentOrder.findUnique({ where: { id: checkout.metadata.amc_payment } })
    if (order?.orderType !== BRAND_ORDER || order.orderId !== sub.id || order.ownerId !== session.user.id) {
      return NextResponse.json({ error: 'Payment order mismatch' }, { status: 409 })
    }
    await settleSession(stripe, checkout, { [BRAND_ORDER]: fulfillBrandPayment })
    const receipt = await prisma.paymentReceipt.findUnique({ where: { orderId_periodKey: { orderId: order.id, periodKey: 'first' } } })
    if (!receipt?.fulfilledAt) return NextResponse.json({ error: 'Awaiting payment confirmation', paymentUrl: sub.paymentUrl }, { status: 409 })
    const updated = await prisma.brandSubscription.findUniqueOrThrow({ where: { id: sub.id }, include: { brand: true } })
    return NextResponse.json({ ok: true, subscription: updated, brand: updated.brand, agentId: null })
  }

  if (checkout.payment_status !== 'paid') {
    return NextResponse.json({ error: `Payment status is ${checkout.payment_status}` }, { status: 400 })
  }

  const activated = await activateSubscriptionByPaymentSession(checkoutSessionId)
  if (!activated.ok) {
    return NextResponse.json({ error: 'Subscription order not found by payment session' }, { status: 404 })
  }

  const pendingBrandName = typeof checkout.metadata?.pendingBrandName === 'string'
    ? checkout.metadata.pendingBrandName.trim()
    : ''
  const pendingBrandLocation = typeof checkout.metadata?.pendingBrandLocation === 'string'
    ? checkout.metadata.pendingBrandLocation.trim()
    : ''
  const pendingBrandDescription = typeof checkout.metadata?.pendingBrandDescription === 'string'
    ? checkout.metadata.pendingBrandDescription.trim()
    : ''
  const pendingBrandAddress = typeof checkout.metadata?.pendingBrandAddress === 'string'
    ? checkout.metadata.pendingBrandAddress.trim()
    : ''
  const pendingBrandOwnerEmail = typeof checkout.metadata?.pendingBrandOwnerEmail === 'string'
    ? checkout.metadata.pendingBrandOwnerEmail.trim().toLowerCase()
    : ''
  const pendingBrandTimezone = typeof checkout.metadata?.pendingBrandTimezone === 'string'
    ? checkout.metadata.pendingBrandTimezone.trim()
    : ''
  let pendingBrandProfile: Parameters<typeof createBrandForActivatedSubscription>[0]['profile']
  try {
    const raw = JSON.parse(checkout.metadata?.pendingBrandProfile || '{}')
    if (raw.brandType === 'personal_ip' && typeof raw.industry === 'string' && Array.isArray(raw.services) && raw.services.length && Array.isArray(raw.keywords) && raw.keywords.length && raw.source === 'user_confirmed_registration') {
      pendingBrandProfile = raw
    } else if (raw.brandType === 'store') {
      pendingBrandProfile = { brandType: 'store', source: 'registration' }
    }
  } catch {
    pendingBrandProfile = undefined
  }

  const existingQuotation = await prisma.subscriptionQuotation.findUnique({ where: { subscriptionId }, select: { subscriptionId: true } })
  const useQuotation = Boolean(existingQuotation) || checkout.metadata?.clientType === 'mm' || request.headers.get('x-client-type') === 'mm'

  const createdBrand = pendingBrandName
    ? await createBrandForActivatedSubscription({
        subscriptionId,
        notificationMode: useQuotation ? 'quotation' : 'service_terms',
        ownerId: session.user.id,
        name: pendingBrandName,
        description: pendingBrandDescription || null,
        location: pendingBrandLocation || null,
        ownerEmail: pendingBrandOwnerEmail || '',
        timezone: pendingBrandTimezone || null,
        address: pendingBrandAddress || null,
        profile: pendingBrandProfile,
      })
    : null
  if (pendingBrandName && !createdBrand?.ok) {
    return NextResponse.json(
      { error: '支付已确认，但品牌创建失败，请联系管理员处理。', reason: createdBrand?.reason || 'unknown' },
      { status: 500 }
    )
  }


  // Send Subscription Success Confirmation Email (No username/password)
  try {
    const userObj = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { email: true, nickname: true }
    })
    if (userObj?.email) {
      let targetBrandName = pendingBrandName
      if (!targetBrandName && sub.brandId) {
        const bObj = await prisma.brand.findUnique({ where: { id: sub.brandId }, select: { name: true } })
        targetBrandName = bObj?.name || ''
      }
      if (useQuotation) {
        const brand = createdBrand?.ok ? createdBrand.brand : sub.brandId
          ? await prisma.brand.findUnique({ where: { id: sub.brandId }, select: { name: true, address: true } }) : null
        await queueSubscriptionQuotation({
          subscriptionId, userId: session.user.id, recipient: userObj.email,
          customer: targetBrandName || userObj.nickname || userObj.email,
          brandName: targetBrandName || brand?.name || '', address: pendingBrandAddress || brand?.address || undefined,
        })
        after(async () => {
          try { await dispatchSubscriptionQuotation(subscriptionId) }
          catch { console.error('[confirm_subscription] Quotation dispatch deferred to durable worker') }
        })
      } else {
        sendSubscriptionSuccessEmail({
          to: userObj.email,
          nickname: userObj.nickname || userObj.email.split('@')[0],
          brandName: targetBrandName || '您的品牌',
          planName: sub.planName,
        }).catch((emailErr) => {
          console.error('[confirm_subscription_email] background email failed:', emailErr)
        })
      }
    }
  } catch (emailErr) {
    console.error('[confirm_subscription_email] failed to initiate success email:', emailErr)
  }

  // Trigger ERP onboarding for new activations that didn't go through brand creation
  // (brand creation already triggers ERP internally; this handles subscription-only flows)
  if (!activated.alreadyActive && !pendingBrandName) {
    const activatedSub = activated.subscription
    if (activatedSub) {
      triggerErpOnboardingFlow({
        subscription: {
          id:             activatedSub.id,
          planId:         activatedSub.planId,
          planName:       activatedSub.planName,
          totalDueUsd:    activatedSub.totalDueUsd ?? 0,
          durationMonths: activatedSub.durationMonths,
          selectedAddons: activatedSub.selectedAddons ?? undefined,
        },
        brandName: (sub.brandId
          ? (await prisma.brand.findUnique({ where: { id: sub.brandId }, select: { name: true } }))?.name
          : null) || '未命名品牌',
      }).catch((erpErr: unknown) => {
        console.error('[confirm_subscription] ERP onboarding failed (non-fatal):', erpErr)
      })
    }
  }

  return NextResponse.json({
    ok: true,
    subscription: activated.subscription,
    alreadyActive: activated.alreadyActive,
    agentId: null,
    brand: createdBrand?.ok ? createdBrand.brand : null,
  })
}
