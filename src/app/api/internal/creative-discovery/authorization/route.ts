import {NextResponse} from 'next/server'
import {timingSafeEqual} from 'node:crypto'
import {prisma} from '@/lib/prisma'
import {loopAccess,loopId} from '@/lib/marketing-loop/channel'
import {readBrandUnderstanding} from '@/lib/ai-native/brand-understanding-store'
import {ensureMarketingLoopSchema} from '@/lib/marketing-loop/schema'
export async function POST(r:Request){
 const expected=process.env.CONTENT_SERVICE_INTERNAL_TOKEN||'',given=r.headers.get('x-content-service-token')||''
 if(!expected||Buffer.byteLength(given)!==Buffer.byteLength(expected)||!timingSafeEqual(Buffer.from(given),Buffer.from(expected)))return NextResponse.json({allowed:false},{status:401})
 try{const body=await r.json();await loopAccess(body.userId,body.brandId);await ensureMarketingLoopSchema()
 const jobs:any[]=await prisma.$queryRawUnsafe("SELECT j.*,c.continuous_search FROM amc_marketing_job j JOIN amc_marketing_channel c ON c.user_id=j.user_id AND c.brand_id=j.brand_id WHERE j.user_id=$1 AND j.brand_id=$2 AND j.revision=$3 AND j.status IN ('queued','matching','awaiting_review') ORDER BY j.created_at DESC LIMIT 20",body.userId,body.brandId,body.briefRevision)
 const job=jobs.find(j=>'loop-'+loopId(j.id)===body.requestKey)
 const current=await readBrandUnderstanding(body.brandId)
 return NextResponse.json({allowed:!!job&&(job.kind==='collect'||job.continuous_search)&&current.revision===body.briefRevision&&!current.unresolved.length&&current.plans.some(p=>p.month===job.month&&p.status==='decided')},{headers:{'Cache-Control':'no-store'}})
 }catch{return NextResponse.json({allowed:false},{status:403})}
}
