import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {prisma} from '../src/lib/prisma.ts'
import {ensureMarketingLoopSchema} from '../src/lib/marketing-loop/schema.ts'
import {activateMarketingChannel,resolveMarketingChannel,loopAccess,marketingPolicyView} from '../src/lib/marketing-loop/channel.ts'
import {scanMarketingChannel} from '../src/lib/marketing-loop/worker.ts'
import {publishJobMessage,enqueueMarketingSearch} from '../src/lib/marketing-loop/collection.ts'
import {readBrandUnderstanding,saveBrandUnderstanding} from '../src/lib/ai-native/brand-understanding-store.ts'
import {reminderDue,reminderWindow} from '../src/lib/marketing-loop/policy.ts'
import {configureMarketingLoop,validateLoopIntent} from '../src/lib/marketing-loop/configure.ts'
assert.equal(new URL(process.env.DATABASE_URL!).hostname,'127.0.0.1')
const brand='loop-'+randomUUID(),user=brand+'-owner',outsider=brand+'-outsider',now=new Date('2026-11-29T04:00:00Z')
try{
 await prisma.brand.create({data:{id:brand,name:'Fixture brand'}})
 await prisma.user.createMany({data:[{id:user,email:user+'@fixture.invalid',nickname:'Loop fixture',password:'not-a-login',role:'ADMIN'},{id:outsider,email:outsider+'@fixture.invalid',nickname:'Outsider',password:'not-a-login'}]})
 await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS amc_push_preferences(user_id text PRIMARY KEY,muted boolean DEFAULT false,timezone text DEFAULT 'Asia/Singapore')`)
 await ensureMarketingLoopSchema()
 let channel=await activateMarketingChannel(user,brand,randomUUID())
 await assert.rejects(()=>loopAccess(outsider,brand),/not_found/)
 assert.equal(reminderWindow('Asia/Singapore',now),true);assert.equal(reminderWindow('Asia/Singapore',new Date('2026-11-29T19:00:00Z')),false)
 assert.equal(reminderDue({...channel,snooze_until:new Date(now.getTime()+1000)},null,now),false)
 assert.equal(reminderDue(channel,{state:'open',attempts:2},now),false)
 assert.equal(reminderDue(channel,{state:'open',attempts:1,notified_at:now},now),false)
 for(const goal of ['是否开启自动采集？','不要采集','I do not collect'])assert.throws(()=>validateLoopIntent(goal,{action:'collect'}))
 await Promise.all([scanMarketingChannel(channel,now),scanMarketingChannel(channel,now)])
 const row=await readBrandUnderstanding(brand)
 await publishJobMessage({user_id:user,brand_id:brand,id:'matched-fixture',revision:row.revision},'ready','真实匹配来源 cre_fixture，需补产品照片。')
 assert.equal(await prisma.notification.count({where:{userId:user,brandId:brand,type:'MARKETING_REMINDER'}}),1)
 const notice=(await prisma.notification.findFirst({where:{userId:user,brandId:brand}}))!
 assert(notice.actionUrl?.includes('action=marketing_chat'));assert(!notice.actionUrl?.includes('taskId'))
 const latest=randomUUID();await activateMarketingChannel(user,brand,latest)
 const resolved=await resolveMarketingChannel(user,brand,notice.id)
 assert.equal(resolved.conversationId,latest);assert(resolved.messages.length);assert(resolved.messages.some((m:any)=>m.text.includes('cre_fixture')))
 await resolveMarketingChannel(user,brand,notice.id)
 assert.equal((await resolveMarketingChannel(user,brand)).messages.length,resolved.messages.length)
 await assert.rejects(()=>resolveMarketingChannel(outsider,brand,notice.id),/not_found/)
 const delayed=await configureMarketingLoop(user,brand,{action:'snooze',hours:24},'明天再提醒','snooze-test');assert.equal(delayed.policy.timeZone,'Asia/Singapore');assert(delayed.policy.snoozeUntilLocal);assert.equal((await prisma.$queryRawUnsafe('SELECT max(attempts)::int AS n FROM amc_marketing_issue WHERE brand_id=$1',brand) as any[])[0].n,0)
 const input={action:'disable_reminders'},r=await configureMarketingLoop(user,brand,input,'关闭主动提醒','test-request')
 assert.equal(r.policy.reminders,false);assert.equal('messages' in r,false);assert.deepEqual(await configureMarketingLoop(user,brand,input,'关闭主动提醒','test-request'),r)
 let current=await readBrandUnderstanding(brand)
 const before=current.revision
 await saveBrandUnderstanding({brandId:brand,userId:user,taskId:randomUUID(),goal:'我们的主推产品是火锅。',expectedRevision:before,patch:{entries:[{key:'product',kind:'fact',scope:'brand',quote:'我们的主推产品是火锅。'}]}})
 await assert.rejects(()=>publishJobMessage({user_id:user,brand_id:brand,id:'old',revision:before},'ready','stale result'),/changed_read_again/)
 const after=await readBrandUnderstanding(brand);assert.equal(after.current.length,1)
 assert(!(await resolveMarketingChannel(user,brand)).messages.some((m:any)=>m.text==='stale result'))
 const direction='2026-12确定以家庭聚餐为重点。'
 await saveBrandUnderstanding({brandId:brand,userId:user,taskId:randomUUID(),goal:direction,expectedRevision:after.revision,patch:{plans:[{month:'2026-12',content:direction,quote:direction,status:'decided'}]}})
 const jobs=await Promise.all([enqueueMarketingSearch(user,brand,'2026-12','explicit'),enqueueMarketingSearch(user,brand,'2026-12','watch')]);assert.equal(jobs[0].id,jobs[1].id)
 assert.equal((await prisma.$queryRawUnsafe('SELECT count(*)::int AS n FROM amc_marketing_job WHERE brand_id=$1',brand) as any[])[0].n,1)
 await prisma.$executeRawUnsafe("INSERT INTO amc_marketing_job(id,user_id,brand_id,month,revision,kind,status,error) VALUES($1,$2,$3,'2026-12',$4,'search','blocked','discovery_daily_limit')",'old-'+brand,user,brand,before)
 const historyView=await resolveMarketingChannel(user,brand),currentView=marketingPolicyView(historyView)
 assert.equal(historyView.jobs.length,2);assert.equal(currentView.jobs.length,1);assert.equal(currentView.jobs[0].id,jobs[0].id);assert.equal(Object.hasOwn(currentView,'messages'),false)

 await prisma.user.update({where:{id:user},data:{status:'DISABLED'}})
 await assert.rejects(()=>resolveMarketingChannel(user,brand),/not_found/)
 console.log('marketing loop real PostgreSQL: concurrent reminder dedupe, schedule, retry caps, intent, latest-chat navigation, isolation, replay, stale revision and revocation passed')
}catch(e){console.error(e);throw e}finally{
 for(const table of ['amc_marketing_issue','amc_marketing_message','amc_marketing_job','amc_marketing_operation'])await prisma.$executeRawUnsafe(`DELETE FROM ${table} WHERE brand_id=$1`,brand).catch(()=>0)
 await prisma.auditLog.deleteMany({where:{actorId:user}});await prisma.brandKnowledge.deleteMany({where:{brandId:brand}});await prisma.brand.delete({where:{id:brand}});await prisma.user.deleteMany({where:{id:{in:[user,outsider]}}});await prisma.$disconnect()
}
