import { createHash } from 'node:crypto'
import type { BrandSubscription, PaymentOrder, Prisma } from '@prisma/client'
import type Stripe from 'stripe'
import { prisma } from '@/lib/prisma'
import { openPayment, type PaymentMode, type PaymentRequest } from '@/lib/payments/checkout'
import { createBrandForActivatedSubscription } from './service'
import type { PaidHandler } from '@/lib/payments/settlement'
import { subscriptionQuote } from './paymentQuote'
import { queueSubscriptionQuotation } from './quotationService'
import { triggerErpOnboardingFlow } from '@/lib/integrations/immediErp'
import { queueBrandGrowthSync } from '@/lib/brandGrowthSync'
import { sendSubscriptionSuccessEmail } from '@/lib/email'

export const BRAND_ORDER = 'brand_subscription'
type BrandContext = NonNullable<Parameters<typeof createBrandForActivatedSubscription>[0]['profile']>
export type PaymentContext = {
  name: string; ownerEmail: string; location: string; description: string; timezone: string; address: string
  profile?: BrandContext; client: string; originalTotal: number; companyName: string; uen: string
  returnPath?: string; returnTo: string
}

export function brandPaymentContext(body: Record<string, unknown>, input: Omit<PaymentContext, 'profile' | 'returnTo' | 'companyName' | 'uen'>): PaymentContext {
  const context: PaymentContext = { ...input, companyName: String(body.quotationCompanyName || '').trim(),
    uen: String(body.quotationUen || '').trim(), returnTo: '' }
  if (typeof body.returnTo === 'string' && /^\/(?!\/)/.test(body.returnTo)) context.returnTo = body.returnTo
  if (body.pendingBrandType === 'personal_ip' && body.pendingBrandProfileConfirmed === true) {
    const services = Array.isArray(body.pendingBrandServices) ? body.pendingBrandServices.slice(0, 24).flatMap(item =>
      item && typeof item.id === 'string' && typeof item.name === 'string'
        ? [{ id: item.id.slice(0, 160), name: item.name.slice(0, 160) }] : []) : []
    context.profile = { brandType: 'personal_ip', industry: String(body.pendingBrandIndustry || '').slice(0, 160),
      services, keywords: Array.isArray(body.pendingBrandKeywords) ? body.pendingBrandKeywords.slice(0, 24).map(word => String(word).slice(0, 160)) : [],
      source: 'user_confirmed_registration' }
  } else if (body.pendingBrandType === 'store') {
    context.profile = { brandType: 'store', source: 'registration' }
  }
  return context
}

export async function purchaseKey(ownerId: string, body: Record<string, unknown>) {
  const key = body.requestKey ?? 'legacy'
  if (typeof key !== 'string' || key.length > 128 || !key.trim()) throw new Error('Invalid purchase identifier')
  const fields = Object.keys(body).sort().filter(k => !['quoteOnly', 'acceptedQuote', 'requestKey'].includes(k))
  const digest = (value: string) => 'pay_' + createHash('sha256').update(value).digest('hex')
  let id = digest(JSON.stringify([ownerId, key, fields.map(k => [k, body[k]])]))
  // A legacy request can recur next year. Keep retries attached to the original
  // order across midnight and allocate a new purchase only after the paid term.
  if (!body.requestKey) {
    for (;;) {
      const prior = await prisma.brandSubscription.findUnique({ where: { id }, select: { paidAt: true, contractEndDate: true } })
      if (!prior?.paidAt || !prior.contractEndDate || prior.contractEndDate.getTime() > Date.now()) break
      id = digest(id + prior.contractEndDate.toISOString())
    }
  }
  return id
}

export async function savePurchase(id: string, create: (db: Prisma.TransactionClient, id: string) => Promise<BrandSubscription>,
  request: Omit<PaymentRequest, 'orderId' | 'orderType'>) {
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${id}, 0))`
    const existing = await tx.paymentOrder.findUnique({ where: { orderType_orderId: { orderType: BRAND_ORDER, orderId: id } } })
    if (existing) {
      if (existing.firstCents !== request.firstCents || existing.renewalCents !== request.renewalCents || existing.mode !== request.mode) {
        throw new Error('Concurrent purchase has a different agreed price')
      }
      return existing
    }
    await create(tx, id)
    return tx.paymentOrder.create({ data: { ...request, orderType: BRAND_ORDER, orderId: id } })
  })
}

export function consentMatches(order: PaymentOrder, accepted: unknown) {
  if (!accepted) return order.mode === 'once'
  const values = accepted as Record<string, unknown>
  return values.email === order.billingEmail && values.firstCents === order.firstCents &&
    (order.mode === 'once' || values.renewalCents === order.renewalCents)
}

export async function checkoutForPurchase(stripe: Stripe, id: string, origin: string) {
  const order = await prisma.paymentOrder.findUniqueOrThrow({ where: { orderType_orderId: { orderType: BRAND_ORDER, orderId: id } } })
  const context = order.context as unknown as PaymentContext
  const base = context.client === 'mm' ? new URL('/dashboard', process.env.MM_PUBLIC_URL || 'https://amc-mm.immedi.ai').href
    : new URL(context.returnPath || '/admin', origin).href
  const params = new URLSearchParams({ sub: id })
  if (context.name) params.set('newBrandName', context.name)
  if (context.returnTo) params.set('returnTo', context.returnTo)
  const paid = await openPayment(stripe, { ...order, mode: order.mode as PaymentMode, context: order.context as Prisma.InputJsonObject },
    base + '?success=1&sid={CHECKOUT_SESSION_ID}&' + params, base + '?canceled=1&' + params)
  await prisma.brandSubscription.update({ where: { id }, data: { paymentSessionId: paid.id, paymentUrl: paid.url } })
  return { success: true, subscriptionId: id, checkoutSessionId: paid.id, checkoutUrl: paid.url, paymentId: paid.paymentId }
}

export function subscriptionRequest(mode: PaymentMode, ownerId: string, planName: string,
  quote: ReturnType<typeof subscriptionQuote>, context: PaymentContext) {
  return { ownerId, mode, currency: quote.currency, firstCents: quote.first.totalCents,
    renewalCents: mode === 'once' ? null : quote.renewal!.totalCents, description: 'AMC ' + planName + ' · 12 months',
    billingEmail: quote.email, context: { ...context, quote } as unknown as Prisma.InputJsonObject }
}

export const fulfillBrandPayment: PaidHandler = async (order, receipt) => {
  const paidAt = receipt.paidAt!
  const first = receipt.periodKey === 'first'
  const periodEnd = receipt.periodEnd ?? new Date(paidAt)
  if (!receipt.periodEnd) periodEnd.setUTCFullYear(periodEnd.getUTCFullYear() + 1)
  if (!first) {
    await prisma.brandSubscription.updateMany({ where: { id: order.orderId, OR: [
      { contractEndDate: null }, { contractEndDate: { lt: periodEnd } },
    ] }, data: { contractEndDate: periodEnd } })
    return
  }
  await prisma.brandSubscription.updateMany({ where: { id: order.orderId, paidAt: null },
    data: { status: 'ACTIVE', paidAt, contractStartDate: paidAt, billingStartsAt: paidAt } })
  await prisma.brandSubscription.updateMany({ where: { id: order.orderId, OR: [{ contractEndDate: null }, { contractEndDate: { lt: periodEnd } }] },
    data: { contractEndDate: periodEnd } })
  const ctx = order.context as unknown as PaymentContext
  if (ctx.name) {
    const brand = await createBrandForActivatedSubscription({
      subscriptionId: order.orderId, ownerId: order.ownerId, notificationMode: ctx.client === 'mm' ? 'quotation' : 'service_terms',
      name: ctx.name, ownerEmail: ctx.ownerEmail, description: ctx.description, address: ctx.address, timezone: ctx.timezone,
      location: ctx.location, profile: ctx.profile,
    })
    if (!brand.ok) throw new Error('Brand activation requires retry: ' + brand.reason)
  }
  const sub = await prisma.brandSubscription.findUniqueOrThrow({ where: { id: order.orderId }, include: { brand: true } })
  if (sub.brandId) await queueBrandGrowthSync({ brandId: sub.brandId, dirtyPaths: ['*'], mode: 'BACKFILL',
    actor: { id: order.ownerId, email: order.billingEmail, type: 'HUMAN', roles: ['BRAND_OWNER'] } })
  const brandName = sub.brand?.name || ctx.name
  if (!ctx.name) await triggerErpOnboardingFlow({ subscription: { id: sub.id, planId: sub.planId, planName: sub.planName,
    totalDueUsd: sub.totalDueUsd, durationMonths: sub.durationMonths, selectedAddons: sub.selectedAddons ?? undefined }, brandName })
  if (ctx.client === 'mm') {
    await queueSubscriptionQuotation({ subscriptionId: order.orderId, userId: order.ownerId, recipient: order.billingEmail,
      customer: brandName || order.billingEmail, brandName, address: ctx.address || sub.brand?.address || undefined,
      originalTotal: ctx.originalTotal, companyName: ctx.companyName, uen: ctx.uen })
  } else {
    await sendSubscriptionSuccessEmail({ to: order.billingEmail, nickname: order.billingEmail.split('@')[0], brandName, planName: sub.planName })
  }
}

export async function syncBrandRenewal(order: PaymentOrder, latest: Stripe.Subscription) {
  await prisma.brandSubscription.update({ where: { id: order.orderId }, data: {
    cancelAtPeriodEnd: latest.cancel_at_period_end || latest.status === 'canceled',
    cancelledAt: latest.ended_at ? new Date(latest.ended_at * 1000) : null,
  } })
}
