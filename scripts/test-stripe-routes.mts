import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import * as crypto from 'node:crypto'
import ts from 'typescript'
import Stripe from 'stripe'

const sampleKey = 'test-fixture'
const signingSecret = 'local-webhook-test'
function loadRoute(path: string, dependencies: Record<string, unknown>) {
  const exports: Record<string, any> = {}
  const code = ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const modules = { 'next/server': { NextResponse: Response }, ...dependencies }
  vm.runInNewContext(code, { exports, require: (key: keyof typeof modules) => {
    assert.ok(key in modules, key); return modules[key]
  }, process: { env: { STRIPE_SECRET_KEY: sampleKey, STRIPE_WEBHOOK_SECRET: signingSecret } }, Date, console })
  return exports
}

test('signed webhook dispatch, independent business handler, legacy Checkout, invalid signature and retry', async () => {
  const client = new Stripe(sampleKey)
  let legacyCalls = 0, paidCalls = 0, retry = true
  const registry = { second_order_type: () => { paidCalls++ } }
  const { POST } = loadRoute('src/app/api/integrations/stripe/webhook/route.ts', {
    stripe: { default: Stripe }, '@/lib/prisma': { prisma: {} }, '@/lib/payments/handlers': { paymentHandlers: registry, renewalHandlers: {} },
    '@/lib/subscription/service': { activateSubscriptionByPaymentSession: () => { legacyCalls++ } },
    '@/lib/payments/settlement': { settleSession: (_stripe: Stripe, _checkout: unknown, handlers: typeof registry) => {
      if (retry) { retry = false; throw new Error('delivery unavailable') }
      handlers.second_order_type()
    } },
  })
  async function send(metadata: object, valid: boolean) {
    const payload = JSON.stringify({ type: 'checkout.session.completed', data: { object: { id: 'cs_fixture', metadata, payment_status: 'paid' } } })
    const header = client.webhooks.generateTestHeaderString({ payload, secret: valid ? signingSecret : 'invalid' })
    return POST(new Request('https://example.test/webhook', { method: 'POST', body: payload, headers: { 'stripe-signature': header } }))
  }
  assert.equal((await send({ amc_payment: 'second' }, false)).status, 400)
  assert.equal((await send({ amc_payment: 'second' }, true)).status, 500)
  assert.equal((await send({ amc_payment: 'second' }, true)).status, 200)
  assert.equal(paidCalls, 1); assert.equal(legacyCalls, 0)
  assert.equal((await send({}, true)).status, 200); assert.equal(legacyCalls, 1)
})

test('signed invoice snapshots route AMC invoices across endpoint API versions', async () => {
  const client = new Stripe(sampleKey)
  const fetched: string[] = []
  const settled: string[] = []
  class Provider {
    webhooks = client.webhooks
    invoices = { retrieve: async (id: string) => { fetched.push(id); return { id, status: 'paid' } } }
  }
  const { POST } = loadRoute('src/app/api/integrations/stripe/webhook/route.ts', {
    stripe: { default: Provider }, '@/lib/prisma': {}, '@/lib/subscription/service': {},
    '@/lib/payments/handlers': { paymentHandlers: {}, renewalHandlers: {} },
    '@/lib/payments/settlement': { settleInvoice: (_: unknown, invoice: { id: string; status: string }) => {
      assert.equal(invoice.status, 'paid'); settled.push(invoice.id)
    } },
  })
  const details = { metadata: { amc_payment: 'fixture' } }
  for (const invoice of [
    { id: 'in_modern', parent: { subscription_details: details } },
    { id: 'in_legacy', subscription_details: details },
    { id: 'in_foreign', subscription_details: { metadata: {} } },
  ]) {
    const payload = JSON.stringify({ type: 'invoice.paid', data: { object: invoice } })
    const signature = client.webhooks.generateTestHeaderString({ payload, secret: signingSecret })
    const response = await POST(new Request('https://example.test/webhook', { method: 'POST', body: payload, headers: { 'stripe-signature': signature } }))
    assert.equal(response.status, 200)
  }
  assert.deepEqual(fetched, ['in_modern', 'in_legacy'])
  assert.deepEqual(settled, fetched)
})

test('cancel and resume change the Stripe yearly agreement and preserve the paid term', async () => {
  const end = new Date('2027-12-04T00:00:00Z')
  let cancelled = false, permitted = true, available = true
  const calls: boolean[] = []
  class Provider {
    subscriptions = { update: async (id: string, args: { cancel_at_period_end: boolean }) => {
      assert.equal(id, 'sub_fixture')
      if (!available) throw Error('Stripe unavailable')
      calls.push(args.cancel_at_period_end)
    } }
  }
  const { POST } = loadRoute('src/app/api/brands/[id]/subscription/manage/route.ts', {
    stripe: { default: Provider }, '@/lib/auth-v2': { authenticateRequest: () => ({ globalRoles: [], userId: 'owner' }), canAccessBrand: () => permitted },
    '@/lib/brandAccess': { canSessionAccessBrandProject: () => true }, '@/lib/prisma': { prisma: {
      paymentOrder: { findUnique: () => ({ mode: 'annual_paynow', stripeSubscriptionId: 'sub_fixture' }) },
      brandSubscription: { findFirst: () => ({ id: 'brand_sub', contractEndDate: end }),
        update: ({ data }: any) => { assert.equal(data.contractEndDate, undefined); cancelled = data.cancelAtPeriodEnd; return { contractEndDate: end } } },
    } },
  })
  const manage = (action: string) => POST(new Request('https://example.test/manage', { method: 'POST', body: JSON.stringify({ action }) }), { params: Promise.resolve({ id: 'brand' }) })
  assert.equal((await manage('schedule_cancel')).status, 200); assert.equal(cancelled, true)
  available = false
  assert.equal((await manage('resume')).status, 502); assert.equal(cancelled, true)
  available = true
  assert.equal((await manage('resume')).status, 200); assert.equal(cancelled, false)
  permitted = false
  assert.equal((await manage('schedule_cancel')).status, 403)
  assert.deepEqual(calls, [true, false])
})

test('brand purchase persists once and renews the paid term without a browser return', {
  skip: !process.env.AMC_PAYMENT_TEST_DATABASE_URL,
}, async () => {
  const isolated = new URL(process.env.AMC_PAYMENT_TEST_DATABASE_URL!)
  assert.ok(['localhost', '127.0.0.1'].includes(isolated.hostname))
  process.env.DATABASE_URL = isolated.href
  const { prisma } = await import('../src/lib/prisma.ts')
  const { recordPayment } = await import('../src/lib/payments/settlement.ts')
  const id = crypto.randomUUID()
  let newBrands = 0
  const business = loadRoute('src/lib/subscription/onlinePayment.ts', {
    'node:crypto': crypto, '@/lib/prisma': { prisma }, '@/lib/payments/checkout': {},
    './service': { createBrandForActivatedSubscription: async () => {
      const brand = await prisma.brand.create({ data: { name: 'Payment test brand' } })
      await prisma.brandSubscription.update({ where: { id }, data: { brandId: brand.id } })
      newBrands++
      return { ok: true, brand }
    } },
    './quotationService': { queueSubscriptionQuotation: async () => {} },
    '@/lib/integrations/immediErp': {}, '@/lib/brandGrowthSync': { queueBrandGrowthSync: async () => {} }, '@/lib/email': {},
  })
  const create = (db: any) => db.brandSubscription.create({ data: { id, planId: 'essential', planName: 'Fixture',
    durationMonths: 12, billedMonths: 12, monthlyBaseUsd: 100, totalDueUsd: 1200, currency: 'SGD' } })
  const input = { ownerId: 'fixture', mode: 'annual_card', currency: 'SGD', firstCents: 109000, renewalCents: 130800,
    billingEmail: 'owner@example.test', description: 'Fixture plan', context: { name: 'Fixture', client: 'mm', ownerEmail: 'owner@example.test' } }
  try {
    const [order, duplicate] = await Promise.all([business.savePurchase(id, create, input), business.savePurchase(id, create, input)])
    assert.equal(order.id, duplicate.id)
    const first = { providerId: crypto.randomUUID(), periodKey: 'first', currency: 'sgd', total: 109000, received: 109000,
      periodEnd: new Date('2028-01-01Z'), paidAt: new Date('2027-01-01Z'), actionUrl: null }
    const handlers = { brand_subscription: business.fulfillBrandPayment }
    await recordPayment(order, first, handlers)
    await recordPayment(order, first, handlers)
    const next = { ...first, providerId: crypto.randomUUID(), periodKey: '2028', total: 130800, received: null,
      periodEnd: new Date('2029-01-01Z'), paidAt: null }
    await recordPayment(order, next, handlers)
    assert.equal((await prisma.brandSubscription.findUniqueOrThrow({ where: { id } })).contractEndDate.toISOString(), first.periodEnd.toISOString())
    const paid = { ...next, received: 130800, paidAt: new Date('2028-01-01Z') }
    await recordPayment(order, paid, handlers)
    await recordPayment(order, paid, handlers)
    const subscription = await prisma.brandSubscription.findUniqueOrThrow({ where: { id } })
    assert.equal(subscription.status, 'ACTIVE')
    assert.ok(subscription.brandId)
    assert.equal(newBrands, 1)
    assert.equal(subscription.contractEndDate.toISOString(), next.periodEnd.toISOString())
  } finally { await prisma.$disconnect() }
})
