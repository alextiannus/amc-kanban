import type { PaymentOrder } from '@prisma/client'
import type Stripe from 'stripe'
import { BRAND_ORDER, fulfillBrandPayment, syncBrandRenewal } from '@/lib/subscription/onlinePayment'
import type { PaymentHandlers } from './settlement'

// Business integrations are registered here. Stripe routes only deal with provider objects.
export const paymentHandlers: PaymentHandlers = { [BRAND_ORDER]: fulfillBrandPayment }
export const renewalHandlers: Readonly<Record<string, (order: PaymentOrder, subscription: Stripe.Subscription) => Promise<void>>> = {
  [BRAND_ORDER]: syncBrandRenewal,
}
