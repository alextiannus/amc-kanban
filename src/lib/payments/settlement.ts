import type { PaymentOrder, PaymentReceipt } from '@prisma/client'
import type Stripe from 'stripe'
import { prisma } from '@/lib/prisma'
import { bindSubscription } from './checkout'

export type PaidHandler = (order: PaymentOrder, receipt: PaymentReceipt) => Promise<void>
export type PaymentHandlers = Readonly<Record<string, PaidHandler>>

export async function recordPayment(order: PaymentOrder, input: {
  providerId: string; periodKey: string; currency: string; total: number; received: number | null
  periodEnd: Date | null; actionUrl: string | null; paidAt: Date | null
}, handlers: PaymentHandlers, db = prisma) {
  const expected = input.periodKey === 'first' ? order.firstCents : order.renewalCents
  if (expected == null || input.total !== expected || input.currency.toLowerCase() !== order.currency.toLowerCase() ||
      (input.paidAt && input.received !== expected)) throw new Error('Payment does not reconcile with agreed price')
  const receipt = await db.paymentReceipt.upsert({
    where: { orderId_periodKey: { orderId: order.id, periodKey: input.periodKey } },
    create: { orderId: order.id, periodKey: input.periodKey, providerId: input.providerId, expectedCents: expected,
      periodEnd: input.periodEnd, actionUrl: input.actionUrl }, update: { periodKey: input.periodKey },
  })
  if (receipt.providerId !== input.providerId) throw new Error('A second charge for the same period needs reconciliation')
  if (input.actionUrl && receipt.actionUrl !== input.actionUrl && !receipt.paidAt) {
    await db.paymentReceipt.updateMany({ where: { id: receipt.id, paidAt: null }, data: { actionUrl: input.actionUrl } })
  }
  if (!input.paidAt || receipt.fulfilledAt) return
  await db.paymentReceipt.updateMany({ where: { id: receipt.id, paidAt: null }, data: { receivedCents: input.received, paidAt: input.paidAt } })
  const paid = await db.paymentReceipt.findUniqueOrThrow({ where: { id: receipt.id } })
  const handler = handlers[order.orderType]
  if (!handler) throw new Error('Missing fulfillment handler for ' + order.orderType)
  const leaseUntil = new Date(Date.now() + 120_000)
  const claim = await db.paymentReceipt.updateMany({ where: {
    id: paid.id, fulfilledAt: null, OR: [{ leaseUntil: null }, { leaseUntil: { lt: new Date() } }],
  }, data: { leaseUntil } })
  if (!claim.count) throw new Error('Payment fulfillment is already in progress')
  try {
    await handler(order, paid)
    await db.paymentReceipt.updateMany({ where: { id: paid.id, leaseUntil }, data: { fulfilledAt: new Date(), leaseUntil: null } })
  } catch (error) {
    await db.paymentReceipt.updateMany({ where: { id: paid.id, leaseUntil }, data: { leaseUntil: null } })
    throw error
  }
}

async function findOrder(metadata: Stripe.Metadata | null | undefined) {
  if (!metadata?.amc_payment || !metadata.amc_attempt) return null
  const attempt = await prisma.paymentAttempt.findUnique({ where: { id: metadata.amc_attempt }, include: { order: true } })
  return attempt?.orderId === metadata.amc_payment ? attempt : null
}

export async function settleSession(stripe: Stripe, session: Stripe.Checkout.Session, handlers: PaymentHandlers) {
  const attempt = await findOrder(session.metadata)
  if (!attempt) return false
  if (attempt.providerId && attempt.providerId !== session.id) throw new Error('Mismatched checkout')
  if (session.status === 'expired') {
    await prisma.paymentAttempt.update({ where: { id: attempt.id }, data: { expired: true, providerId: session.id } })
    return true
  }
  if (!attempt.providerId) await prisma.paymentAttempt.updateMany({ where: { id: attempt.id, providerId: null },
    data: { providerId: session.id, url: session.url } })
  if (session.status !== 'complete') return true
  if (session.mode === 'subscription' && typeof session.subscription === 'string') {
    await bindSubscription(attempt.order, session.subscription)
    if (typeof session.invoice === 'string') await settleInvoice(stripe, await stripe.invoices.retrieve(session.invoice), handlers)
  } else if (session.mode === 'payment' && session.payment_status !== 'unpaid' && session.amount_total != null) {
    await recordPayment(attempt.order, {
      providerId: session.id, periodKey: 'first', currency: session.currency || '', total: session.amount_total, received: session.amount_total,
      periodEnd: null, paidAt: new Date(), actionUrl: session.url,
    }, handlers)
  }
  return true
}

export async function settleInvoice(stripe: Stripe, invoice: Stripe.Invoice, handlers: PaymentHandlers) {
  const details = invoice.parent?.subscription_details
  const attempt = await findOrder(details?.metadata)
  if (!attempt || typeof details?.subscription !== 'string') return false
  if (attempt.order.mode === 'once') throw new Error('Unexpected subscription invoice')
  await bindSubscription(attempt.order, details.subscription)
  if (invoice.billing_reason !== 'subscription_create' && invoice.billing_reason !== 'subscription_cycle') return true
  const line = invoice.lines.data.find(item => item.parent?.type === 'subscription_item_details')
  if (!line) throw new Error('Missing annual subscription period')
  const paid = invoice.status === 'paid'
  // Settlement is monotonic when an older open invoice follows a paid invoice.
  if (!paid && invoice.status !== 'open') return true
  await recordPayment(attempt.order, {
    providerId: invoice.id, periodKey: invoice.billing_reason === 'subscription_create' ? 'first' : String(line.period.start),
    total: invoice.total, currency: invoice.currency, received: paid ? invoice.amount_paid : null,
    periodEnd: new Date(line.period.end * 1000), actionUrl: invoice.hosted_invoice_url ?? null,
    paidAt: paid ? new Date((invoice.status_transitions.paid_at ?? invoice.created) * 1000) : null,
  }, handlers)
  return true
}
