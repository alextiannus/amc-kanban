import {prisma} from '../prisma'
import {scanMarketingChannel} from './worker'
import {discoveryCall} from './client'
import {readBrandUnderstanding} from '../ai-native/brand-understanding-store'
import {activateMarketingChannel,loopAccess,resolveMarketingChannel,loopId,marketingPolicyView} from './channel'
import {enqueueMarketingSearch} from './collection'
export const loopActions=['enable_reminders','disable_reminders','snooze','resume','enable_search','disable_search','close_topic','collect','remind_now'] as const
export function validateLoopIntent(goal:string,input:any){
 const patterns:Record<string,RegExp>={enable_reminders:/开启.{0,8}提醒|启用.{0,8}提醒|enable reminders/i,disable_reminders:/关闭.{0,8}提醒|不要再提醒|disable reminders/i,snooze:/稍后|明天|延后|snooze|remind.*later/i,resume:/恢复.{0,8}提醒|继续提醒|resume reminders/i,enable_search:/开启.{0,12}(持续|自动).{0,8}(寻找|采集|收集)|enable.*continuous/i,disable_search:/关闭.{0,12}(持续|自动).{0,8}(寻找|采集|收集)|停止.{0,8}(寻找|采集)|stop.*collection/i,close_topic:/关闭.{0,10}(主题|话题).{0,6}提醒|close.*topic/i,collect:/采集|收集|搜集|collect|discover/i,remind_now:/现在.{0,8}提醒|立即.{0,8}提醒|remind.*now/i}
 if(!loopActions.includes(input?.action)||/[?？]|是否|能否|要不要|should we/i.test(goal)||!patterns[input.action].test(goal))throw Object.assign(Error('explicit_marketing_loop_instruction_required'),{statusCode:422})
 if(['enable_search','collect'].includes(input.action)&&/不要.{0,8}(采集|收集|寻找)|不采集|do not collect/i.test(goal))throw Object.assign(Error('collection_declined'),{statusCode:422})
 if(input.month!==undefined&&!/^20\d{2}-(0[1-9]|1[0-2])$/.test(input.month))throw Error('invalid_planning_month')
 if(input.hours!==undefined&&(!Number.isInteger(input.hours)||input.hours<1||input.hours>720))throw Error('invalid_snooze_duration')
}
async function applyMarketingLoop(userId:string,brandId:string,input:any,goal:string,requestKey:string){
 validateLoopIntent(goal,input);await loopAccess(userId,brandId)
 const channel=await activateMarketingChannel(userId,brandId),action=input.action
 if(['collect','enable_search'].includes(action)){
  const current=await readBrandUnderstanding(brandId),month=input.month||channel.month||current.plans.find(p=>p.status==='decided')?.month
  if(!month||current.unresolved.length||!current.current.length||!current.plans.some(p=>p.month===month&&p.status==='decided'))throw Object.assign(Error('confirmed_brand_direction_required'),{statusCode:409})
  if(action==='enable_search')await prisma.$executeRawUnsafe('UPDATE amc_marketing_channel SET continuous_search=true,month=$3,updated_at=now() WHERE user_id=$1 AND brand_id=$2',userId,brandId,month)
  const job=await enqueueMarketingSearch(userId,brandId,month,requestKey,action==='collect');return {...job,continuousSearch:action==='enable_search',collectionBudget:'Subject to Content operator policy and daily hard limits. No generation/publication permission.'}
 }
 if(action==='remind_now'){await scanMarketingChannel(channel,new Date(),true)}
 else if(action==='close_topic'){
  if(typeof input.topic!=='string'||!(await prisma.$queryRawUnsafe("SELECT id FROM amc_marketing_issue WHERE user_id=$1 AND brand_id=$2 AND topic=$3 AND state='open'",userId,brandId,input.topic) as any[]).length)throw Error('open_marketing_topic_required')
  await prisma.$executeRawUnsafe("UPDATE amc_marketing_channel SET closed_topics=array_append(closed_topics,$3) WHERE user_id=$1 AND brand_id=$2 AND NOT($3=ANY(closed_topics))",userId,brandId,input.topic)
  await prisma.$executeRawUnsafe("UPDATE amc_marketing_issue SET state='closed' WHERE user_id=$1 AND brand_id=$2 AND topic=$3",userId,brandId,input.topic)
 }else if(action==='snooze')await prisma.$transaction(async(tx:any)=>{
  await tx.$executeRawUnsafe('UPDATE amc_marketing_channel SET snooze_until=$3,updated_at=now() WHERE user_id=$1 AND brand_id=$2',userId,brandId,new Date(Date.now()+(input.hours||24)*3600000))
  // The user's explicit re-engagement rearms unresolved topics; automatic retries remain bounded.
  await tx.$executeRawUnsafe("UPDATE amc_marketing_issue SET attempts=0,notified_at=NULL WHERE user_id=$1 AND brand_id=$2 AND state='open'",userId,brandId)
 })
 else if(action==='disable_search'){
  await prisma.$executeRawUnsafe('UPDATE amc_marketing_channel SET continuous_search=false,updated_at=now() WHERE user_id=$1 AND brand_id=$2',userId,brandId)
  const pending:any[]=await prisma.$queryRawUnsafe("UPDATE amc_marketing_job SET status='cancelled',error='search_disabled' WHERE user_id=$1 AND brand_id=$2 AND status IN ('queued','matching','awaiting_review') RETURNING content_job_id",userId,brandId)
  for(const j of pending)if(j.content_job_id)try{await discoveryCall('cancel',{userId,brandId,id:j.content_job_id})}catch{ /* Persisted backend authorization also fences new external calls. */ }
 }
 else await prisma.$executeRawUnsafe('UPDATE amc_marketing_channel SET reminders=$3,snooze_until=NULL,updated_at=now() WHERE user_id=$1 AND brand_id=$2',userId,brandId,action!=='disable_reminders')
 return {verified:true,...marketingPolicyView(await resolveMarketingChannel(userId,brandId))}
}

export async function configureMarketingLoop(userId:string,brandId:string,input:any,goal:string,requestKey:string){
 await preflightMarketingLoop(userId,brandId,input,goal);await activateMarketingChannel(userId,brandId)
 const id=loopId(userId,brandId,requestKey,input),hash=loopId(input)
 const created=await prisma.$executeRawUnsafe("INSERT INTO amc_marketing_operation(id,user_id,brand_id,input_hash,state) VALUES($1,$2,$3,$4,'running') ON CONFLICT DO NOTHING",id,userId,brandId,hash)
 if(!created){const old=(await prisma.$queryRawUnsafe('SELECT * FROM amc_marketing_operation WHERE id=$1 AND user_id=$2 AND brand_id=$3',id,userId,brandId) as any[])[0];if(old?.state==='done')return old.result;throw Object.assign(Error('marketing_operation_requires_reconciliation'),{statusCode:409})}
 try{const result=await applyMarketingLoop(userId,brandId,input,goal,requestKey);const receipt={verified:true,action:input.action,operationId:id,savedAt:new Date().toISOString(),...result};await prisma.$executeRawUnsafe("UPDATE amc_marketing_operation SET state='done',result=$2::jsonb WHERE id=$1",id,JSON.stringify(receipt));return JSON.parse(JSON.stringify(receipt))}catch(e){await prisma.$executeRawUnsafe("UPDATE amc_marketing_operation SET state='blocked' WHERE id=$1",id);throw e}
}

export async function preflightMarketingLoop(userId:string,brandId:string,input:any,goal:string){
 validateLoopIntent(goal,input);await loopAccess(userId,brandId)
 if(input.action==='close_topic'&&(typeof input.topic!=='string'||!(await prisma.$queryRawUnsafe("SELECT id FROM amc_marketing_issue WHERE user_id=$1 AND brand_id=$2 AND topic=$3 AND state='open'",userId,brandId,input.topic) as any[]).length))throw Object.assign(Error('open_marketing_topic_required'),{statusCode:422})
 if(['enable_search','collect'].includes(input.action)){const c=await resolveMarketingChannel(userId,brandId),current=await readBrandUnderstanding(brandId),month=input.month||c.policy.month||current.plans.find(p=>p.status==='decided')?.month;if(!current.current.length||current.unresolved.length||!current.plans.some(p=>p.month===month&&p.status==='decided'))throw Object.assign(Error('confirmed_brand_direction_required'),{statusCode:409})}
}
