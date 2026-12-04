import { settleSession, settleInvoice } from '@/lib/payments/settlement'
import { paymentHandlers, renewalHandlers } from '@/lib/payments/handlers'
import { NextResponse } from 'next/server'
import Stripe from 'stripe'
import { activateSubscriptionByPaymentSession } from '@/lib/subscription/service'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

const stripeKey = process.env.STRIPE_SECRET_KEY
const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET
const stripe = stripeKey ? new Stripe(stripeKey) : null

function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  if (typeof error === 'string' && error) return error
  return 'Unknown error'
}

export async function POST(request: Request) {
  if (!stripe || !webhookSecret) {
    return NextResponse.json({ error: 'Stripe webhook is not configured' }, { status: 503 })
  }

  const signature = request.headers.get('stripe-signature')
  if (!signature) return NextResponse.json({ error: 'Missing stripe-signature' }, { status: 400 })

  const payload = await request.text()
  let event: Stripe.Event

  try {
    event = stripe.webhooks.constructEvent(payload, signature, webhookSecret)
  } catch (e: unknown) {
    return NextResponse.json({ error: `Invalid signature: ${getErrorMessage(e)}` }, { status: 400 })
  }

  try {
    if (event.type.startsWith('checkout.session.')) {
      const checkout = event.data.object as Stripe.Checkout.Session
      if (checkout.metadata?.amc_payment) {
        await settleSession(stripe, checkout, paymentHandlers)
        return NextResponse.json({ received: true })
      }
    }
    if (['invoice.paid', 'invoice.finalized', 'invoice.payment_failed', 'invoice.payment_action_required'].includes(event.type)) {
      // Pre-Basil snapshot endpoints placed subscription_details on the invoice itself.
      const invoice = event.data.object as Stripe.Invoice & {
        subscription_details?: { metadata?: Stripe.Metadata | null } | null
      }
      const details = invoice.parent?.subscription_details ?? invoice.subscription_details
      if (details?.metadata?.amc_payment) {
        await settleInvoice(stripe, await stripe.invoices.retrieve(invoice.id), paymentHandlers)
      }
    }
    if (event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.deleted') {
      const sub = event.data.object as Stripe.Subscription
      const order = await prisma.paymentOrder.findUnique({ where: { stripeSubscriptionId: sub.id } })
      const sync = order && renewalHandlers[order.orderType]
      if (sync) await sync(order, await stripe.subscriptions.retrieve(sub.id))
    }
    if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
      const session = event.data.object as Stripe.Checkout.Session
      if (session.id && session.payment_status === 'paid') {
        await activateSubscriptionByPaymentSession(session.id)
      }
    }

    if (event.type === 'checkout.session.expired') {
      const session = event.data.object as Stripe.Checkout.Session
      if (session.id) {
        await prisma.brandSubscription.updateMany({
          where: { paymentSessionId: session.id, status: 'PENDING' },
          data: { status: 'FAILED' },
        })
      }
    }
  } catch (e: unknown) {
    return NextResponse.json({ error: `Webhook handler error: ${getErrorMessage(e)}` }, { status: 500 })
  }

  return NextResponse.json({ received: true })
}
