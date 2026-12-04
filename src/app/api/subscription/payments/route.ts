import { NextResponse } from 'next/server'
import Stripe from 'stripe'
import { getSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { BRAND_ORDER, checkoutForPurchase } from '@/lib/subscription/onlinePayment'

export async function GET(request: Request) {
  const session = await getSession()
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const brandId = new URL(request.url).searchParams.get('brandId')
  const subscriptions = await prisma.brandSubscription.findMany({ where: {
    createdById: session.user.id, brandId, paymentProvider: 'STRIPE',
  }, select: { id: true } })
  const orders = await prisma.paymentOrder.findMany({ where: { ownerId: session.user.id, orderType: BRAND_ORDER,
    orderId: { in: subscriptions.map((sub: { id: string }) => sub.id) } }, include: {
    receipts: { where: { fulfilledAt: null }, orderBy: { createdAt: 'desc' } },
    _count: { select: { receipts: true } },
  }, orderBy: { createdAt: 'desc' } })
  const outstanding = []
  for (const order of orders) {
    if (!order._count.receipts) outstanding.push({ id: order.id, description: order.description, cents: order.firstCents, paid: false })
    for (const receipt of order.receipts) {
      outstanding.push({ id: order.id, receiptId: receipt.id, description: order.description, cents: receipt.expectedCents,
        paid: Boolean(receipt.paidAt) })
    }
  }
  return NextResponse.json({ outstanding })
}

export async function POST(request: Request) {
  const session = await getSession()
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { id, receiptId } = await request.json()
  const order = await prisma.paymentOrder.findFirst({ where: { id: String(id), ownerId: session.user.id, orderType: BRAND_ORDER } })
  if (!order) return NextResponse.json({ error: 'Unknown payment' }, { status: 404 })
  const receipt = await prisma.paymentReceipt.findFirst({ where: { orderId: order.id,
    ...(receiptId ? { id: String(receiptId) } : { periodKey: 'first' }) } })
  if (receiptId && !receipt) return NextResponse.json({ error: 'Unknown invoice' }, { status: 404 })
  if (receipt?.paidAt) return NextResponse.json({ error: 'Payment already received' }, { status: 409 })
  if (receipt?.actionUrl) return NextResponse.json({ checkoutUrl: receipt.actionUrl })
  if (!process.env.STRIPE_SECRET_KEY) return NextResponse.json({ error: 'Payment unavailable' }, { status: 503 })
  return NextResponse.json(await checkoutForPurchase(new Stripe(process.env.STRIPE_SECRET_KEY), order.orderId, new URL(request.url).origin))
}
