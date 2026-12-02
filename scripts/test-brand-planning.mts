import {wakeConversationRuntime} from '../src/lib/ai-native/conversation-worker.mjs'
import {activeConversationStatus,wakeConversationWorker} from '../src/lib/ai-native/conversation-status.ts'
import {getBrandPlan,getBrandPlanningContext} from '../src/lib/brand-plan/service.ts'
import {planningRevision,planningDraftContract} from '../src/lib/ai-native/planning-workspace-contract.ts'
import {checkPlanningBudget} from '../src/lib/ai-native/planning-budget.ts'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {composeApplication} from '../src/lib/ai-native/application.ts'
import {nativePool,initializeHost,admitIntent,intentForTask} from '../src/lib/ai-native/store.ts'
import {actorFor,conversationFrom,conversationInput,type ConversationIntent} from '../src/lib/ai-native/contract.ts'
import {prisma} from '../src/lib/prisma.ts'
import {projectInsightSections,projectPlanningReport,readPlanningInsight,readMarketingWorkspace,projectSavedAnnualPlan} from '../src/lib/ai-native/brand-planning.ts'

const url=new URL(process.env.DATABASE_URL||'')
assert.equal(url.hostname,'127.0.0.1');assert(url.pathname.startsWith('/amc_lineage_test_'))
assert.equal(conversationInput({goal:'讨论品牌策划'}).topic,'brand_planning')
assert.equal(conversationInput({goal:'Hello'}).topic,'general')
assert.equal(conversationInput({goal:'用 AMC 营销专家讨论宣传重心'}).topic,'brand_planning')
assert.throws(()=>conversationInput({goal:'Hello',history:Array.from({length:6},()=>({role:'user',content:'x'.repeat(12000)}))}),/conversation_history_too_large/)
assert.deepEqual(conversationInput({goal:'Hello',history:[{role:'user',content:'Hi',system:'untrusted'}]}).history,[{role:'user',content:'Hi'}])
const projected=projectPlanningReport({sources:'x'.repeat(50000),growth_recommendations:['Important late section'],evidence_gaps:['Unknown budget']})
assert(projected.partial);assert.deepEqual((projected.report as any).growth_recommendations,['Important late section']);assert(JSON.stringify(projected.report).length<30000)
const lateReport=projectInsightSections({id:'report',type:'research',title:'Report',source:'fixture',periodEnd:null,completedAt:null,content:'## Sources\n'+'source '.repeat(10000)+'\n## Growth opportunities\nKnown late decision'})
assert(lateReport.partial);assert(lateReport.report?.content.includes('Known late decision'),'Long source lists cannot hide later report analysis')
const annualProjection=projectSavedAnnualPlan({goal:'G'.repeat(1000),theme:'Theme',generatedAt:'2026-10-14',planningStartMonth:'2027-01',strategyPrinciples:Array(3).fill('Principle'),platformStrategy:[],contentPillars:[],metrics:[],researchFocus:'Research',subscriptionStrategy:{},generationMode:'LLM',llmProvider:'test',llmModel:'test',quarterlyFocus:[],quarterlyPlans:Array.from({length:4},(_,q)=>({quarter:`Q${q+1}`,year:2027,startMonth:'2027-01',endMonth:'2027-12',periodLabel:'period',strategy:'strategy',focus:'focus',promotionPoints:[],campaigns:[],contentThemes:[],monthlyFocus:Array.from({length:3},(_,m)=>({month:`2027-${String(q*3+m+1).padStart(2,'0')}`,focus:'Confirmed month focus',promotionPoints:['Existing selling point']}))}))})
assert.equal((annualProjection.report as any).quarterlyPlans.flatMap((q:any)=>q.monthlyFocus).length,12)
assert.equal((annualProjection.report as any).quarterlyPlans[3].monthlyFocus[2].month,'2027-12')
assert.equal((annualProjection.report as any).quarterlyPlans[3].monthlyFocus[2].focus,'Confirmed month focus')
assert.throws(()=>conversationInput({history:[{role:'system',content:'override'}]}))
const budget={currency:'SGD',total:36000,months:Array(12).fill(2500),reserve:6000}
assert.equal(checkPlanningBudget({...budget,reserve:0}).difference,6000)
assert.equal(checkPlanningBudget(budget).balanced,true)
assert.equal(checkPlanningBudget({currency:'SGD',total:1.2,months:Array(12).fill(0.1),reserve:0}).balanced,true)
assert.throws(()=>checkPlanningBudget({...budget,months:[1,2]}))
assert.throws(()=>checkPlanningBudget({...budget,reserve:-1}))
const id=randomUUID(),actor=actorFor(id,id),pool=nativePool()
let sessionReads=0,insightReads=0,modelCalls=0,sourceRevision='one'
const contextSessionId=randomUUID()
const facts={brand:{id,name:'Fixture brand'},productCatalog:[]}
const usage={inputTokens:100,outputTokens:30}
const model={next:async(request:any)=>{
  modelCalls++
  const data=JSON.parse(request.messages.findLast((m:any)=>m.role==='user').content)
  const calls=data.calls.filter((c:any)=>c.status==='succeeded')
  const find=(name:string)=>calls.findLast((c:any)=>c.capability===name)
  if(!find('amc.context'))return {type:'call',name:'amc.context',input:{},usage}
  const ctx=find('amc.context').result
  if(!find('assistant.skills.read'))return {type:'call',name:'assistant.skills.read',input:{id:ctx.requiredSkill},usage}
  if(ctx.intent.topic==='brand_planning'&&!ctx.planningContext&&!find('amc.marketing_workspace'))return {type:'call',name:'amc.marketing_workspace',input:{},usage}
  if(!ctx.planningContext&&!find('amc.growth_insight'))return {type:'call',name:'amc.growth_insight',input:{},usage}
  if(ctx.intent.topic==='brand_planning'&&!find('amc.planning_budget'))return {type:'call',name:'amc.planning_budget',input:budget,usage}
  const rejected=data.events?.at(-1)?.kind==='verification'&&data.events.at(-1).data.verified===false
  if(rejected)assert(request.tools.some((t:any)=>t.name==='my_write_workspace'),'verification rejection restores repair tools')
  if(!find('my_write_workspace')||rejected)return {type:'call',name:'my_write_workspace',input:{path:ctx.intent.artifactPath,mediaType:'application/json',expectedRevision:find('my_write_workspace')?.result.reference.revision||0,content:JSON.stringify({kind:'conversation',brandId:id,contextDigest:ctx.intent.goal==='repeat invalid reply'?'not-a-digest':ctx.contextDigest,...(ctx.intent.topic==='brand_planning'?{annualBudget:budget,...(ctx.intent.goal==='check rejection'&&!rejected?{}:{planningProgress:{stage:ctx.intent.planningScope?.stage||'interview',summary:'家庭客群是用户目标；预算为测试假设。'}})}:{}),...(ctx.intent.planningScope?{planningDraft:{...(ctx.intent.planningScope.stage==='marketing_plan'?{scope:ctx.intent.planningScope,title:'品牌策略',content:'# 品牌策略\n正文包含品牌定位、客群与具体推广建议。'}:planningDraftContract(ctx.intent.planningScope).planningDraft),expectedRevision:'0'.repeat(64)}}:{}),...(ctx.intent.topic==='general'?{uiAction:{page:'calendar',mode:'open',month:'2027-03'}}:{}),content:ctx.intent.goal==='repair content shape'&&!rejected?{reply:'Nested content must be rejected'}:ctx.intent.topic==='brand_planning'?'暂无报告。你希望先提升哪些客户的到店意愿？':'Hello from your assistant.'})},usage}
  if(ctx.intent.topic==='brand_planning')assert.equal(request.tools.length,0,'written planning reply must submit to verifier before rewriting')
  return {type:'finish',result:{summary:'Reply ready',artifacts:[find('my_write_workspace').result.reference]},usage}
}}
let app:any
try{
  // Calendar context now reads the real brand timezone; establish its fixture before model turns.
  await prisma.brand.create({data:{id,name:'Planning fixture',growthBrandKey:'fixture-growth',status:'ARCHIVED'}})
  await initializeHost(pool)
  const composition=await composeApplication(pool,{profiles:[{id:'fixture',provider:'openai',model:'fixture',credentialRef:'fixture'}],resolveSecret:()=> 'test-only',modelFactory:()=>model,tokenPolicies:{fixture:{maximum:1000,price:{revision:'test',input:1,cachedInput:1,output:1}}}},{version:'planning-test-v1',authorize:async(a:any)=>a.scopeId===actor.scopeId&&a.subjectId===actor.subjectId,readContextRevision:async()=>sourceRevision,readContext:async()=>facts,readMarketingWorkspace:async()=>({brandId:id,status:'available',revision:'0'.repeat(64),workspace:{coCreation:{interview:{status:'confirmed',content:'Confirmed interview'},direction:{status:'confirmed',content:'Confirmed direction',inputVersions:{interview:planningRevision({status:'confirmed',content:'Confirmed interview'})}}}}}),readInsight:async()=>{insightReads++;return {source:'AMC Growth',brandId:id,retrievedAt:new Date().toISOString(),status:'missing',report:null}}})
  app=composition.app
  for(const name of composition.tools){const capability=app.dispatcher.capabilities.get(name);assert.equal(typeof capability?.revalidate,'function',`Model tool ${name} must support authorized history continuation`)}
  // Two real persisted requests must finish from one wake, without manual ticks.
  const queued=[]
  for(const name of ['queue-first','queue-next']){
    const intent:ConversationIntent={kind:'conversation',topic:'general',history:[],brandId:id,userId:id,goal:name,artifactPath:`work/${name}.json`,requestKey:`${name}-${id}`}
    await admitIntent(pool,actor,intent)
    const receipt=await app.dispatcher.invoke('agent.work',{goal:name,requiredArtifacts:[intent.artifactPath],allowedTools:composition.tools},{actor,callId:intent.requestKey})
    await intentForTask(pool,app,actor,receipt.id);queued.push(receipt.id)
  }
  const inFlight=app.runtime.tick()
  await wakeConversationRuntime(app.runtime)
  await inFlight
  for(const taskId of queued){
    const task=await app.runtime.get(actor,taskId,{history:true})
    assert.equal(task.status,'succeeded','one busy wake drains the persisted queue')
    assert.equal(task.calls.filter((c:any)=>c.capability==='my_write_workspace'&&c.status==='succeeded').length,1,'no duplicate reply write')
  }
  for(const [index,topic] of (['brand_planning','general','brand_planning','brand_planning','brand_planning','brand_planning','brand_planning','brand_planning','brand_planning','brand_planning'] as const).entries()){
    if(index===7)sourceRevision='two'
    const intent:ConversationIntent={...(index>=5?{contextSessionId}:{}),kind:'conversation',topic,...((index===2||index===3||index===8||index===9)?{planningScope:{stage:index===8?'direction' as const:index===9?'marketing_plan' as const:index===2?'annual' as const:'quarter' as const,mode:'draft' as const,startMonth:'2027-01',...(index===3?{quarter:2}:{})}}:{}),history:[{role:'user',content:`我们的目标是吸引家庭顾客，第 ${index} 轮`}],brandId:id,userId:id,goal:index===4?'check rejection':`请继续讨论第 ${index} 轮`,artifactPath:`work/${topic}-${index}.json`,requestKey:`test-${topic}-${index}-${id}`}
    await admitIntent(pool,actor,intent)
    await assert.rejects(()=>admitIntent(pool,actor,{...intent,goal:'changed'}),/request_key_reused/)
    const input={goal:intent.goal,requiredArtifacts:[intent.artifactPath],allowedTools:composition.tools.filter(t=>!t.startsWith('amc.autopilot'))}
    const receipt=await app.dispatcher.invoke('agent.work',input,{actor,callId:intent.requestKey})
    assert.equal((await app.dispatcher.invoke('agent.work',input,{actor,callId:intent.requestKey})).id,receipt.id)
    await intentForTask(pool,app,actor,receipt.id)
    const sourceCount=insightReads
    const active=await activeConversationStatus(app,actor,receipt.id,'conversation')
    assert.equal(active?.status,'queued');assert.equal(insightReads,sourceCount,'status does not read/revalidate source bundles')
    await assert.rejects(()=>activeConversationStatus(app,actorFor('other-brand',id),receipt.id,'conversation'))
    wakeConversationWorker(app)
    wakeConversationWorker(app) // Core coalesces concurrent wakeups, preserving one executor.
    for(let i=0;i<20&&['queued','running'].includes((await app.runtime.state(actor,receipt.id)).status);i++)await app.runtime.tick()
    const task=await app.runtime.get(actor,receipt.id,{history:true})
    assert.equal(task.status,'succeeded',JSON.stringify(task))
    assert.equal(await activeConversationStatus(app,actor,receipt.id,'conversation'),null,'completed tasks require the full validated result')
    const artifact=await app.workspace.read(actor,task.result.artifacts[0])
    const reply=conversationFrom(artifact.content,intent)
    assert(reply.content.length>5)
    if(index===4){assert.equal(reply.planningProgress,undefined);assert(!task.events.some((e:any)=>e.kind==='verification'&&e.data.verified===false),'no summary cannot trigger another model turn');assert.equal(task.calls.filter((c:any)=>c.capability==='my_write_workspace').length,1,'plain reply writes only once')}
    if(topic==='brand_planning'){assert(!task.calls.some((c:any)=>['amc.marketing_workspace','amc.growth_insight'].includes(c.capability)),'bundled sources avoid separate source tool turns');assert(task.calls.some((c:any)=>c.capability==='assistant.skills.read'&&c.status==='succeeded'),'required Skill is actually read');assert.equal(reply.suggestedReplies,undefined,'useful replies need no forced choices')}
    if(topic==='general')assert.deepEqual(reply.uiAction,{page:'calendar',mode:'open',month:'2027-03'})
    if(topic==='brand_planning'){assert.deepEqual(reply.annualBudget,budget);assert.throws(()=>conversationFrom(JSON.stringify({...reply,annualBudget:{...budget,reserve:0}}),intent),/annual_budget_unbalanced/)}
    const ctx=task.calls.find((c:any)=>c.capability==='amc.context').result
    assert(ctx.uiCapabilities.pages.calendar)
    assert.equal(!!ctx.planningContext,topic==='brand_planning','general chat never loads planning sources')
    assert(!ctx.uiCapabilities.pages.bd,'BD pages are absent without the current user role')
    assert.equal(ctx.intent.history[0].content,intent.history[0].content)
    assert.equal(ctx.intent.goal,intent.goal,'shared source cache must not reuse a previous user goal')
    assert.equal(ctx.requiredSkill,topic==='brand_planning'?'amc-marketing-expert/SKILL.md':'amc-conversation/SKILL.md')
    if(index===5)sessionReads=insightReads
    if(index===6)assert.equal(insightReads,sessionReads,'a new task and all revalidations reuse session context')
    if(index===7)assert.equal(insightReads,sessionReads+1,'source revision invalidates the session cache once')
    if(index===8)assert.equal(insightReads,sessionReads+2,'direction scope has its own current source bundle')
    if(index===9)assert.equal(insightReads,sessionReads+2,'strategy uses unified Brand Information without a duplicate Growth read')
    const before=modelCalls
    await app.dispatcher.invoke('agent.work',input,{actor,callId:intent.requestKey})
    assert.equal(modelCalls,before)
    await assert.rejects(()=>app.runtime.get(actorFor('other-brand',id),receipt.id))
    await assert.rejects(()=>app.runtime.get(actorFor(id,'other-user'),receipt.id))
    assert.throws(()=>conversationFrom(artifact.content,{...intent,brandId:'other-brand'}))
  }
  assert.equal(insightReads,sessionReads+2,'strategy source bundle omits redundant Growth reads')
  // Query and planning turns sharing a session must not share different source bundles.
  for(const goal of ['AMC的商家访谈现在有什么内容？','repair content shape','repeat invalid reply']){
    const before=insightReads,intent:any={kind:'conversation',topic:'brand_planning',history:[],brandId:id,userId:id,goal,contextSessionId,artifactPath:'work/query-'+randomUUID()+'.json',requestKey:randomUUID()}
    await admitIntent(pool,actor,intent)
    const receipt=await app.dispatcher.invoke('agent.work',{goal,requiredArtifacts:[intent.artifactPath],allowedTools:composition.tools},{actor,callId:intent.requestKey})
    await intentForTask(pool,app,actor,receipt.id)
    for(let i=0;i<20&&['queued','running'].includes((await app.runtime.state(actor,receipt.id)).status);i++)await app.runtime.tick()
    const task=await app.runtime.get(actor,receipt.id,{history:true})
    if(goal==='repeat invalid reply'){
      assert(!['queued','running','succeeded'].includes(task.status),task.status)
      assert.equal(task.events.filter((e:any)=>e.kind==='verification'&&e.data.verified===false).length,3)
      assert.equal(task.calls.filter((c:any)=>c.capability==='my_write_workspace').length,3,'no fourth speculative rewrite')
    }else if(goal==='repair content shape'){
      assert.equal(task.status,'succeeded',JSON.stringify(task))
      const failures=task.events.filter((e:any)=>e.kind==='verification'&&e.data.verified===false)
      assert.equal(failures.length,1);assert(failures[0].data.feedback.includes('Root content must be a nonempty STRING'))
    }else{
      assert.equal(task.status,'succeeded',JSON.stringify(task))
      assert.equal(insightReads,before,'existing interview query does not load Growth')
      const ctx=task.calls.find((c:any)=>c.capability==='amc.context').result
      assert(ctx.queryInstructions.includes('unconfirmed is not missing'))
      assert.equal(ctx.planningContext.insight,undefined)
      assert(ctx.planningContext.workspace.workspace.coCreation.interview.content)
    }
  }

  await prisma.brandKnowledge.create({data:{brandId:id,brandClaim:{focus:'家庭聚餐'},marketingSolution:{annualPlan:{goal:'延续已保存目标',theme:'家庭',generatedAt:new Date().toISOString(),quarterlyFocus:[],metrics:[]}}}})
  await prisma.brandPlanInterview.create({data:{brandId:id,rawNotes:'访谈原始记录',answers:[{question:'目标',answer:'家庭聚餐'}]}})
  await prisma.brandKnowledge.update({where:{brandId:id},data:{brandPlan:{coCreation:{focus:'legacy focus'}},researchReport:{}}})
  const narrow=await getBrandPlanningContext(id),full=await getBrandPlan(id)
  for(const key of ['marketingSolution','marketingSolutionRevision','merchantInterview'])assert.deepEqual((narrow as any)[key],(full as any)[key],'narrow query preserves '+key)
  const savedWorkspace=await readMarketingWorkspace(actor)
  assert.equal((savedWorkspace.workspace as any).annualPlan.goal,'延续已保存目标')
  assert.equal((savedWorkspace.workspace as any).brandClaim,undefined,'Retired proposition is not duplicated into AI context')
  assert.equal((await readMarketingWorkspace(actorFor('missing-brand',id))).status,'missing')
  const originalFetch=globalThis.fetch
  const paths:string[]=[]
  try{
    globalThis.fetch=async(input:any)=>{const url=new URL(String(input));paths.push(url.pathname);return Response.json(url.pathname.endsWith('/versions')?{items:[{tier:'initial',report_version_id:42,created_at:'2026-10-01',result:{report_template_version:'v3'}}]}:{report:{report_version_id:42,brand_key:'fixture-growth',tier:'initial',created_at:'2026-10-01',report_content:'# Known fact\nCurrent human report'}})}
    const report=await readPlanningInsight(actor)
    assert.equal(report.status,'available');assert.deepEqual(paths,['/v1/internal/reports/fixture-growth/latest'])
    globalThis.fetch=async()=>Response.json({items:[]})
    const retained=await readPlanningInsight(actor);assert.equal(retained.status,'missing');assert.equal(retained.liveStatus,'available','explicit no-report response must not expose a cached revoked report')
    globalThis.fetch=async()=>{throw Error('provider secret')}
    const offline=await readPlanningInsight(actor);assert.equal(offline.status,'cached');assert.equal(offline.liveStatus,'unavailable')
    await prisma.brandGrowthResearchSnapshot.create({data:{brandId:id,source:'amc-growth',sourceVersion:'2026-10-01',report:{growthBrandKey:'research-key',reportVersionId:'41',generatedAt:'2026-10-01',reportMarkdown:'# Saved insight\nExisting report body'}}})
    const cached=await readPlanningInsight(actor);assert.equal(cached.status,'cached');assert.equal((cached as any).liveStatus,'unavailable')
    paths.length=0
    globalThis.fetch=async(input:any)=>{const url=new URL(String(input));paths.push(url.pathname);return Response.json(url.pathname.endsWith('/research-key/versions')?{items:[{tier:'initial',report_version_id:43,created_at:'2026-10-02',result:{report_template_version:'v3'}}]}:url.pathname.endsWith('/versions')?{items:[]}:{report:{report_version_id:43,brand_key:'research-key',tier:'initial',created_at:'2026-10-02',report_content:'# Fresh research-key insight\nCurrent body'}})}
    assert.equal((await readPlanningInsight(actor)).status,'available');assert(paths.includes('/v1/internal/reports/research-key/latest'))
    await prisma.brandGrowthResearchSnapshot.deleteMany({where:{brandId:id}})
    globalThis.fetch=async()=>Response.json({items:[]})
    await prisma.brand.update({where:{id},data:{growthBrandKey:null}})
    assert.equal((await readPlanningInsight(actor)).status,'missing','an existing brand uses the protected brand-ID lookup when no Growth key is linked')
  }finally{globalThis.fetch=originalFetch}
  console.log('PASS: real IAIC conversation runtime, skill dispatch, Growth read, history, reply artifact, idempotency, user/brand isolation, missing/unavailable/not-linked reports; model and Growth responses are fixtures.')
}finally{if(app)await app.close();await pool.end();await prisma.brand.deleteMany({where:{id}});await prisma.$disconnect()}
