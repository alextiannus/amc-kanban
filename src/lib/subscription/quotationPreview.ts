import { randomUUID } from 'node:crypto'
import { SUBSCRIPTION_PLANS, calculatePricing } from './catalog'
import { buildQuotation } from './quotation'
import { renderQuotationPdf } from './quotationPdf'

/** Database-free fixture for the administrator's subscription mail test. */
export async function createQuotationPreview(recipient: string, issuedAt = new Date()) {
  const plan = SUBSCRIPTION_PLANS.find(item => item.id === 'essential')!
  const price = calculatePricing(plan.id, 12, [])
  const quote = buildQuotation({
    subscription: {
      id: `template-test-${randomUUID()}`, createdAt: issuedAt,
      planName: plan.name, durationMonths: 12, currency: 'SGD',
      totalDueUsd: price.totalDueUsd, recurringAddonsUsd: 0, oneTimeAddonsUsd: 0,
      selectedAddons: [],
    },
    recipient, customer: 'TEST SAMPLE - NOT A REAL ORDER',
    brandName: 'AMC 测试品牌（仅测试）',
    services: ['TEST SAMPLE ONLY. No subscription, payment or activation is created.', ...plan.includes],
  })
  quote.number = `TEST-${quote.number}`
  const pdf = await renderQuotationPdf(quote)
  return {
    quote,
    attachment: { filename: `${quote.number}.pdf`, content: pdf, contentType: 'application/pdf' },
  }
}
