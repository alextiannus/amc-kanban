export function sgdQuote(subtotal: number) {
  const netCents = Math.round(subtotal * 100)
  if (!Number.isSafeInteger(netCents) || netCents < 0) throw new Error('Invalid SGD subtotal')
  const gstCents = Math.round(netCents * 9 / 100)
  return { netCents, gstCents, totalCents: netCents + gstCents }
}

export function subscriptionQuote(planId: string, net: number, recurring: number, email: string, original = net, addons = 0) {
  const breakdown = { planCents: Math.round((original - addons) * 100), addonCents: Math.round(addons * 100),
    discountCents: Math.round((original - net) * 100) }
  return { currency: 'SGD', breakdown, first: sgdQuote(net), renewal: planId === 'starter' ? null : sgdQuote(recurring), email }
}

export function paymentChoice(body: Record<string, unknown>, quote: ReturnType<typeof subscriptionQuote>): 'once' | 'annual_card' | 'annual_paynow' {
  const mode = body.collection ?? 'once'
  if (mode !== 'once' && mode !== 'annual_card' && mode !== 'annual_paynow') throw new Error('Invalid payment option')
  if (mode !== 'once' && (typeof body.requestKey !== 'string' || !body.requestKey.trim())) throw new Error('Annual renewal requires a purchase identifier')
  if (mode !== 'once' && (!quote.renewal || body.agreedToTerms !== true || !body.acceptedQuote)) throw new Error('Annual renewal requires a confirmed renewal quote')
  if (body.acceptedQuote) {
    const agreement = body.acceptedQuote as Record<string, unknown>
    if (agreement.firstCents !== quote.first.totalCents || agreement.email !== quote.email ||
        (mode !== 'once' && agreement.renewalCents !== quote.renewal?.totalCents)) throw new Error('Payment quote changed. Review the new quote before paying.')
  }
  return mode
}
