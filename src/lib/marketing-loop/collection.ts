import {prisma} from '../prisma'
import {requireActor,brandContext} from '../ai-native/application'
import {actorFor} from '../ai-native/contract'
import {readBrandUnderstanding} from '../ai-native/brand-understanding-store'
import {matchBrandDirection} from '../ai-native/brand-direction-match'
import {loopId,loopAccess,appendMarketingMessage,activateMarketingChannel} from './channel'
import {ensureMarketingLoopSchema} from './schema'
import {discoveryCall} from './client'
async function authority(userId:string,brandId:string){await loopAccess(userId,brandId);await requireActor(actorFor(brandId,userId))}
export async function enqueueMarketingSearch(userId:string,brandId:string,month:string,requestKey:string,once=false){
 await authority(userId,brandId);await ensureMarketingLoopSchema();const current=await readBrandUnderstanding(brandId)
 if(current.unresolved.length||!current.current.length||!current.plans.some(p=>p.month===month&&p.status==='decided'))throw Object.assign(Error('confirmed_brand_direction_required'),{statusCode:409})
 const id='marketing-job-'+loopId(userId,brandId,month,current.revision,requestKey,once)
 return prisma.$transaction(async(tx:any)=>{
  await tx.$queryRawUnsafe('SELECT id FROM "Brand" WHERE id=$1 FOR UPDATE',brandId)
  await loopAccess(userId,brandId,tx)
  if((await readBrandUnderstanding(brandId,tx)).revision!==current.revision)throw Error('brand_understanding_changed_read_again')
  const existing=(await tx.$queryRawUnsafe("SELECT id,status FROM amc_marketing_job WHERE user_id=$1 AND brand_id=$2 AND month=$3 AND revision=$4 AND status IN ('queued','matching','awaiting_review','done') AND created_at>now()-interval '24 hours' ORDER BY created_at LIMIT 1",userId,brandId,month,current.revision))[0]
  if(existing)return {id:existing.id,state:existing.status,month,briefRevision:current.revision,reused:true}
  await tx.$executeRawUnsafe(`INSERT INTO amc_marketing_job(id,user_id,brand_id,month,revision,kind) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,id,userId,brandId,month,current.revision,once?'collect':'search')
  return {id,state:'queued',month,briefRevision:current.revision}
 })
}
function queryTerms(facts:any){
 const publicName=String(facts.name||'')
 if(/火锅|串串|hot.?pot/i.test(publicName))return ['hot pot','火锅','skewers']
 const industry=String(facts.industry||facts.category||'brand marketing').slice(0,80)
 return [industry]
}
function sourceSummary(result:any){
 const list=result.sources.map((s:any,i:number)=>`${i+1}. ${s.title||s.sourceVideo?.title||s.sourcePost?.title||'参考创意'}（${s.inspirationCreativeId}）${s.recommendationReason&&!/[{}\[\]]/.test(String(s.recommendationReason))?'：'+String(s.recommendationReason).slice(0,350):''}`).join('\n')
 return result.sources.length?`按已确认的${result.month}方向，已检索到${result.sources.length}个真实候选参考：\n${list}\n请在对话中继续核对结构与本月目标、拍摄条件的适配性，再按品牌素材改写；没有安排制作或发布。`:`已按${result.month}确认方向查询。${result.status==='source_evidence_unavailable'?'有来源证据超限，暂不能完整核验，不能据此说没有创意。':result.status==='sources_not_eligible'?'返回来源尚未达到准入要求。':'目前没有符合当前条件的可用来源。'}没有放宽品牌约束。`
}
export async function processMarketingJob(job:any){
 const userId=job.user_id,brandId=job.brand_id
 await authority(userId,brandId)
 const channel=await activateMarketingChannel(userId,brandId),current=await readBrandUnderstanding(brandId)
 if(current.revision!==job.revision||!current.plans.some(p=>p.month===job.month&&p.status==='decided')){
  await prisma.$executeRawUnsafe("UPDATE amc_marketing_job SET status='stale',error='brand_direction_changed',updated_at=now() WHERE id=$1",job.id);return
 }
 if(!channel.continuous_search&&job.kind!=='collect'&&!job.content_job_id){await prisma.$executeRawUnsafe("UPDATE amc_marketing_job SET status='cancelled',error='search_disabled' WHERE id=$1",job.id);return}
 if(job.content_job_id){
  if(!channel.continuous_search&&job.kind!=='collect'){await prisma.$executeRawUnsafe("UPDATE amc_marketing_job SET status='cancelled',lease_until=NULL WHERE id=$1",job.id);return}
  const result=await discoveryCall('status',{userId,brandId,id:job.content_job_id})
  if(result.status==='ready'&&(channel.continuous_search||job.kind==='collect')){
   const matched=await matchBrandDirection({brandId,userId,taskId:job.id,artifactPath:'work/marketing-loop.json',input:{month:job.month,expectedRevision:job.revision},facts:()=>brandContext(actorFor(brandId,userId)),authorize:()=>authority(userId,brandId)})
   await finishMarketingJob(job,matched,'入库来源已就绪，我已按当前确认方向重新匹配。\n'+sourceSummary(matched));return
  }
  const terminal=['blocked','unknown','failed'].includes(result.status)
  const text=terminal?`本次创意采集暂未完成（${result.error||result.status}）。这不等于没有合适创意；未知供应商结果不会自动重发收费请求。`:`已将${result.candidates.length}条公共来源收进AMC-Content候选区。当前为文字/链接研究参考，原视频或准入尚待核验；完成Content标准分析和准入后，我会按这版方向重新匹配，不把候选当作可用原片。`
  await publishJobMessage(job,terminal?'blocked':'awaiting-review',text)
  await prisma.$executeRawUnsafe(`UPDATE amc_marketing_job SET status=$2,result=$3::jsonb,next_at=now()+interval '15 minutes',lease_until=NULL,updated_at=now() WHERE id=$1 AND status='matching'`,job.id,terminal?'blocked':'awaiting_review',JSON.stringify(result));return
 }
 const result=await matchBrandDirection({brandId,userId,taskId:job.id,artifactPath:'work/marketing-loop.json',input:{month:job.month,expectedRevision:job.revision},facts:()=>brandContext(actorFor(brandId,userId)),authorize:()=>authority(userId,brandId)})
 await publishJobMessage(job,'matched',sourceSummary(result))
 if(!channel.continuous_search&&job.kind!=='collect'){await finishMarketingJob(job,result);return}
 const facts=await brandContext(actorFor(brandId,userId))
 // No private statement, attachment or strategy is sent as an external search query.
 const savedInput=job.result?.submission
 const submission=savedInput||{requestKey:'loop-'+loopId(job.id),userId,brandId,month:job.month,briefRevision:job.revision,queries:queryTerms(facts),platform:'tiktok',limit:20,external:true}
 if(!savedInput)await prisma.$executeRawUnsafe('UPDATE amc_marketing_job SET result=$2::jsonb WHERE id=$1',job.id,JSON.stringify({submission}))
 const collected=await discoveryCall('submit',submission)
 await prisma.$executeRawUnsafe("UPDATE amc_marketing_job SET status='awaiting_review',content_job_id=$2,result=$3::jsonb,lease_until=NULL,next_at=now()+interval '30 seconds',updated_at=now() WHERE id=$1 AND status='matching'",job.id,collected.id,JSON.stringify({match:result,discovery:collected}))
}
export async function publishJobMessage(job:any,event:string,text:string){
 await authority(job.user_id,job.brand_id)
 const current=await readBrandUnderstanding(job.brand_id);if(current.revision!==job.revision)throw Error('brand_understanding_changed_read_again')
 await prisma.$transaction(async(tx:any)=>{
 await tx.$queryRawUnsafe('SELECT id FROM "Brand" WHERE id=$1 FOR UPDATE',job.brand_id)
 await loopAccess(job.user_id,job.brand_id,tx)
 if((await readBrandUnderstanding(job.brand_id,tx)).revision!==job.revision)throw Error('brand_understanding_changed_read_again')
 const active=(await tx.$queryRawUnsafe('SELECT status FROM amc_marketing_job WHERE id=$1 FOR UPDATE',job.id))[0];if(active&&['cancelled','stale'].includes(active.status))return
 const channel=(await tx.$queryRawUnsafe('SELECT * FROM amc_marketing_channel WHERE user_id=$1 AND brand_id=$2 FOR UPDATE',job.user_id,job.brand_id))[0];if(!channel)return
 await appendMarketingMessage(tx,{userId:job.user_id,brandId:job.brand_id,conversationId:channel.conversation_id,key:job.id+':'+event,text,title:'策划创意有新进展',notify:false})
 if(['matched','ready'].includes(event))await tx.$executeRawUnsafe(`INSERT INTO amc_marketing_issue(id,user_id,brand_id,topic,revision,question) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,loopId(job.id,event),job.user_id,job.brand_id,'result:'+job.id+':'+event,job.revision,text.slice(0,6000))})
}
async function finishMarketingJob(job:any,result:any,text?:string){if(text)await publishJobMessage(job,'ready',text);await prisma.$executeRawUnsafe("UPDATE amc_marketing_job SET status='done',result=$2::jsonb,lease_until=NULL,updated_at=now() WHERE id=$1 AND status='matching'",job.id,JSON.stringify(result))}
