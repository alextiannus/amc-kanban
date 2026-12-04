import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type Stripe from 'stripe'
import { paymentChoice, subscriptionQuote } from '../src/lib/subscription/paymentQuote.ts'

test('SGD quotes, first-year discount, special renewal terms and explicit consent', () => {
  const quote = subscriptionQuote('essential', 1000, 1200, 'fixture@example.test')
  assert.deepEqual(quote.first, { netCents: 100000, gstCents: 9000, totalCents: 109000 })
  assert.equal(quote.renewal?.totalCents, 130800)
  assert.equal(subscriptionQuote('starter', 1000, 1000, '').renewal, null)
  assert.equal(paymentChoice({}, quote), 'once')
  assert.throws(() => paymentChoice({ collection: 'annual_card' }, quote))
  assert.throws(() => paymentChoice({ collection: 'annual_card', agreedToTerms: true, acceptedQuote: { firstCents: 100000 } }, quote))
})

test('PostgreSQL payment agreements, payment attempts and settlement with an independent order type', {
  skip: !process.env.AMC_PAYMENT_TEST_DATABASE_URL,
}, async () => {
  const isolated = new URL(process.env.AMC_PAYMENT_TEST_DATABASE_URL!)
  assert.ok(['localhost', '127.0.0.1'].includes(isolated.hostname))
  process.env.DATABASE_URL = isolated.href
  const { prisma } = await import('../src/lib/prisma.ts')
  const { openPayment } = await import('../src/lib/payments/checkout.ts')
  const { settleInvoice, settleSession } = await import('../src/lib/payments/settlement.ts')
  const stripeObjects = new Map<string, any>()
  const objectsByKey = new Map<string, any>()
  const sessions: any[] = []
  const subscriptions: any[] = []
  let lastInvoice: any
  function once(key: string, create: () => any) {
    if (!objectsByKey.has(key)) objectsByKey.set(key, create())
    return objectsByKey.get(key)
  }
  function invoice(id: string, subId: string, metadata: any, reason: string, total: number, start: number) {
    return { id, billing_reason: reason, currency: 'sgd', status: 'open', total, amount_paid: 0, status_transitions: {},
      hosted_invoice_url: 'https://fixture.example/invoice', parent: { subscription_details: { subscription: subId, metadata } },
      lines: { data: [{ parent: { type: 'subscription_item_details' }, period: { start, end: start + 31536000 } }] } }
  }
  const provider = {
    checkout: { sessions: {
      create: async (params: any, opts: any) => once(opts.idempotencyKey, () => {
        const id = 'cs_' + randomUUID()
        const row = { ...params, id, url: 'https://fixture.example/' + id, status: 'open', currency: 'sgd' }
        sessions.push(row); stripeObjects.set(id, row); return row
      }),
      retrieve: async (id: string) => stripeObjects.get(id),
    } },
    products: { create: async () => ({ id: 'prod_fixture' }) }, customers: { create: async () => ({ id: 'cus_fixture' }) },
    coupons: { create: async (params: any) => { assert.equal(params.duration, 'once'); assert.equal(params.amount_off, 200); return { id: 'coupon' } } },
    subscriptions: { create: async (params: any, opts: any) => once(opts.idempotencyKey, () => {
      const id = 'sub_' + randomUUID()
      lastInvoice = invoice('in_' + randomUUID(), id, params.metadata, 'subscription_create', 1200, 1800000000)
      lastInvoice.status = 'draft'; stripeObjects.set(lastInvoice.id, lastInvoice)
      subscriptions.push(params); return { id, latest_invoice: lastInvoice.id }
    }) },
    invoices: { retrieve: async (id: string) => stripeObjects.get(id), finalizeInvoice: async (id: string) => {
      const row = stripeObjects.get(id); row.status = 'open'; return row
    }, sendInvoice: async () => ({}) },
  } as unknown as Stripe
  const base = { orderType: 'test_service_order', orderId: randomUUID(), ownerId: 'test', currency: 'SGD',
    firstCents: 1200, renewalCents: null, description: 'Test service', billingEmail: 'fixture@example.test', context: {} }
  const open = (req: Parameters<typeof openPayment>[1]) => openPayment(provider, req, 'https://fixture.example/ok?sid={CHECKOUT_SESSION_ID}', 'https://fixture.example/back')
  let failOnce = true
  const deliveries: string[] = []
  const handlers = { test_service_order: async (_order: unknown, receipt: { id: string }) => {
    if (failOnce) { failOnce = false; throw new Error('Temporary fulfillment failure') }
    deliveries.push(receipt.id)
  } }
  try {
    const onceRequest = { ...base, mode: 'once' as const }
    const [one, replay] = await Promise.all([open(onceRequest), open(onceRequest)])
    assert.equal(one.id, replay.id)
    assert.deepEqual(sessions[0].payment_method_types, ['card', 'paynow'])
    assert.equal(sessions[0].line_items[0].price_data.unit_amount, 1200)
    sessions[0].status = 'expired'
    await settleSession(provider, sessions[0], handlers)
    const replacement = await open(onceRequest)
    assert.notEqual(one.id, replacement.id)
    const paid = Object.assign(sessions[1], { status: 'complete', payment_status: 'paid', amount_total: 1201 })
    await assert.rejects(settleSession(provider, paid, handlers), /reconcile/)
    paid.amount_total = 1200
    await assert.rejects(settleSession(provider, paid, handlers), /Temporary/)
    await settleSession(provider, paid, handlers)
    await settleSession(provider, paid, handlers)
    assert.equal(deliveries.length, 1)
    assert.equal(await settleSession(provider, { ...paid, metadata: {} }, handlers), false)

    const card = await open({ ...base, orderId: randomUUID(), mode: 'annual_card', firstCents: 800, renewalCents: 1000 })
    const cardSession = stripeObjects.get(card.id)
    assert.equal(cardSession.mode, 'subscription'); assert.deepEqual(cardSession.payment_method_types, ['card'])
    assert.equal(cardSession.line_items[0].price_data.recurring.interval, 'year')
    assert.equal(cardSession.discounts[0].coupon, 'coupon')
    const first = invoice('in_' + randomUUID(), 'sub_' + randomUUID(), cardSession.subscription_data.metadata, 'subscription_create', 800, 1800000000)
    Object.assign(first, { status: 'paid', amount_paid: 800, status_transitions: { paid_at: 1800000000 } })
    stripeObjects.set(first.id, first)
    await settleInvoice(provider, first, handlers)
    Object.assign(cardSession, { status: 'complete', subscription: first.parent.subscription_details.subscription, invoice: first.id })
    await settleSession(provider, cardSession, handlers)
    assert.equal(deliveries.length, 2)

    const manual = await open({ ...base, orderId: randomUUID(), mode: 'annual_paynow', renewalCents: 1000 })
    assert.equal(manual.id, lastInvoice.id)
    assert.equal(subscriptions[0].collection_method, 'send_invoice')
    assert.deepEqual(subscriptions[0].payment_settings.payment_method_types, ['paynow'])
    assert.equal(subscriptions[0].add_invoice_items[0].price_data.unit_amount, 200)
    await settleInvoice(provider, lastInvoice, handlers)
    assert.equal(deliveries.length, 2)
    Object.assign(lastInvoice, { status: 'paid', amount_paid: 1200, status_transitions: { paid_at: 1800000000 } })
    await settleInvoice(provider, lastInvoice, handlers)
    const annual = invoice('in_' + randomUUID(), lastInvoice.parent.subscription_details.subscription,
      subscriptions[0].metadata, 'subscription_cycle', 1000, 1831536000)
    await settleInvoice(provider, annual as any, handlers)
    assert.equal(deliveries.length, 3)
    const conflicting = { ...annual, id: 'in_' + randomUUID(), hosted_invoice_url: 'https://fixture.example/conflicting-invoice' }
    await assert.rejects(settleInvoice(provider, conflicting as any, handlers), /second charge/)
    const outstanding = await prisma.paymentReceipt.findUniqueOrThrow({ where: { providerId: annual.id } })
    assert.equal(outstanding.actionUrl, annual.hosted_invoice_url)
    assert.equal(outstanding.paidAt, null)
    Object.assign(annual, { status: 'paid', amount_paid: 1000, status_transitions: { paid_at: 1831536000 } })
    await settleInvoice(provider, annual as any, handlers)
    await settleInvoice(provider, annual as any, handlers)
    assert.equal(new Set(deliveries).size, 4)
    assert.equal(deliveries.length, 4)
  } finally { await prisma.$disconnect() }
})
