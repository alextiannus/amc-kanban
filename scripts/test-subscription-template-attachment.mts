import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import ts from 'typescript'
import { PDFDocument } from 'pdf-lib'
import { createQuotationPreview } from '../src/lib/subscription/quotationPreview.ts'
import { SUBSCRIPTION_PLANS, calculatePricing } from '../src/lib/subscription/catalog.ts'

const code = ts.transpileModule(readFileSync('src/app/api/admin/message-templates/[id]/test/route.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText

async function route(id: string, { authorized = true, recipient = 'recipient@example.com' } = {}) {
  const pdf = Buffer.from('%PDF-test-attachment')
  let message: any, previews = 0
  const modules: any = {
    'next/server': { NextResponse: { json: (data: any, init?: any) => ({ data, status: init?.status ?? 200 }) } },
    '@/lib/auth': { getSession: async () => authorized ? { user: { role: 'ADMIN' } } : null, extractApiKey: () => null },
    '@/lib/prisma': { prisma: { messageTemplate: { findUnique: async () => ({ subject: '{{brandName}} Subscription', html: '<html><body>{{brandName}} {{planName}}</body></html>', text: '{{brandName}} {{planName}}' }) } } },
    '@/lib/amcOperator': { isAmcOperator: () => authorized },
    '@/lib/email': {
      DEFAULT_TEMPLATES: {},
      interpolateTemplate: (value: string, vars: any) => value.replace(/\{\{(\w+)\}\}/g, (_, key) => vars[key] ?? ''),
      sendEmail: async (input: any) => { message = input; return { success: true, messageId: 'test-message-id' } },
    },
    '@/lib/subscription/quotationPreview': { createQuotationPreview: async (to: string) => {
      previews++; assert.equal(to, recipient)
      return { quote: { number: 'TEST-QT-sample', planName: 'Test Plan', brandName: 'TEST Brand' }, attachment: { filename: 'TEST-QT-sample.pdf', content: pdf, contentType: 'application/pdf' } }
    } },
  }
  const exports: any = {}
  vm.runInNewContext(code, { exports, require: (name: string) => { assert.ok(name in modules, name); return modules[name] }, console })
  const result = await exports.POST({ json: async () => ({ toEmail: recipient }) }, { params: Promise.resolve({ id }) })
  return { result, message, previews, pdf }
}

test('subscription template test forwards real PDF bytes and exposes only attachment receipt metadata', async () => {
  const f = await route('SUBSCRIPTION_SUCCESS')
  assert.equal(f.result.status, 200)
  assert.equal(f.message.attachments.length, 1)
  assert.equal(f.message.attachments[0].content, f.pdf)
  assert.equal(f.result.data.attachments[0].filename, 'TEST-QT-sample.pdf')
  assert.equal(f.result.data.attachments[0].bytes, f.pdf.length)
  assert.equal(f.result.data.attachments[0].contentType, 'application/pdf')
  assert.match(f.message.html, /不代表真实订阅/)
  assert.match(f.message.html, /TEST Brand Test Plan/)
  assert.ok(!JSON.stringify(f.result.data).includes('%PDF'))
})

test('welcome tests remain unchanged; unauthorized and malformed requests cannot generate or send PDFs', async () => {
  const welcome = await route('WELCOME_EMAIL')
  assert.equal(welcome.previews, 0)
  assert.equal(welcome.message.attachments, undefined)
  assert.equal(welcome.result.data.attachments.length, 0)
  const denied = await route('SUBSCRIPTION_SUCCESS', { authorized: false })
  assert.equal(denied.result.status, 401); assert.equal(denied.previews, 0); assert.equal(denied.message, undefined)
  const invalid = await route('SUBSCRIPTION_SUCCESS', { recipient: 'not-an-email' })
  assert.equal(invalid.result.status, 400); assert.equal(invalid.previews, 0); assert.equal(invalid.message, undefined)
})

test('preview uses the production quotation generator and catalog, with visible TEST identity and a valid PDF', async () => {
  const { quote, attachment } = await createQuotationPreview('recipient@example.com', new Date('2026-12-03T17:00:00Z'))
  assert.match(quote.number, /^TEST-QT/)
  assert.match(quote.customer, /NOT A REAL ORDER/)
  const price = calculatePricing('essential', 12, [])
  assert.equal(quote.subtotalCents, Math.round(price.totalDueUsd * 100))
  assert.equal(quote.gstCents, Math.round(quote.subtotalCents * 9 / 100))
  assert.equal(quote.planName, SUBSCRIPTION_PLANS.find(plan => plan.id === 'essential')!.name)
  assert.equal(attachment.filename, `${quote.number}.pdf`)
  assert.equal(attachment.content.subarray(0, 4).toString(), '%PDF')
  assert.ok((await PDFDocument.load(attachment.content)).getPageCount() > 0)
  if (process.env.QUOTATION_PREVIEW_FILE) {
    mkdirSync(process.env.QUOTATION_PREVIEW_FILE.slice(0, process.env.QUOTATION_PREVIEW_FILE.lastIndexOf('/')), { recursive: true })
    writeFileSync(process.env.QUOTATION_PREVIEW_FILE, attachment.content)
  }
})
