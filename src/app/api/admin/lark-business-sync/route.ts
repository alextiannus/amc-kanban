import {authenticateRequest} from '@/lib/auth-v2'
import {syncStatus,connectSync,pollSyncAuthorization,runBusinessSync,setSyncEnabled} from '@/lib/lark-business-sync/service'
export const runtime='nodejs'
export const dynamic='force-dynamic'
export const maxDuration=300
const json=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}})
export async function GET(request:Request){
  const actor=await authenticateRequest(request)
  if(!actor)return json({error:'AUTH_REQUIRED'},401)
  if(!actor.globalRoles.includes('ADMIN'))return json({error:'ADMIN_REQUIRED'},403)
  try{return json(await syncStatus())}catch{return json({error:'BUSINESS_SYNC_UNAVAILABLE'},503)}
}
export async function POST(request:Request){
  const actor=await authenticateRequest(request)
  if(!actor)return json({error:'AUTH_REQUIRED'},401)
  if(!actor.globalRoles.includes('ADMIN')||actor.actorType!=='HUMAN')return json({error:'ADMIN_REQUIRED'},403)
  if(actor.source==='session'){
    const origin=request.headers.get('origin')
    if(!origin||origin!==new URL(request.url).origin||request.headers.get('sec-fetch-site')==='cross-site')return json({error:'FORBIDDEN_ORIGIN'},403)
  }
  try{
    if(!request.headers.get('content-type')?.startsWith('application/json'))return json({error:'JSON_REQUIRED'},415)
    const raw=await request.text();if(raw.length>2048)return json({error:'REQUEST_TOO_LARGE'},413)
    const body=JSON.parse(raw)
    if(body.action==='connect'){
      if(actor.source!=='session')return json({error:'SIGN_IN_TO_CONNECT_LARK'},403)
      if(typeof body.brandId!=='string'||!/^[-a-zA-Z0-9_]{1,128}$/.test(body.brandId))return json({error:'BRAND_REQUIRED'},422)
      const result=await connectSync({userId:actor.userId,authVersion:actor.authVersion},body.brandId)
      return result?json(result):json({error:'BUSINESS_SYNC_BUSY'},409)
    }
    if(body.action==='poll'){const r=await pollSyncAuthorization();return r?json(r):json({error:'BUSINESS_SYNC_BUSY'},409)}
    if(body.action==='run'){const r=await runBusinessSync('manual');return r?json(r,r.state==='FAILED'||r.state==='UNKNOWN'?502:200):json({error:'BUSINESS_SYNC_BUSY'},409)}
    if(body.action==='pause')return json(await setSyncEnabled(false))
    return json({error:'INVALID_ACTION'},422)
  }catch(e){return json({error:e instanceof Error&&/^[A-Z0-9_]+$/.test(e.message)?e.message:'BUSINESS_SYNC_UNAVAILABLE'},503)}
}
