import type Stripe from 'stripe'
import type { PaymentOrder, Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'

export type PaymentMode = 'once' | 'annual_card' | 'annual_paynow'
export type PaymentRequest = {
  orderType: string
  orderId: string
  ownerId: string
  mode: PaymentMode
  currency: string
  firstCents: number
  renewalCents: number | null
  description: string
  billingEmail: string
  context: Prisma.InputJsonObject
}

export async function openPayment(stripe: Stripe, request: PaymentRequest, successUrl: string, cancelUrl: string) {
  if (request.currency !== 'SGD' || !Number.isSafeInteger(request.firstCents) || request.firstCents < 0 ||
      (request.mode !== 'once' && (!Number.isSafeInteger(request.renewalCents) || !request.renewalCents || request.renewalCents < 0))) {
    throw new Error('Invalid payment agreement')
  }
  const { orderType, orderId } = request
  const order = await prisma.paymentOrder.upsert({
    where: { orderType_orderId: { orderType, orderId } }, create: request, update: { orderType },
  })
  if (order.ownerId !== request.ownerId || order.mode !== request.mode || order.firstCents !== request.firstCents ||
      order.renewalCents !== request.renewalCents || order.currency !== request.currency || order.billingEmail !== request.billingEmail) {
    throw new Error('This order already has a different payment agreement')
  }
  let previous = await prisma.paymentAttempt.findFirst({ where: { orderId: order.id }, orderBy: { number: 'desc' } })
  if (previous?.providerId?.startsWith('cs_') && !previous.expired) {
    const session = await stripe.checkout.sessions.retrieve(previous.providerId)
    if (session.status === 'open' && session.url) return { paymentId: order.id, id: session.id, url: session.url }
    if (session.status === 'expired') {
      previous = await prisma.paymentAttempt.update({ where: { id: previous.id }, data: { expired: true } })
    } else if (session.status === 'complete') {
      return { paymentId: order.id, id: session.id, url: successUrl.replace('{CHECKOUT_SESSION_ID}', session.id) }
    }
  }
  if (previous?.url && previous.providerId && !previous.expired) {
    return { paymentId: order.id, id: previous.providerId, url: previous.url }
  }
  const number = previous ? previous.number + Number(previous.expired) : 1
  const attempt = await prisma.paymentAttempt.upsert({
    where: { orderId_number: { orderId: order.id, number } }, update: { number }, create: { orderId: order.id, number },
  })
  if (Date.now() - attempt.createdAt.getTime() >= 23 * 3600_000) throw new Error('Payment attempt requires reconciliation before retry')
  const key = (operation: string) => ({ idempotencyKey: 'amc:' + attempt.id + ':' + operation })
  const metadata = { amc_payment: order.id, amc_attempt: attempt.id }
  const currency = order.currency.toLowerCase()
  const price = { currency, product_data: { name: order.description } }
  const recurring = { interval: 'year' as const }
  const renewal = order.renewalCents
  let id: string
  let url: string | null
  if (order.mode === 'once') {
    const session = await stripe.checkout.sessions.create({
      mode: 'payment', customer_email: order.billingEmail, metadata, success_url: successUrl, cancel_url: cancelUrl,
      adaptive_pricing: { enabled: false }, payment_method_types: ['card', 'paynow'],
      line_items: [{ quantity: 1, price_data: { ...price, unit_amount: order.firstCents } }],
    }, key('checkout'))
    id = session.id
    url = session.url
  } else {
    if (renewal == null || renewal <= 0) throw new Error('Missing agreed renewal amount')
    const difference = order.firstCents - renewal
    const coupon = difference < 0 ? await stripe.coupons.create({
      currency, amount_off: -difference, duration: 'once', name: 'First-year discount',
    }, key('discount')) : null
    const discounts = coupon ? [{ coupon: coupon.id }] : undefined
    if (order.mode === 'annual_card') {
      const line_items: Stripe.Checkout.SessionCreateParams.LineItem[] = [
        { quantity: 1, price_data: { ...price, recurring, unit_amount: renewal } },
      ]
      if (difference > 0) line_items.push({ quantity: 1, price_data: { ...price, product_data: { name: 'First-year services' }, unit_amount: difference } })
      const session = await stripe.checkout.sessions.create({
        mode: 'subscription', metadata, customer_email: order.billingEmail, subscription_data: { metadata },
        success_url: successUrl, cancel_url: cancelUrl, payment_method_types: ['card'], discounts, line_items,
        adaptive_pricing: { enabled: false },
      }, key('checkout'))
      id = session.id
      url = session.url
    } else {
      const product = await stripe.products.create({ name: order.description, metadata }, key('product'))
      const customer = await stripe.customers.create({ email: order.billingEmail, metadata }, key('customer'))
      const subscription = await stripe.subscriptions.create({
        customer: customer.id, metadata, collection_method: 'send_invoice', days_until_due: 7,
        payment_settings: { payment_method_types: ['paynow'] }, discounts,
        items: [{ price_data: { currency, recurring, product: product.id, unit_amount: renewal } }],
        add_invoice_items: difference > 0 ? [{ price_data: { currency, product: product.id, unit_amount: difference } }] : undefined,
      }, key('subscription'))
      await bindSubscription(order, subscription.id)
      if (typeof subscription.latest_invoice !== 'string') throw new Error('Stripe did not return a billing invoice')
      let invoice = await stripe.invoices.retrieve(subscription.latest_invoice)
      if (invoice.status === 'draft') invoice = await stripe.invoices.finalizeInvoice(invoice.id, {}, key('finalize'))
      if (invoice.status === 'open') await stripe.invoices.sendInvoice(invoice.id, {}, key('send'))
      id = invoice.id
      url = invoice.hosted_invoice_url ?? null
    }
  }
  if (!url) throw new Error('Stripe did not return a payment URL')
  await prisma.paymentAttempt.update({ where: { id: attempt.id }, data: { providerId: id, url } })
  return { paymentId: order.id, id, url }
}

export async function bindSubscription(order: PaymentOrder, stripeSubscriptionId: string) {
  const bound = await prisma.paymentOrder.updateMany({
    where: { id: order.id, OR: [{ stripeSubscriptionId: null }, { stripeSubscriptionId }] }, data: { stripeSubscriptionId },
  })
  if (!bound.count) throw new Error('Stripe subscription does not match the payment agreement')
}
