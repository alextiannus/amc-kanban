import {createHash,randomUUID} from 'node:crypto'
import {prisma} from '../prisma'
import {canUserAccessBrand} from '../user-management/brandAccess'
import {ensureMarketingLoopSchema} from './schema'
import {readBrandUnderstanding} from '../ai-native/brand-understanding-store'
import {planningQuestions,brandLocalMonth} from './policy'
const canonical=(v:any):any=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().filter(k=>v[k]!==undefined).map(k=>[k,canonical(v[k])])):v
export const loopId=(...v:unknown[])=>createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex')
export async function loopAccess(userId:string,brandId:string,db:any=prisma){
 const user=await db.user.findFirst({where:{id:userId,status:'ACTIVE',type:'HUMAN'},select:{id:true}})
 if(!user||!await canUserAccessBrand(brandId,userId,'WRITE',db))throw Object.assign(Error('marketing_loop_not_found'),{statusCode:404})
}
export async function activateMarketingChannel(userId:string,brandId:string,conversationId?:string,db:any=prisma){
 await loopAccess(userId,brandId,db);await ensureMarketingLoopSchema(db)
 if(conversationId&&!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(conversationId))throw Object.assign(Error('invalid_conversation_id'),{statusCode:422})
 if(conversationId)await db.$executeRawUnsafe(`INSERT INTO amc_marketing_channel(user_id,brand_id,conversation_id) VALUES($1,$2,$3::uuid) ON CONFLICT(user_id,brand_id) DO UPDATE SET conversation_id=EXCLUDED.conversation_id,updated_at=now()`,userId,brandId,conversationId)
 else {
  const existing=(await db.$queryRawUnsafe(`SELECT to_regclass('amc_iaic.amc_ai_requests')::text AS name`))[0]?.name
  const recent=existing?(await db.$queryRawUnsafe(`SELECT COALESCE(intent->>'conversationId',intent->>'contextSessionId') AS id FROM amc_iaic.amc_ai_requests WHERE subject_id=$1 AND intent->>'brandId'=$2 AND intent->>'kind'='conversation' AND COALESCE(intent->>'conversationId',intent->>'contextSessionId') ~ '^[a-f0-9-]{36}$' ORDER BY created_at DESC LIMIT 1`,userId,brandId))[0]?.id:null
  await db.$executeRawUnsafe(`INSERT INTO amc_marketing_channel(user_id,brand_id,conversation_id) VALUES($1,$2,$3::uuid) ON CONFLICT DO NOTHING`,userId,brandId,recent||randomUUID())
 }
 return (await db.$queryRawUnsafe(`SELECT * FROM amc_marketing_channel WHERE user_id=$1 AND brand_id=$2`,userId,brandId))[0]
}
export async function marketingMessages(userId:string,brandId:string,conversationId:string,db:any=prisma){
 await loopAccess(userId,brandId,db);await ensureMarketingLoopSchema(db)
 return db.$queryRawUnsafe(`SELECT id,text,created_at AS "createdAt" FROM (SELECT * FROM amc_marketing_message WHERE user_id=$1 AND brand_id=$2 AND conversation_id=$3::uuid ORDER BY created_at DESC,id DESC LIMIT 100) m ORDER BY created_at,id`,userId,brandId,conversationId)
}
export async function resolveMarketingChannel(userId:string,brandId:string,noticeId?:string,db:any=prisma){
 await loopAccess(userId,brandId,db);await ensureMarketingLoopSchema(db)
 if(noticeId){const notice=await db.notification.findFirst({where:{id:noticeId,userId,brandId,type:{in:['MARKETING_REMINDER','BACKGROUND_COMPLETED','BACKGROUND_FAILED','BACKGROUND_ATTENTION']}}});if(!notice||!notice.actionUrl?.includes('action=marketing_chat'))throw Object.assign(Error('marketing_loop_not_found'),{statusCode:404})}
 const channel=await activateMarketingChannel(userId,brandId,undefined,db)
 const current=await readBrandUnderstanding(brandId,db),brand=await db.brand.findUnique({where:{id:brandId},select:{timezone:true}})
 const needed=new Set(planningQuestions(current,brandLocalMonth(brand?.timezone||'Asia/Singapore')).map(q=>q.topic))
 const all:any[]=await db.$queryRawUnsafe(`SELECT id,topic,state,question,revision FROM amc_marketing_issue WHERE user_id=$1 AND brand_id=$2 AND state!='closed' ORDER BY updated_at DESC`,userId,brandId)
 const issues=all.filter(i=>!channel.closed_topics.includes(i.topic)&&(needed.has(i.topic)||i.topic.startsWith('result:')&&i.revision===current.revision))
 if(noticeId)await db.$transaction(async(tx:any)=>{await appendMarketingMessage(tx,{userId,brandId,conversationId:channel.conversation_id,key:'notice-open:'+noticeId+':'+channel.conversation_id,title:'继续当前策划',text:issues.length?'回到当前策划。需要继续的事项：\n'+issues.slice(0,3).map((i,n)=>`${n+1}. ${i.question}`).join('\n'):'此前提醒已按最新理解更新，无需重复回答旧问题。我们可以在这里继续当前策划。',notify:false})})
 const messages=await marketingMessages(userId,brandId,channel.conversation_id,db)
 const jobs=await db.$queryRawUnsafe(`SELECT id,status,month,revision,error,content_job_id AS "contentJobId",updated_at AS "updatedAt" FROM amc_marketing_job WHERE user_id=$1 AND brand_id=$2 ORDER BY created_at DESC LIMIT 10`,userId,brandId)
 const pref=(await db.$queryRawUnsafe('SELECT timezone FROM amc_push_preferences WHERE user_id=$1',userId))[0]
 const timeZone=pref?.timezone||brand?.timezone||'Asia/Singapore'
 const snoozeUntilLocal=channel.snooze_until?new Intl.DateTimeFormat('sv-SE',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(channel.snooze_until)):null
 return {briefRevision:current.revision,conversationId:channel.conversation_id,policy:{reminders:channel.reminders,continuousSearch:channel.continuous_search,month:channel.month,snoozeUntil:channel.snooze_until,snoozeUntilLocal,timeZone,deliveryNote:'Snooze is the earliest allowed reminder time, not a scheduled send. Respect quiet hours and unresolved topics; use snoozeUntilLocal exactly with timeZone, never relabel UTC as local.'},messages,issues,jobs}
}
/** Persist the assistant question and Inbox entry atomically; cards contain navigation only. */
export async function appendMarketingMessage(tx:any,input:{userId:string;brandId:string;conversationId:string;key:string;text:string;title:string;notify?:boolean}){
 const id='marketing-'+loopId(input.userId,input.brandId,input.key)
 await tx.$executeRawUnsafe(`INSERT INTO amc_marketing_message(id,user_id,brand_id,conversation_id,text) VALUES($1,$2,$3,$4::uuid,$5) ON CONFLICT DO NOTHING`,id,input.userId,input.brandId,input.conversationId,input.text)
 if(input.notify!==false)await tx.notification.upsert({where:{id},update:{},create:{id,userId:input.userId,brandId:input.brandId,type:'MARKETING_REMINDER',title:input.title,message:'有新的策划进展，回到最新对话继续。',actionUrl:`/dashboard?brandId=${encodeURIComponent(input.brandId)}&action=marketing_chat&noticeId=${id}`}})
 return id
}

/** Model-facing workflow state excludes the raw conversation transcript. */
export function marketingPolicyView(value:any){return {briefRevision:value.briefRevision,conversationId:value.conversationId,policy:value.policy,issues:value.issues,jobs:value.jobs.filter((job:any)=>job.revision===value.briefRevision)}}
