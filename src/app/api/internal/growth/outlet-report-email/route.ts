import { createHmac, timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { getSmtpConfig, sendEmail } from '@/lib/email'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const mailbox = 'contact@immedi.ai'
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const TOKEN = /^[A-Za-z0-9_-]{40,64}$/
const SINGLE_LINE = /^[^\u0000-\u001f\u007f<>]{1,120}$/
const DOMAIN = 'AMC:Growth:outlet-report-mail:v1\n'
const response = (status: number, value: Record<string, unknown>) =>
  NextResponse.json(value, { status, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } })

async function boundedBody(request: Request): Promise<string> {
  const reader = request.body?.getReader()
  if (!reader) return ''
  const pieces: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      total += chunk.value.length
      if (total > 4096) {
        await reader.cancel()
        throw new Error('too_large')
      }
      pieces.push(chunk.value)
    }
  } finally { reader.releaseLock() }
  return Buffer.concat(pieces).toString('utf8')
}

export async function POST(request: Request) {
  const key = process.env.CONTENT_SERVICE_INTERNAL_TOKEN
  const ts = request.headers.get('x-amc-mail-timestamp') || ''
  const sign = request.headers.get('x-amc-mail-signature') || ''
  if (!key || !/^\d{10}$/.test(ts) || Math.abs(Date.now()/1000-Number(ts))>120 || !/^[a-f0-9]{64}$/.test(sign)) {
    return response(401,{error:'report_mail_unauthorised'})
  }
  let raw: string
  try { raw = await boundedBody(request) } catch { return response(400,{error:'report_mail_invalid_payload'}) }
  const expected = createHmac('sha256',key).update(DOMAIN+ts+'\n'+raw).digest('hex')
  if (!timingSafeEqual(Buffer.from(expected),Buffer.from(sign))) return response(401,{error:'report_mail_unauthorised'})

  let data: Record<string, unknown>
  try { data=JSON.parse(raw) } catch { return response(400,{error:'report_mail_invalid_payload'}) }
  if (!data || data.to!==mailbox || data.language!=='zh' ||
      typeof data.jobId!=='string' || !UUID.test(data.jobId) ||
      typeof data.access!=='string' || !TOKEN.test(data.access) ||
      typeof data.outlet!=='string' || !SINGLE_LINE.test(data.outlet) ||
      typeof data.brand!=='string' || !SINGLE_LINE.test(data.brand)) {
    return response(400,{error:'report_mail_invalid_payload'})
  }
  // This endpoint is restricted to the existing company acceptance mailbox.
  // SMTP may not silently switch to a different identity than the reviewed draft.
  const config=await getSmtpConfig()
  if (config?.from?.trim().toLowerCase()!==mailbox || config.fromName!=='AMC Team') {
    return response(503,{error:'report_mail_sender_mismatch',delivery:'NOT_SENT'})
  }
  const reportUrl='https://amc.immedi.ai/assessment/'+encodeURIComponent(data.jobId)+'?view=report#access='+encodeURIComponent(data.access)
  const subject='【AMC】'+data.brand+' 门店调研报告'
  const text=data.outlet+' 门店的调研报告已完成。请打开报告查看门店现状和这周可以先做的事。'
  const safe = (v: string) => v.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
  const sent=await sendEmail({
    to:mailbox,subject,text:text+'\n\n查看门店报告：'+reportUrl,
    html:'<p>'+safe(text)+'</p><p><a href="'+safe(reportUrl)+'">查看门店报告</a></p>',
    messageId:'<amc-outlet-test-'+data.jobId+'@immedi.ai>',
  })
  if (!sent.success) return response(502,{error:'report_mail_not_confirmed',delivery:sent.deliveryState || 'UNKNOWN'})
  return response(202,{ok:true,delivery:'SMTP_ACCEPTED'})
}

