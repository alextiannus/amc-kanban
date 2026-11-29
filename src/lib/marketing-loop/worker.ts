import {prisma} from '../prisma'
import {readBrandUnderstanding} from '../ai-native/brand-understanding-store'
import {ensureMarketingLoopSchema} from './schema'
import {loopAccess,loopId,appendMarketingMessage} from './channel'
import {brandLocalMonth,planningQuestions,reminderDue,reminderWindow} from './policy'
import {enqueueMarketingSearch,processMarketingJob,publishJobMessage} from './collection'
export async function scanMarketingChannel(channel:any,now=new Date(),explicit=false){
 await loopAccess(channel.user_id,channel.brand_id)
 const brand=await prisma.brand.findUnique({where:{id:channel.brand_id},select:{timezone:true}});if(!brand)return
 const current=await readBrandUnderstanding(channel.brand_id),month=brandLocalMonth(brand.timezone||'Asia/Singapore',now)
 const questions=planningQuestions(current,month),topics=questions.map(q=>q.topic)
 const preference=(await prisma.$queryRawUnsafe('SELECT muted,timezone FROM amc_push_preferences WHERE user_id=$1',channel.user_id) as any[])[0]
 await prisma.$transaction(async(tx:any)=>{
 await tx.$queryRawUnsafe('SELECT id FROM "Brand" WHERE id=$1 FOR UPDATE',channel.brand_id)
 await loopAccess(channel.user_id,channel.brand_id,tx)
 if((await readBrandUnderstanding(channel.brand_id,tx)).revision!==current.revision)return
 await tx.$executeRawUnsafe("UPDATE amc_marketing_issue SET state='closed',updated_at=now() WHERE user_id=$1 AND brand_id=$2 AND topic NOT LIKE 'result:%' AND NOT(topic=ANY($3::text[])) AND state='open'",channel.user_id,channel.brand_id,topics)
 for(const q of questions)await tx.$executeRawUnsafe(`INSERT INTO amc_marketing_issue(id,user_id,brand_id,topic,revision,question) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(user_id,brand_id,topic) DO UPDATE SET question=EXCLUDED.question,revision=EXCLUDED.revision,state=CASE WHEN amc_marketing_issue.state='closed' AND amc_marketing_issue.revision<>EXCLUDED.revision THEN 'open' ELSE amc_marketing_issue.state END,attempts=CASE WHEN amc_marketing_issue.state='closed' AND amc_marketing_issue.revision<>EXCLUDED.revision THEN 0 ELSE amc_marketing_issue.attempts END,updated_at=now()`,loopId(channel.user_id,channel.brand_id,q.topic),channel.user_id,channel.brand_id,q.topic,current.revision,q.question)
 if(!explicit&&(preference?.muted||!reminderWindow(preference?.timezone||brand.timezone||'Asia/Singapore',now)))return
 const c=(await tx.$queryRawUnsafe('SELECT * FROM amc_marketing_channel WHERE user_id=$1 AND brand_id=$2 FOR UPDATE',channel.user_id,channel.brand_id))[0];if(!c)return
 const issues:any[]=await tx.$queryRawUnsafe("SELECT * FROM amc_marketing_issue WHERE user_id=$1 AND brand_id=$2 AND state='open' AND revision=$4 AND NOT(topic=ANY($3::text[])) ORDER BY CASE WHEN topic LIKE 'result:%' THEN 0 ELSE 1 END,updated_at LIMIT 20",c.user_id,c.brand_id,c.closed_topics,current.revision)
 const due=issues.filter(i=>explicit||reminderDue(c,i,now)).slice(0,3)
 if(!due.length||!explicit&&!reminderDue(c,due[0],now))return
 const key='reminder:'+loopId(due.map(i=>[i.id,i.attempts]))
 await appendMarketingMessage(tx,{userId:c.user_id,brandId:c.brand_id,conversationId:c.conversation_id,key,title:'继续品牌营销策划',text:due.map((i,n)=>`${n+1}. ${i.question}`).join('\n')+'\n直接在这里告诉我你的想法即可。可以让我先推荐，也可以说“明天再提醒”“关闭本主题提醒”或“关闭主动提醒”。'})
 for(const i of due)await tx.$executeRawUnsafe('UPDATE amc_marketing_issue SET attempts=attempts+1,notified_at=$2,updated_at=now() WHERE id=$1',i.id,now)
 await tx.$executeRawUnsafe('UPDATE amc_marketing_channel SET last_notice_at=$3 WHERE user_id=$1 AND brand_id=$2',c.user_id,c.brand_id,now)
 })
 if(channel.continuous_search&&channel.month&&current.plans.some(p=>p.month===channel.month&&p.status==='decided')&&!current.unresolved.length)await enqueueMarketingSearch(channel.user_id,channel.brand_id,channel.month,'watch-'+new Intl.DateTimeFormat('en-CA',{timeZone:brand.timezone||'Asia/Singapore',year:'numeric',month:'2-digit',day:'2-digit'}).format(now))
}
export async function processMarketingLoop(){
 await ensureMarketingLoopSchema()
 const channels:any[]=await prisma.$queryRawUnsafe(`UPDATE amc_marketing_channel SET next_check_at=now()+interval '5 minutes' WHERE (user_id,brand_id) IN (SELECT user_id,brand_id FROM amc_marketing_channel WHERE (reminders OR continuous_search) AND next_check_at<=now() ORDER BY next_check_at FOR UPDATE SKIP LOCKED LIMIT 30) RETURNING *`)
 for(const channel of channels)try{await scanMarketingChannel(channel)}catch{ /* Revocation/unavailable context is not an empty brand or a trigger to send. */ }
 await prisma.$executeRawUnsafe("UPDATE amc_marketing_job SET status='queued' WHERE status='matching' AND lease_until<now()")
 const jobs:any[]=await prisma.$queryRawUnsafe(`UPDATE amc_marketing_job SET status='matching',lease_until=now()+interval '3 minutes' WHERE id IN(SELECT id FROM amc_marketing_job WHERE status IN ('queued','awaiting_review') AND next_at<=now() ORDER BY next_at FOR UPDATE SKIP LOCKED LIMIT 2) RETURNING *`)
 for(const job of jobs)try{await processMarketingJob(job)}catch(e:any){await prisma.$executeRawUnsafe("UPDATE amc_marketing_job SET status='blocked',error=$2,lease_until=NULL,updated_at=now() WHERE id=$1",job.id,/^[a-z_]+$/.test(e.message||'')?e.message:'marketing_search_unavailable');try{await publishJobMessage(job,'blocked','本次寻找创意暂未完成，任务已暂停。可以在这里检查品牌方向或稍后重试；没有据此推断创意库为空。')}catch{}}
 return {channels:channels.length,jobs:jobs.length}
}
let started=false
export async function startMarketingLoopWorker(){if(started)return;await ensureMarketingLoopSchema();started=true;let busy=false;const tick=async()=>{if(busy)return;busy=true;try{await processMarketingLoop()}catch{console.warn('[marketing-loop] deferred')}finally{busy=false}};const timer=setInterval(()=>void tick(),60000);timer.unref();void tick()}
