import Stripe from 'stripe'
import { canAccessBrand } from '@/lib/auth-v2'
import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth-v2'
import { canSessionAccessBrandProject } from '@/lib/brandAccess'
import { prisma } from '@/lib/prisma'

type Params = { params: Promise<{ id: string }> }

const clean = (value: unknown, max: number) => typeof value === 'string'
  ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max)
  : ''

export async function POST(request: Request, { params }: Params) {
  const principal = await authenticateRequest(request)
  if (!principal) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { id: brandId } = await params
  const role = principal.globalRoles.includes('ADMIN') ? 'ADMIN' : 'USER'
  if (!(await canSessionAccessBrandProject(brandId, principal.userId, 'HUMAN', role))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  const body = await request.json().catch(() => ({})) as Record<string, unknown>
  const action = clean(body.action, 40)
  const subscription = await prisma.brandSubscription.findFirst({
    where: { brandId, status: 'ACTIVE' },
    orderBy: { createdAt: 'desc' },
  })
  if (!subscription) return NextResponse.json({ error: 'No active subscription found.' }, { status: 404 })

  if (action === 'schedule_cancel' || action === 'resume') {
    if (!await canAccessBrand(principal, brandId, 'subscription.manage')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    const order = await prisma.paymentOrder.findUnique({ where: { orderType_orderId: { orderType: 'brand_subscription', orderId: subscription.id } } })
    if (order && order.mode !== 'once') {
      if (!order.stripeSubscriptionId || !process.env.STRIPE_SECRET_KEY) return NextResponse.json({ error: 'Subscription synchronization pending' }, { status: 409 })
      const stripe = new Stripe(process.env.STRIPE_SECRET_KEY)
      try {
        await stripe.subscriptions.update(order.stripeSubscriptionId, { cancel_at_period_end: action === 'schedule_cancel' })
      } catch {
        return NextResponse.json({ error: 'Stripe could not confirm the renewal change. Retry from subscription settings.' }, { status: 502 })
      }
    }
  }
  if (action === 'schedule_cancel') {
    if (!subscription.contractEndDate) {
      return NextResponse.json({ error: 'The subscription has no contract end date. Please contact support.' }, { status: 409 })
    }
    const updated = await prisma.brandSubscription.update({
      where: { id: subscription.id },
      data: { cancelAtPeriodEnd: true, cancellationRequestedAt: subscription.cancellationRequestedAt || new Date() },
    })
    return NextResponse.json({ ok: true, cancelAtPeriodEnd: true, contractEnd: updated.contractEndDate?.toISOString() })
  }

  if (action === 'resume') {
    await prisma.brandSubscription.update({
      where: { id: subscription.id },
      data: { cancelAtPeriodEnd: false, cancellationRequestedAt: null },
    })
    return NextResponse.json({ ok: true, cancelAtPeriodEnd: false })
  }

  if (action === 'request_invoice') {
    const companyName = clean(body.companyName, 200)
    const uen = clean(body.uen, 32).toUpperCase()
    if (!companyName || !uen) return NextResponse.json({ error: 'Company name and UEN are required.' }, { status: 400 })
    if (!/^[A-Z0-9][A-Z0-9 .()&'\/-]{3,31}$/.test(uen)) {
      return NextResponse.json({ error: 'Please enter a valid UEN.' }, { status: 400 })
    }
    const invoiceRequest = await prisma.subscriptionInvoiceRequest.create({
      data: { subscriptionId: subscription.id, brandId, requestedById: principal.userId, companyName, uen },
      select: { id: true, status: true, createdAt: true },
    })
    return NextResponse.json({ ok: true, invoiceRequest }, { status: 201 })
  }

  return NextResponse.json({ error: 'Invalid action.' }, { status: 400 })
}
