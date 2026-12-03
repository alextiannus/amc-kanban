import { NextRequest, NextResponse } from 'next/server'
import { getSession, extractApiKey, getAgentFromApiKey } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { isAmcOperator } from '@/lib/amcOperator'
import { sendEmail, interpolateTemplate, DEFAULT_TEMPLATES } from '@/lib/email'
import { createQuotationPreview } from '@/lib/subscription/quotationPreview'

type Params = { params: Promise<{ id: string }> }

async function verifyAdminAuth(req: NextRequest): Promise<boolean> {
  const session = await getSession()
  if (session?.user && (isAmcOperator(session.user) || session.user.role === 'ADMIN')) {
    return true
  }

  const apiKey = extractApiKey(req)
  if (apiKey) {
    const agent = await getAgentFromApiKey(apiKey)
    if (agent?.role === 'ADMIN') {
      return true
    }
  }

  return false
}

// POST /api/admin/message-templates/[id]/test - Send a test notification
export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params
  const isAuth = await verifyAdminAuth(req)
  if (!isAuth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const body = await req.json()
    const toEmail = typeof body.toEmail === 'string' ? body.toEmail.trim() : ''

    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(toEmail)) {
      return NextResponse.json({ error: 'Valid target email is required' }, { status: 400 })
    }

    // 1. Fetch template
    let template = await prisma.messageTemplate.findUnique({
      where: { id }
    })

    const fallback = DEFAULT_TEMPLATES[id as keyof typeof DEFAULT_TEMPLATES]
    if (!template && fallback) {
      template = {
        id,
        name: fallback.name,
        description: fallback.description,
        subject: fallback.subject,
        html: fallback.html,
        text: fallback.text,
        placeholders: fallback.placeholders,
        updatedAt: new Date(),
        updatedBy: 'Test Fallback'
      }
    }

    if (!template) {
      return NextResponse.json({ error: `Template ${id} not found` }, { status: 404 })
    }

    // 2. Populate mock variables
    const mockVars: Record<string, string> = {
      nickname: '甄子丹（商户主理人）',
      to: toEmail,
      temporaryPassword: 'TestTemporaryPassword123!',
      invitationLink: 'https://amc-mm.immedi.ai/invite/mock-token-abc',
      mmInviteLink: 'https://amc-mm.immedi.ai/invite/mock-token-abc',
      trialLink: 'https://amc-mm.immedi.ai',
      appUrl: 'https://amc-mm.immedi.ai',
      brandName: '锦江川菜馆（静安店）',
      planName: 'Booster · 增长战役版',
      adminEmail: 'support@amc.immedi.ai',
      senderName: 'AMC Team'
    }

    const preview = id === 'SUBSCRIPTION_SUCCESS' ? await createQuotationPreview(toEmail) : null
    if (preview) {
      mockVars.nickname = 'AMC 测试用户'
      mockVars.brandName = preview.quote.brandName
      mockVars.planName = preview.quote.planName
    }

    // Parse conditional planName blocks
    let finalHtml = template.html
    const planName = mockVars.planName
    if (planName) {
      finalHtml = finalHtml.replace(/\{\{#planName\}\}(.*?)\{\{\/planName\}\}/g, '$1')
    } else {
      finalHtml = finalHtml.replace(/\{\{#planName\}\}.*?\{\{\/planName\}\}/g, '')
    }

    let finalExtText = template.text || ''
    if (planName) {
      finalExtText = finalExtText.replace(/\{\{#planName\}\}(.*?)\{\{\/planName\}\}/g, '$1')
    } else {
      finalExtText = finalExtText.replace(/\{\{#planName\}\}.*?\{\{\/planName\}\}/g, '')
    }

    // Reuse the real quotation renderer instead of claiming a body-only test covers attachments.
    const testNotice = preview ? `仅测试：附件为当前套餐的样例报价 ${preview.quote.number}，不代表真实订阅、付款或激活。` : ''
    if (preview) {
      const banner = `<p style="padding:12px;background:#fff7ed;color:#9a3412">${testNotice}</p>`
      finalHtml = /<body\b[^>]*>/i.test(finalHtml)
        ? finalHtml.replace(/<body\b[^>]*>/i, (match: string) => `${match}${banner}`)
        : `${banner}${finalHtml}`
    }

    // 3. Send test email
    const result = await sendEmail({
      to: toEmail,
      subject: `【测试】${interpolateTemplate(template.subject, mockVars)}`,
      html: interpolateTemplate(finalHtml, mockVars),
      text: `${testNotice ? `${testNotice}\n\n` : ''}${interpolateTemplate(finalExtText, mockVars)}`,
      ...(preview ? { attachments: [preview.attachment] } : {}),
    })

    if (!result.success) {
      return NextResponse.json({ error: result.error || 'Failed to send email' }, { status: 500 })
    }

    return NextResponse.json({
      success: true, messageId: result.messageId,
      attachments: preview ? [{ filename: preview.attachment.filename, contentType: preview.attachment.contentType, bytes: preview.attachment.content.length }] : [],
    })
  } catch (err: any) {
    console.error(`[templates_api] POST test ${id} failed:`, err)
    return NextResponse.json({ error: 'Internal Server Error', details: String(err) }, { status: 500 })
  }
}
