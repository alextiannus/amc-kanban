import { createHmac, timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getSmtpConfig, sendEmail } from '@/lib/email'

export const runtime = 'nodejs'
export const maxDuration = 110
const scope = 'growth-website-insight-mail-v1'
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const respond = (state: string, status = 200) => NextResponse.json({ state }, { status, headers: { 'Cache-Control': 'no-store' } })

function signed(req: Request, body: string) {
  const token = process.env.AMC_INSIGHT_MAIL_TOKEN
  const time = req.headers.get('x-amc-insight-time') || ''
  const signature = req.headers.get('x-amc-insight-signature') || ''
  if (!token || token.length < 32 || !/^\d{10}$/.test(time) || Math.abs(Date.now()/1000 - Number(time)) > 90 || !/^[a-f0-9]{64}$/.test(signature)) return false
  const mac = createHmac('sha256', token).update(req.method+'\n'+time+'\n'+body).digest()
  return timingSafeEqual(mac, Buffer.from(signature, 'hex'))
}

export async function GET(req: Request) {
  if (!signed(req, '')) return respond('unauthorized', 401)
  return respond((await getSmtpConfig()) ? 'ready' : 'not_ready')
}

export async function POST(req: Request) {
  const contentLength = Number(req.headers.get('content-length') || 0)
  if (!contentLength || contentLength>4096) return respond('not_sent', 400)
  const raw=await req.text()
  if (Buffer.byteLength(raw)>4096 || !signed(req,raw)) return respond('unauthorized',401)
  let b
  try { b=JSON.parse(raw) } catch {return respond('not_sent',400)}
  if (!uuid.test(b?.job || '') || !uuid.test(b?.deliveryKey || '') || !['report','unavailable'].includes(b?.kind)
    || !['zh','en'].includes(b?.lang) || typeof b?.email!=='string' || b.email.length>254
    || !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,63}$/.test(b.email)
    || (b.kind === 'report' ? !/^[A-Za-z0-9_-]{43}$/.test(b.access || '') : b.access !== '')) return respond('not_sent',400)
  const where={scope_key:{scope,key:b.deliveryKey}}
  const hash=createHmac('sha256',process.env.AMC_INSIGHT_MAIL_TOKEN!).update(JSON.stringify([b.job,b.email,b.lang,b.kind])).digest('hex')
  // Own keys are generated at intake by Growth, not accepted from the browser.
  // Do not re-send after an uncertain handoff, even if a request is replayed.
  try {
    await prisma.idempotencyRecord.create({ data:{scope,key:b.deliveryKey,requestHash:hash,expiresAt:new Date(Date.now()+30*86400000)} })
  } catch (e) {
    if ((e as {code?:string})?.code!=='P2002') return respond('unknown',503)
    const prior=await prisma.idempotencyRecord.findUnique({where})
    if (!prior || prior.requestHash!==hash) return respond('unknown',409)
    if (prior.statusCode===200) return respond('sent')
    if (prior.statusCode!==503) return respond('unknown')
    const claimed=await prisma.idempotencyRecord.updateMany({
      where:{scope,key:b.deliveryKey,statusCode:503},
      data:{statusCode:null},
    })
    if (claimed.count!==1) return respond('unknown')
  }

  const link='https://amc.immedi.ai/services/ai-insight-download.html#'+new URLSearchParams({job:b.job,access:b.access,lang:b.lang})
  const en=b.lang==='en'
  const subject=b.kind==='report' ? (en?'Your AMC AI Insight Report is ready':'你的 AMC AI Insight Report 已完成')
    : (en?'Update on your AMC AI Insight Report request':'你的 AMC AI Insight Report 申请进度')
  const message=b.kind==='report'
    ? (en?'Download your outlet report here. The private link expires in seven days.':'请通过以下专属链接下载门店报告。链接七天内有效。')+'\n\n'+link
    : en?'We could not verify the specific outlet or gather enough evidence for a reliable report. No report was generated. Please revisit the AMC website and check the outlet name, unit number and full address.'
      :'我们没能确认具体门店，或没有足够资料生成可靠报告。本次未发出报告，请到 AMC 官网核对店名、单元号和完整地址后再试。'
  try {
    const escape = (v:string) => v.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
    const html=b.kind==='report'
      ? '<p>'+escape(message.split('\n\n')[0])+'</p><p><a href="'+escape(link)+'">'+(en?'Download report':'下载报告')+'</a></p>'
      : '<p>'+escape(message)+'</p>'
    const result=await sendEmail({to:b.email,subject,html,text:message,replyTo:'contact@immedi.ai',messageId:'<website-insight-'+b.deliveryKey+'@immedi.ai>'})
    const state=result.success?'sent':result.deliveryState==='NOT_SENT'?'not_sent':'unknown'
    await prisma.idempotencyRecord.update({where,data:{statusCode:state==='sent'?200:state==='not_sent'?503:504}})
    return respond(state)
  } catch { return respond('unknown',503) }
}
