import {creativeSourceLink} from '../src/lib/brand-plan/creativeSourceLink.ts'
import * as libraryImports from '../src/lib/ai-native/library-imports.ts'
import * as browseContext from '../src/lib/ai-native/brainstorm-context.ts'
import * as usage from '../src/lib/ai-native/brainstorm-usage.ts'
import * as brainstormStorage from '../src/lib/ai-native/brainstorm-storage.ts'
import * as browseSource from '../src/lib/ai-native/browse-source.ts'
import * as browseKnowledge from '../src/lib/ai-native/browse-knowledge.ts'
import * as brainstormMatch from '../src/lib/ai-native/brainstorm-match.ts'
import * as sourceResolver from '../src/lib/brand-plan/creativeSourceEvidence.ts'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import ts from 'typescript'
import * as visibility from '../src/lib/brand-plan/creativeVisibility.ts'
import * as contract from '../src/lib/ai-native/brainstorm-contract.ts'
import * as creativeContract from '../src/lib/brand-plan/creativeRevisionContract.ts'
import {canonicalCreativeSource} from '../src/lib/brand-plan/creativeSourceReference.ts'
import {digest,nativeError} from '../src/lib/ai-native/contract.ts'
import {creativeSourceScript} from '../src/lib/brand-plan/creativeSourceScript.ts'
import * as videoResolver from '../src/lib/ai-native/brainstorm-video.ts'
let rows:any[]=[],knowledge:any={marketingSolution:{annual:{keep:'existing'},publishingCalendar:{months:{}}}},audits:any[]=[],access=true,write=true,queryCount=0,failAudit=false,taskCalls=0,evidenceRevision='r1'
let evidenceTimeline:any[]=[],evidenceProjections:(string|undefined)[]=[]
const tasks=new Map<string,string>()
const filter=(where:any,row:any)=>Object.entries(where||{}).every(([key,value]:any)=>key==='period'&&typeof value==='object'?value.in.includes(row.period):row[key]===value)
const db:any={
 user:{findUnique:async()=>({id:'user',type:'HUMAN',status:'ACTIVE',businessRoles:[]})},
 brand:{findUnique:async()=>({id:'brand',name:'Merchant',description:'Real food',timezone:'Asia/Singapore'})},
 brandKnowledge:{findUnique:async()=>{queryCount++;return structuredClone(knowledge)},upsert:async(args:any)=>{assert.deepEqual(args.select,{id:true});return {id:"knowledge"}},update:async({data}:any)=>{knowledge={...knowledge,...structuredClone(data)};return knowledge}},
 brandMarketingSolution:{
  findUnique:async({where}:any)=>structuredClone(rows.find(r=>r.id===where.id)||null),
  update:async({where,data}:any)=>{const row=rows.find(r=>r.id===where.id);Object.assign(row,structuredClone(data));return row},
  findFirst:async({where}:any)=>{queryCount++;return structuredClone(rows.filter(r=>filter(where,r)).sort((a,b)=>b.version-a.version)[0]||null)},
  findMany:async({where,distinct,take}:any)=>{queryCount++;const found=rows.filter(r=>filter(where,r)).sort((a,b)=>b.version-a.version||b.createdAt-a.createdAt),seen=new Set();return found.filter(row=>!distinct||!seen.has(row.period)&&!!seen.add(row.period)).slice(0,take||Infinity)},
  create:async({data}:any)=>{const row={...structuredClone(data),id:'row-'+rows.length,createdAt:new Date()};rows.push(row);return row}},
 auditLog:{create:async({data}:any)=>{if(failAudit)throw Error('audit-failed');audits.push(data)}},
 $queryRaw:async()=>[],
}
let beforeTransaction:(()=>Promise<void>)|null=null
let queue=Promise.resolve()
db.$transaction=async(fn:any)=>{if(beforeTransaction){const hook=beforeTransaction;beforeTransaction=null;await hook()}const run=queue.then(async()=>{const before=structuredClone({rows,knowledge,audits});try{return await fn(db)}catch(e){({rows,knowledge,audits}=before);throw e}});queue=run.catch(()=>{});return run}
const deps:any={'../brand-plan/creativeSourceLink':{creativeSourceLink},'./library-imports':libraryImports,'./brainstorm-context':browseContext,'./brainstorm-usage':usage,'./brainstorm-storage':brainstormStorage,'./browse-source':browseSource,'./browse-knowledge':browseKnowledge,'./brainstorm-match':brainstormMatch,'../brand-plan/creativeSourceEvidence':sourceResolver,'../brand-plan/creativeSourceScript':{creativeSourceScript},'../brand-plan/creativeVisibility':visibility,
 './brainstorm-video':videoResolver,
 '../prisma':{prisma:db},'../user-management/brandAccess':{canUserAccessBrand:async(_b:any,_u:any,op:string)=>access&&(op==='READ'||write)},
 '../role-permissions/store':{readPolicies:async()=>({policies:{editor:{}}})},'../role-permissions/contract':{effectiveGrants:()=>write?['draft.update']:[]},'../auth-v2/types':{principalFromUser:()=>({globalRoles:[],permissionRoleIds:['editor']})},
 '../promotion-strategy/clients':{fetchBrandMatchingTags:async(context:any)=>({policy:'material-brand-tags-v2',tags:(context.keywords||'Real food').split(/[,，;；\n]+/).map((label:string)=>({id:'tag_'+label,label,aliases:[]}))}),fetchCreativeSourceEvidence:async(id:string,projection?:string)=>{evidenceProjections.push(projection);return {creativeId:id,sourceRevision:evidenceRevision,sourceDigest:'a'.repeat(64),originalVideoUrl:'https://media.example/video.mp4?secret=yes',timeline:evidenceTimeline}}},
 './facts':{skuFacts:()=>[],readBrandFacts:async()=>({id:'brand',name:'Merchant',description:'Real food',productCatalog:[]})},'./contract':{digest,nativeError},'./service':{},
 '../brand-plan/creativeRevisionContract':creativeContract,'../brand-plan/creativeRevisions':{readCreativeRevisions:async(_a:any,_b:any,_m:any,id:string)=>{const entry=Object.entries(knowledge.marketingSolution.publishingCalendar.months).flatMap(([month,items]:any)=>items.map((current:any)=>({month,current}))).find((i:any)=>i.current.id===id) as any;return {...entry,canOverwrite:true,expectedRevision:creativeContract.creativeDigest(entry.current)}}},
 '../brand-plan/creativeSourceReference':{canonicalCreativeSource},'../brand-plan/creativeSourceMedia':{streamSourceVideoMedia:async()=>new Response('video')},'./brainstorm-contract':contract,
}
let browseCalls=0
const clients=deps['../promotion-strategy/clients']
clients.fetchBrandKeywords=async()=>({revision:1,tags:[]})
clients.fetchBrainstormBrowse=async(ids:string[],context:any)=>{browseCalls++;return {brandTags:context?await clients.fetchBrandMatchingTags(context):null,items:await Promise.all(ids.map(async creativeId=>({creativeId,source:await clients.fetchCreativeSourceEvidence(creativeId)})))}}
deps['../growthDataCenter']={readTrialPlaceCategory:async()=> 'bakery'}
const discoveryModule={exports:{} as any}
new Function('require','module','exports',ts.transpileModule(readFileSync('src/lib/ai-native/browse-discovery.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)((key:string)=>deps[key],discoveryModule,discoveryModule.exports)
deps['./browse-discovery']=discoveryModule.exports
clients.fetchBrowseDiscovery=async()=>({items:[],platforms:[],scriptTypes:[],hasMore:false})
const mod={exports:{} as any}
new Function('require','module','exports',ts.transpileModule(readFileSync('src/lib/ai-native/brainstorm.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)((key:string)=>deps[key]||{},mod,mod.exports)
const api=mod.exports
const source=(id:string,matchScore:number)=>({inspirationCreativeId:id,matchScore,sourceRevision:'r1',sourceDigest:'a'.repeat(64),sourceVideo:{title:id,videoUrl:'https://media.example/video.mp4?secret=yes'},sourceEvidence:{scope:'full_source',originalText:'Original source script',timeline:[{narrativePurpose:'Reveal contrast'}]},scriptContent:{kind:'video',opening:'Opening hook'},recommendationReason:'Matches the brand product'})
assert(!contract.eligibleBrainstormSource(source('cre_boundary',75)));assert(contract.eligibleBrainstormSource(source('cre_good',75.1)));assert(!contract.eligibleBrainstormSource(source('cre_bad',NaN)))
let listing=await api.listBrainstorm('user','brand',db);assert(listing.needsRefresh);assert.equal(rows.length,0);assert.deepEqual(listing.matchingTags,['Real food']);assert.equal(browseCalls,1)
let feedVersion=0
const match=async()=>({contentMatchRequestId:'match',creativeCandidates:feedVersion++?[source('cre_new',92),source('cre_like',80),source('cre_no',90)]:[source('cre_boundary',75),source('cre_like',80),source('cre_no',90),source('cre_later',88)],contentLibraryGaps:[]})
listing=await api.refreshBrainstorm('user','brand',{action:'refresh'},db,match)
assert.deepEqual(listing.items.map((i:any)=>i.sourceId),['cre_like','cre_no','cre_later']);assert.equal(taskCalls,0);assert.deepEqual(knowledge.marketingSolution.publishingCalendar.months,{})
assert.equal(listing.items[0].originalScript,'');assert(!JSON.stringify(listing).includes('secret=yes'));assert.deepEqual(listing.items[0].viralElements,['Opening hook','Reveal contrast'])
const choose=(sourceId:string,decision:string,expectedVersion=0)=>api.decideBrainstorm('user','brand',{action:'decide',sourceId,decision,expectedVersion,sourceDigest:'a'.repeat(64)},db)
const both=await Promise.all([choose('cre_like','like'),choose('cre_like','like')]);assert(both.some((r:any)=>r.replayed));const liked=both[0]
const items:any[]=Object.values(knowledge.marketingSolution.publishingCalendar.months).flat();assert.equal(items.length,1);assert.equal(items[0].planning,'');assert.equal(items[0].date,null);assert.equal(items[0].schedule,null);assert.equal(taskCalls,0);assert.equal(knowledge.marketingSolution.annual.keep,'existing')
await choose('cre_no','dislike');await choose('cre_later','defer')
listing=await api.listBrainstorm('user','brand',db);assert.deepEqual(listing.items.map((i:any)=>i.sourceId),['cre_like','cre_later']);assert.equal(listing.items[0].brandUsage.status,'selected')
listing=await api.refreshBrainstorm('user','brand',{action:'refresh',force:true},db,match);assert(!listing.items.some((i:any)=>i.sourceId==='cre_no'));assert(listing.items.some((i:any)=>i.sourceId==='cre_like'&&i.brandUsage.status==='selected'));assert(listing.items.some((i:any)=>i.sourceId==='cre_later'))
await assert.rejects(choose('cre_no','like',1),(e:any)=>e.code==='brainstorm_decision_changed')
// Roll back a failed audit before enrolling the new creative.
const beforeFailure=structuredClone({rows,knowledge,audits});failAudit=true
await assert.rejects(choose('cre_new','like',0),/audit-failed/);failAudit=false
assert.deepEqual({rows,knowledge,audits},beforeFailure)
// A defer committed while matching is in flight survives the replacement feed.
beforeTransaction=async()=>{await choose('cre_new','defer')}
listing=await api.refreshBrainstorm('user','brand',{action:'refresh',force:true},db,async()=>({contentMatchRequestId:'race',creativeCandidates:[],contentLibraryGaps:[]}))
assert(listing.items.some((i:any)=>i.sourceId==='cre_new'&&i.decision==='defer'))
const latestFeed=rows.filter(r=>r.kind===contract.BRAINSTORM_FEED).at(-1);latestFeed.createdAt=new Date(Date.now()-31*60000)
assert((await api.listBrainstorm('user','brand',db)).needsRefresh);latestFeed.createdAt=new Date()
const create=async(_u:string,_b:string,body:any)=>{taskCalls++;assert.equal(body.kind,'creative');assert(!body.adaptToBrand);if(!tasks.has(body.requestKey))tasks.set(body.requestKey,'task-'+tasks.size);return {id:tasks.get(body.requestKey)}}
const first=await api.replicateBrainstorm('user','brand',{action:'replicate',creativeId:liked.creativeId},db,create),second=await api.replicateBrainstorm('user','brand',{action:'replicate',creativeId:liked.creativeId},db,create);assert.equal(first.id,second.id);assert.equal(tasks.size,1)
delete items[0].brainstorm;await api.replicateBrainstorm('user','brand',{action:'replicate',creativeId:liked.creativeId},db,create)
evidenceRevision='r2';const taskCount=taskCalls;await assert.rejects(api.replicateBrainstorm('user','brand',{action:'replicate',creativeId:liked.creativeId},db,create),(e:any)=>e.code==='creative_source_changed');assert.equal(taskCalls,taskCount);evidenceRevision='r1'
access=false;const queries=queryCount;await assert.rejects(api.listBrainstorm('user','foreign',db),(e:any)=>e.code==='brainstorm_access_denied');assert.equal(queryCount,queries);access=true
write=false;await assert.rejects(choose('cre_later','like',1),(e:any)=>e.code==='brainstorm_access_denied');write=true
await assert.rejects(api.brainstormVideo('user','brand','cre_no',undefined,db),(e:any)=>e.code==='brainstorm_source_not_found')
assert.equal((await api.brainstormVideo('user','brand','cre_new',undefined,db)).status,200)
assert.equal(evidenceProjections.at(-1),'media','playback must not transfer the full original script')
evidenceRevision='changed';await assert.rejects(api.brainstormVideo('user','brand','cre_new',undefined,db),(e:any)=>e.code==='creative_source_changed');evidenceRevision='r1'
// A saved idea can later be disliked, without deleting its source/script/schedule.
const stored=Object.values(knowledge.marketingSolution.publishingCalendar.months).flat()[0] as any
stored.planning='Saved brand script';stored.schedule={draftId:'keep-scheduled-draft'}
const original=structuredClone(stored),month=Object.keys(knowledge.marketingSolution.publishingCalendar.months)[0]
knowledge.marketingSolution.publishingCalendar.months['2026-01']=[{...structuredClone(stored),id:'another-source-version'}]
const dismissBody={action:'dismiss',creativeId:stored.id,expectedRevision:creativeContract.creativeDigest(stored)}
await assert.rejects(api.dismissCalendarCreative('user','brand',{...dismissBody,expectedRevision:'0'.repeat(64)},db),(e:any)=>e.code==='creative_revision_conflict')
const snapshot=structuredClone({rows,knowledge,audits});failAudit=true;await assert.rejects(api.dismissCalendarCreative('user','brand',dismissBody,db),/audit-failed/);failAudit=false;assert.deepEqual({rows,knowledge,audits},snapshot)
await api.dismissCalendarCreative('user','brand',dismissBody,db)
assert((await api.dismissCalendarCreative('user','brand',dismissBody,db)).replayed)
const removed=knowledge.marketingSolution.publishingCalendar.months[month][0]
assert.deepEqual(removed.source,original.source);assert.equal(removed.planning,original.planning);assert.deepEqual(removed.schedule,original.schedule)
assert.equal(removed.brandDismissal.decision,'dislike');assert.equal(knowledge.marketingSolution.publishingCalendar.months['2026-01'][0].brandDismissal.decision,'dislike')
assert.equal(rows.filter(r=>r.kind===contract.BRAINSTORM_DECISION&&r.period==='cre_like').at(-1).input.decision,'dislike')
await assert.rejects(api.replicateBrainstorm('user','brand',{action:'replicate',creativeId:stored.id},db,create),(e:any)=>e.code==='brainstorm_source_not_found')
write=false;await assert.rejects(api.dismissCalendarCreative('user','brand',dismissBody,db),(e:any)=>e.code==='brainstorm_access_denied');write=true
// Returned selections preserve edits and roll back when the audit cannot commit.
const returned={id:'returned',title:'Old saved idea',planning:'Keep historical script'}
knowledge.marketingSolution.publishingCalendar.months['2026-02']=[returned]
const returnedBody={action:'decideSaved',creativeId:returned.id,expectedRevision:creativeContract.creativeDigest(returned),decision:'like'}
const beforeReturned=structuredClone({rows,knowledge,audits});failAudit=true
await assert.rejects(api.decideSavedBrainstorm('user','brand',returnedBody,db),/audit-failed/);failAudit=false;assert.deepEqual({rows,knowledge,audits},beforeReturned)
write=false;await assert.rejects(api.decideSavedBrainstorm('user','brand',returnedBody,db),(e:any)=>e.code==='brainstorm_access_denied');write=true
const returnedResults=await Promise.all([api.decideSavedBrainstorm('user','brand',returnedBody,db),api.decideSavedBrainstorm('user','brand',returnedBody,db)])
assert.equal(returnedResults.filter((r:any)=>!r.replayed).length,1)
assert(visibility.creativeIsSelected(knowledge.marketingSolution.publishingCalendar.months['2026-02'][0]));assert.equal(knowledge.marketingSolution.publishingCalendar.months['2026-02'][0].planning,returned.planning)
console.log('PASS: >75 source-only feed, brand-scoped choices, durable dislikes/defer, concurrent/idempotent likes, atomic audit, no rewrite before Replicate, task-key resume and authorized source media')

// Keyword matching, persistence, cache, permissions, failure and concurrent edits.
let captured:any[]=[]
const keywordMatch=async(input:any)=>{captured.push(input);return {contentMatchRequestId:'keywords',creativeCandidates:[source('cre_keywords',91)],contentLibraryGaps:[]}}
const updateKeywords=(keywords:any,expectedKeywords:any,matcher=keywordMatch)=>api.refreshBrainstorm('user','brand',{action:'refresh',keywords,expectedKeywords},db,matcher)
listing=await updateKeywords('  早餐  手工包子 ','')
assert.equal(listing.matchKeywords,'早餐 手工包子');assert.equal(listing.items[0].sourceId,'cre_keywords')
assert(captured[0].sellingPoint.startsWith('早餐 手工包子'));assert(captured[0].sellingPoint.includes('Merchant'));assert(captured[0].promotionGoal.includes('早餐 手工包子'))
assert.equal((await api.listBrainstorm('user','brand',db)).matchKeywords,'早餐 手工包子')
await api.refreshBrainstorm('user','brand',{action:'refresh',keywords:'早餐 手工包子',expectedKeywords:'早餐 手工包子',force:false},db,keywordMatch);assert.equal(captured.length,1,'unchanged keyword submission reuses the existing match')
await api.refreshBrainstorm('user','brand',{action:'refresh'},db,keywordMatch);assert.equal(captured.length,1)
await api.refreshBrainstorm('user','brand',{action:'refresh',force:true},db,keywordMatch);assert.equal(captured.length,2);assert(captured[1].sellingPoint.startsWith('早餐 手工包子'))
for(const keywords of [null,[],{},'x'.repeat(301)])await assert.rejects(updateKeywords(keywords,'早餐 手工包子'),(e:any)=>e.code==='invalid_match_keywords')
await assert.rejects(updateKeywords('other',''),(e:any)=>e.code==='brainstorm_keywords_changed')
write=false;await assert.rejects(updateKeywords('other','早餐 手工包子'),(e:any)=>e.code==='brainstorm_access_denied');write=true
await assert.rejects(updateKeywords('failed','早餐 手工包子',async()=>{throw Error('provider-failed')}),/provider-failed/)
assert.equal((await api.listBrainstorm('user','brand',db)).matchKeywords,'早餐 手工包子')
beforeTransaction=async()=>{await updateKeywords('winner','早餐 手工包子')}
await assert.rejects(updateKeywords('loser','早餐 手工包子'),(e:any)=>e.code==='brainstorm_keywords_changed')
assert.equal((await api.listBrainstorm('user','brand',db)).matchKeywords,'winner')
listing=await updateKeywords('   ','winner');assert.equal(listing.matchKeywords,'');assert.equal(captured.at(-1).brandTagContext.description,'Real food');assert.equal(captured.at(-1).sellingPoint,'Merchant；Real food')
console.log('PASS: keyword provider payload, persistence, cache, reset, validation, permission, failure preservation and concurrent edit protection')

// A refreshed match must use its new score/evidence, even when an older pool row exists.
db.$queryRaw=async(strings:any)=>String(strings).includes('to_regclass')?[{name:'amc_iaic.brand_ideas'}]:String(strings).includes('SELECT id,source_id')?[{id:'old-pool-row',source_id:'cre_keywords',source:{...source('cre_keywords',80),sourceRevision:'stale'}}]:[]
listing=await api.listBrainstorm('user','brand',db)
const refreshed=listing.items.find((i:any)=>i.sourceId==='cre_keywords')
assert.equal(refreshed.matchScore,91);assert.equal(refreshed.poolIdeaId,undefined)
await api.decideBrainstorm('user','brand',{action:'decide',sourceId:refreshed.sourceId,sourceDigest:refreshed.sourceDigest,decision:'defer',expectedVersion:0},db)
console.log('PASS: refreshed evidence takes priority over stale pool duplicates and remains actionable')

assert.equal((await api.brainstormVideo('user','brand','cre_keywords',undefined,db)).status,200)

// Replication is independent of choices, including old/disliked copies of the source.
rows.push({id:'copy-feed',brandId:'brand',kind:contract.BRAINSTORM_FEED,period:'sources',version:999,createdAt:new Date(),output:{sources:[{...source('cre_copy',91),sourceEvidence:{originalText:'好喜欢重庆 #重庆美食',timeline:[{startSec:0,endSec:2,visualDescription:'竹签上的食物',voiceover:'新鲜现做'},{startSec:2,endSec:4,visualDescription:'餐厅全景',cameraMovement:'缓慢推进'}]}}]}})
const copyBody={action:'copy',sourceId:'cre_copy',requestKey:'copy-request-00000001'}
const beforeCopy=structuredClone({rows,knowledge,audits});failAudit=true
await assert.rejects(api.copyBrainstorm('user','brand',copyBody,db),/audit-failed/);failAudit=false;assert.deepEqual({rows,knowledge,audits},beforeCopy)
const copied=await Promise.all([api.copyBrainstorm('user','brand',copyBody,db),api.copyBrainstorm('user','brand',copyBody,db)])
assert.equal(copied[0].creativeId,copied[1].creativeId);assert.equal(copied.filter((r:any)=>r.replayed).length,1)
const firstCopy=knowledge.marketingSolution.publishingCalendar.months[copied[0].month].find((i:any)=>i.id===copied[0].creativeId)
assert(firstCopy.planning.includes('镜头 1 · 0–2s'));assert(firstCopy.planning.includes('餐厅全景'));assert(!firstCopy.planning.includes('#重庆美食'));assert(copied[0].revisionId);assert.equal(rows.find(r=>r.id===copied[0].revisionId).output.planning,firstCopy.planning);firstCopy.planning='User script stays intact';firstCopy.schedule={draftId:'original-schedule'};firstCopy.brandDismissal={decision:'dislike'};firstCopy.status='archived'
const originalCopy=structuredClone(firstCopy),choiceCount=rows.filter(r=>r.kind===contract.BRAINSTORM_DECISION).length
assert.equal(copied[0].preparationContext.creativeId,copied[0].creativeId);assert.equal(copied[0].preparationContext.brandId,'brand');assert(copied[0].preparationContext.originalScript.includes('镜头'));
const nextCopy=await api.copyBrainstorm('user','brand',{action:'copy',creativeId:firstCopy.id,requestKey:'copy-request-00000002'},db)
assert.notEqual(nextCopy.creativeId,firstCopy.id)
const nextItem=knowledge.marketingSolution.publishingCalendar.months[nextCopy.month].find((i:any)=>i.id===nextCopy.creativeId)
assert.equal(nextItem.planning,firstCopy.planning);assert.equal(nextItem.schedule,null);assert.equal(nextItem.brandDismissal,undefined);assert.equal(nextItem.status,'idea_pending')
assert.deepEqual(knowledge.marketingSolution.publishingCalendar.months[copied[0].month].find((i:any)=>i.id===firstCopy.id),originalCopy)
assert.equal(rows.filter(r=>r.kind===contract.BRAINSTORM_DECISION).length,choiceCount)
await assert.rejects(api.copyBrainstorm('user','brand',{...copyBody,sourceId:'cre_other'},db),(e:any)=>e.code==='idempotency_conflict')
write=false;await assert.rejects(api.copyBrainstorm('user','brand',copyBody,db),(e:any)=>e.code==='brainstorm_access_denied');write=true
await assert.rejects(api.copyBrainstorm('user','brand',{...copyBody,requestKey:'copy-request-00000003',sourceId:'cre_missing'},db),(e:any)=>e.code==='brainstorm_source_not_found')
console.log('PASS: copy bypasses choice state, preserves original, clears scheduling, creates separate versions, replays once, enforces permissions and atomic audit')

// Older snapshots contain only captions: resolve pinned shots, never reuse caption.
evidenceTimeline=[{startSec:0,endSec:1,visualDescription:'完整源镜头',voiceover:'真实口播'}]
rows.push({id:'sparse-copy-feed',brandId:'brand',kind:contract.BRAINSTORM_FEED,period:'sources',version:1000,createdAt:new Date(),output:{sources:[source('cre_sparse',91)]}})
const sparse=await api.copyBrainstorm('user','brand',{action:'copy',sourceId:'cre_sparse',requestKey:'copy-sparse-0000001'},db)
const sparseItem=knowledge.marketingSolution.publishingCalendar.months[sparse.month].find((i:any)=>i.id===sparse.creativeId)
assert(sparseItem.planning.includes('完整源镜头'));assert(!sparseItem.planning.includes('Original source script'));assert.equal(rows.find(r=>r.id===sparse.revisionId).output.id,sparse.creativeId)
console.log('PASS: caption-only cached source resolves pinned timeline and creates a usable initial revision')

// Legacy items accepted by browsing must also be copyable without canonical source.
const legacyItem={id:'legacy-browser',title:'Legacy',inspirationCreativeId:'cre_legacy',nativeSourceSnapshot:{source:{inspirationCreativeId:'cre_legacy',sourceRevision:'r1',sourceDigest:'a'.repeat(64)}}}
Object.values(knowledge.marketingSolution.publishingCalendar.months)[0].push(legacyItem)
const legacyCopy=await api.copyBrainstorm('user','brand',{action:'copy',creativeId:legacyItem.id,requestKey:'legacy-copy-request-1'},db)
assert(legacyCopy.current.planning.includes('画面：'))
assert.equal(legacyCopy.current.source.sourceRevision,'r1')
assert.equal(legacyCopy.current.source.inspirationCreativeId,'cre_legacy')
assert(!legacyItem.source)
console.log('PASS legacy browser source copy shares evidence resolver and returns initial script/revision')

const originalMode=await api.copyBrainstorm('user','brand',{action:'copy',creativeId:firstCopy.id,scriptMode:'original',requestKey:'original-script-copy-1'},db)
assert.equal(originalMode.current.planning,creativeSourceScript({timeline:evidenceTimeline}))
assert.notEqual(originalMode.current.planning,firstCopy.planning)
console.log('PASS explicit original-video replication ignores legacy brand templates without changing original record')

// Saved-calendar likes are stored on the creative, not necessarily in BRAINSTORM_DECISION.
knowledge.marketingSolution.publishingCalendar.months['2026-10']=[{id:'saved-calendar-only',source:source('cre_calendar_only',90),creativeBrowserSelection:{policy:visibility.CREATIVE_SELECTION_POLICY,reason:'like'}}]
let matcherExclusions:string[]=[]
await api.refreshBrainstorm('user','brand',{action:'refresh',force:true},db,async(input:any)=>{matcherExclusions=input.excludeCreativeIds;assert.equal(input.market,undefined,'reference-video sources are not restricted to the brand location');return {contentMatchRequestId:'calendar-exclusion',creativeCandidates:[],contentLibraryGaps:[]}})
assert(!matcherExclusions.includes('cre_calendar_only'),'selected calendar sources must remain eligible for matching')
console.log('PASS calendar-only selections remain eligible for matching')

// First screen resolves only the leading eight candidates. Full reads remain exhaustive.
db.$queryRaw=async()=>[]
rows=[{brandId:'brand',kind:contract.BRAINSTORM_FEED,period:'sources',version:1,createdAt:new Date(),input:{},output:{sources:Array.from({length:25},(_,i)=>source('cre_progressive_'+i,90))}}];knowledge={marketingSolution:{publishingCalendar:{months:{}}}}
const resolvedIds:string[][]=[],originalBrowse=clients.fetchBrainstormBrowse
clients.fetchBrandKeywords=async()=>({revision:1,tags:[]})
clients.fetchBrainstormBrowse=async(ids:string[],context:any)=>{resolvedIds.push(ids);return originalBrowse(ids,context)}
const preview=await api.listBrainstorm('user','brand',db,true)
assert.equal(preview.hasMore,true);assert.equal(preview.canDecide,true);assert.equal(preview.items.length,8);assert.equal(resolvedIds[0].length,8)
const complete=await api.listBrainstorm('user','brand',db)
assert.equal(complete.hasMore,false);assert.equal(complete.canDecide,true);assert.equal(complete.items.length,25);assert.equal(resolvedIds[1].length,25)
assert.deepEqual(preview.items.map((i:any)=>i.sourceId),complete.items.slice(0,8).map((i:any)=>i.sourceId))
console.log('PASS first-screen source bound, read-only partial feed, complete fallback and stable order')

// Incremental matching appends durably, replays receipts and never calls errors exhaustion.
rows=[];knowledge={marketingSolution:{publishingCalendar:{months:{}}}};db.$queryRaw=async()=>[];evidenceRevision='r1';evidenceTimeline=[]
let moreCalls=0,exclusions:any[]=[]
const moreMatch=async(input:any)=>{moreCalls++;exclusions.push(input.excludeCreativeIds);return {contentMatchRequestId:'more',creativeCandidates:[source('cre_more'+moreCalls,91)],contentLibraryGaps:[]}}
const firstMore={action:'loadMore',requestKey:'more-request-000001'}
const firstResult=await api.loadMoreBrainstorm('user','brand',firstMore,db,moreMatch)
assert.equal(firstResult.items[0].sourceId,'cre_more1');assert.equal(firstResult.exhausted,false)
assert.deepEqual(await api.loadMoreBrainstorm('user','brand',firstMore,db,moreMatch),firstResult);assert.equal(moreCalls,1)
await api.loadMoreBrainstorm('user','brand',{...firstMore,requestKey:'more-request-000002'},db,moreMatch)
assert(exclusions[1].includes('cre_more1'));assert.deepEqual((await api.listBrainstorm('user','brand',db)).items.map((i:any)=>i.sourceId),['cre_more1','cre_more2'])
const count=rows.length
await assert.rejects(api.loadMoreBrainstorm('user','brand',{...firstMore,requestKey:'more-request-000003'},db,async()=>({creativeCandidates:[],contentLibraryGaps:[{status:503}]})))
assert.equal(rows.length,count)
const end=await api.loadMoreBrainstorm('user','brand',{...firstMore,requestKey:'more-request-000004'},db,async()=>({contentMatchRequestId:'end',creativeCandidates:[],contentLibraryGaps:[]}))
assert.equal(end.exhausted,true);assert.deepEqual(end.items,[])
write=false;await assert.rejects(api.loadMoreBrainstorm('user','brand',firstMore,db,moreMatch));write=true
beforeTransaction=async()=>{await api.refreshBrainstorm('user','brand',{action:'refresh',force:true},db,async()=>({contentMatchRequestId:'replace',creativeCandidates:[],contentLibraryGaps:[]}))}
await assert.rejects(api.loadMoreBrainstorm('user','brand',{...firstMore,requestKey:'more-request-000005'},db,moreMatch),(e:any)=>e.code==='brainstorm_round_changed')
console.log('PASS incremental matching: durable append, source exclusions, idempotency, failure vs exhaustion, access and concurrent refresh')

// Cursor pages never repeat the full source lookup or load brand facts/tags.
rows=rows.filter(r=>r.kind!==contract.BRAINSTORM_FEED&&r.kind!==contract.BRAINSTORM_DECISION)
knowledge={marketingSolution:{publishingCalendar:{months:{}}}}
rows.push({kind:contract.BRAINSTORM_FEED,brandId:'brand',period:'sources',version:1,createdAt:new Date(),input:{},output:{sources:Array.from({length:25},(_,i)=>source('cre_page_'+i,90))}})
const findBrand=db.brand.findUnique;db.brand.findUnique=async()=>{throw Error('first screen must not read brand product facts')}
const pages:any[]=[];let cursor:string|undefined
for(let n=0;n<4;n++){const page=await api.listBrainstorm('user','brand',db,true,cursor,true);pages.push(page);cursor=page.nextCursor;assert.equal(page.matchingTagsUnavailable,true)}
assert.deepEqual(pages.map(p=>p.items.length),[8,8,8,1]);assert.equal(pages[3].hasMore,false);assert.equal(pages[3].canDecide,true)
assert.equal(new Set(pages.flatMap(p=>p.items.map((i:any)=>i.sourceId))).size,25)
await assert.rejects(api.listBrainstorm('user','brand',db,true,'cre_missing',true),(e:any)=>e.code==='brainstorm_cursor_changed')
db.brand.findUnique=findBrand
console.log('PASS bounded cursor pages, no duplicate sources, no brand facts/tag dependency, invalid cursor rejection')

// Saved calendar revisions may share a source; cursors address the exact card.
rows=[];knowledge={marketingSolution:{publishingCalendar:{months:{'2026-10':Array.from({length:10},(_,i)=>({id:'saved-'+i,title:'Saved '+i,source:source('cre_shared',90)}))}}}}
const calendarFirst=await api.listBrainstorm('user','brand',db,true,undefined,true)
assert.equal(calendarFirst.nextCursor,undefined);assert.equal(calendarFirst.items.length,1)
const calendarNext=await api.listBrainstorm('user','brand',db,true,calendarFirst.nextCursor,true)
assert.equal(calendarNext.items.length,1);assert.equal(calendarNext.hasMore,false)
console.log('PASS saved cards sharing a source deduplicate before pagination')

rows=[];knowledge={marketingSolution:{publishingCalendar:{months:{}}}}
let batchCalls=0
const batch=async(request:any)=>{batchCalls++;assert.equal(request.requestedCandidateCount,4);assert.equal(request.matchingTagId,"tag_food");return {contentMatchRequestId:"batch",creativeCandidates:[source("cre_batch_a",90),source("cre_batch_b",95)],contentLibraryGaps:[{status:503,reason:"other branch timeout"}]}}
const batchRequest={action:"loadMore",requestKey:"batch-request-000001",tagId:"tag_food"}
const batchResult=await api.loadMoreBrainstorm("user","brand",batchRequest,db,batch)
assert.equal(batchResult.items.length,2);assert.equal(batchResult.exhausted,false)
assert.deepEqual(await api.loadMoreBrainstorm("user","brand",batchRequest,db,batch),batchResult);assert.equal(batchCalls,1)
await assert.rejects(api.loadMoreBrainstorm("user","brand",{...batchRequest,requestKey:"batch-request-000002"},db,async()=>({creativeCandidates:[],contentLibraryGaps:[{status:503}]})),(e:any)=>e.code==="content_library_unavailable")
console.log("PASS partial failure retains validated batch, scoped tag, replay, and failed searches never exhaust")

const brandRead=db.brand.findUnique;db.brand.findUnique=async(args:any)=>{assert.deepEqual(Object.keys(args.select.knowledge.select).sort(),args.select.knowledge.select.brandClaim?["brandClaim","menuItems"]:["menuItems"]);return brandRead(args)}
await api.refreshBrainstorm("user","brand",{action:"refresh",force:true},db,async()=>({contentMatchRequestId:"lean",creativeCandidates:[],contentLibraryGaps:[]}));db.brand.findUnique=brandRead
console.log("PASS refresh reads only matching facts, never research or whole brand workspace")

// Regression: the old cumulative 2 MiB guard blocked normal continuation.
rows=[];knowledge={marketingSolution:{publishingCalendar:{months:{}}}};evidenceRevision='r1'
const historical=Array.from({length:24},(_,i)=>({...source(`cre_large_${i}`,91),sourceEvidence:{...source(`cre_large_${i}`,91).sourceEvidence,originalText:'文'.repeat(32000),analysis:{raw:'x'.repeat(50000)},features:{raw:'y'.repeat(50000)}}}))
const historicalSnapshot=structuredClone(historical)
rows.push({id:'large-original',brandId:'brand',kind:contract.BRAINSTORM_FEED,period:'sources',version:1,createdAt:new Date(),input:{},output:{sources:historical}})
assert(Buffer.byteLength(JSON.stringify(historical))>2*1024*1024)
const nextBatch={action:'loadMore',requestKey:'large-history-000001'}
const continued=await api.loadMoreBrainstorm('user','brand',nextBatch,db,async()=>({contentMatchRequestId:'large-next',creativeCandidates:[source('cre_after_large',91)],contentLibraryGaps:[]}))
assert.equal(continued.items.length,1);assert.equal(continued.exhausted,false)
const latestRefs=rows.filter(r=>r.kind===contract.BRAINSTORM_FEED).at(-1).output.sources
assert(Buffer.byteLength(JSON.stringify(latestRefs))<50000)
const latestLarge=await Promise.all(latestRefs.map((ref:any)=>brainstormStorage.storedBrainstormSource(db,'brand',ref)))
assert.equal(latestLarge.length,25)
assert(Buffer.byteLength(JSON.stringify(latestLarge))>2*1024*1024,'legitimate original text is not truncated to fit a cumulative cap')
for(let i=0;i<24;i++){
 assert.deepEqual(latestLarge[i].sourceEvidence.timeline,historicalSnapshot[i].sourceEvidence.timeline)
 assert.equal(latestLarge[i].sourceEvidence.originalText,historicalSnapshot[i].sourceEvidence.originalText)
 assert.equal(latestLarge[i].sourceDigest,historicalSnapshot[i].sourceDigest)
 assert.equal(latestLarge[i].sourceEvidence.analysis,undefined)
 assert.equal(latestLarge[i].sourceEvidence.features,undefined)
}
assert.deepEqual(historical,historicalSnapshot,'old source snapshots remain immutable')
assert.deepEqual(await api.loadMoreBrainstorm('user','brand',nextBatch,db,async()=>{throw Error('must replay')}),continued)
const beforeOversize=rows.length
await assert.rejects(api.loadMoreBrainstorm('user','brand',{action:'loadMore',requestKey:'oversize-batch-000001'},db,async()=>({contentMatchRequestId:'oversize',creativeCandidates:[{...source('cre_oversize',91),sourceEvidence:{originalText:'x'.repeat(2*1024*1024)}}],contentLibraryGaps:[]})),(e:any)=>e.code==='library_evidence_too_large')
assert.equal(rows.length,beforeOversize,'a genuinely oversized new batch writes no feed/receipt')
console.log('PASS large history continues, immutable full timeline/text and identity, compact analysis, idempotency, per-batch limit')

const feedsBefore=rows.filter(r=>r.kind===contract.BRAINSTORM_FEED).length
const sourcesBefore=rows.filter(r=>r.kind==='BRAINSTORM_SOURCE').length
const indexId=rows.filter(r=>r.kind===contract.BRAINSTORM_FEED).at(-1).id
await api.loadMoreBrainstorm('user','brand',{action:'loadMore',requestKey:'reference-next-000001'},db,async()=>({contentMatchRequestId:'next',creativeCandidates:[source('cre_next_ref',91)],contentLibraryGaps:[]}))
assert.equal(rows.filter(r=>r.kind===contract.BRAINSTORM_FEED).length,feedsBefore,'continuation updates one lightweight index, no cumulative history copy')
assert.equal(rows.filter(r=>r.kind==='BRAINSTORM_SOURCE').length,sourcesBefore+1,'only the new source gets a snapshot')
assert.equal(rows.filter(r=>r.kind===contract.BRAINSTORM_FEED).at(-1).id,indexId)
const ref=rows.filter(r=>r.kind===contract.BRAINSTORM_FEED).at(-1).output.sources[0]
await assert.rejects(brainstormStorage.storedBrainstormSource(db,'another-brand',ref))
await assert.rejects(brainstormStorage.storedBrainstormSource(db,'brand',{...ref,sourceDigest:'b'.repeat(64)}))
await api.decideBrainstorm('user','brand',{action:'decide',sourceId:ref.inspirationCreativeId,sourceDigest:ref.sourceDigest,decision:'like',expectedVersion:0},db)
const referenceLiked:any=Object.values(knowledge.marketingSolution.publishingCalendar.months).flat()[0]
assert.deepEqual(referenceLiked.nativeSourceSnapshot.source.sourceEvidence.timeline,historicalSnapshot[0].sourceEvidence.timeline)
assert.equal(referenceLiked.nativeSourceSnapshot.source.sourceEvidence.originalText,historicalSnapshot[0].sourceEvidence.originalText)
const sourceRows=rows.filter(r=>r.kind==='BRAINSTORM_SOURCE').length
await brainstormStorage.storeBrainstormSources(db,'brand','user',[historicalSnapshot[0]])
assert.equal(rows.filter(r=>r.kind==='BRAINSTORM_SOURCE').length,sourceRows,'same source version saved only once')
beforeTransaction=async()=>{const row=rows.find(r=>r.id===indexId);row.version++}
await assert.rejects(api.loadMoreBrainstorm('user','brand',{action:'loadMore',requestKey:'reference-race-000001'},db,async()=>({contentMatchRequestId:'race',creativeCandidates:[source('cre_race_ref',91)],contentLibraryGaps:[]})),(e:any)=>e.code==='brainstorm_round_changed')
console.log('PASS source references: bounded writes, version dedup, exact like evidence, cross-brand/version isolation and concurrent index guard')

assert.equal(contract.relevantDefaultBrainstormSource({matchingPolicy:'fixed-keywords-v1',keywordTagIds:[]}),false)
assert.equal(contract.relevantDefaultBrainstormSource({matchingPolicy:'fixed-keywords-v1',keywordTagIds:['brand']}),true)
assert.equal(contract.relevantDefaultBrainstormSource({matchingPolicy:'fixed-keywords-v1',keywordTagIds:[]},'用户明确搜索'),true)
assert.equal(contract.relevantDefaultBrainstormSource({matchingPolicy:'fixed-keywords-v2',keywordTagIds:[]}),true)
console.log('PASS legacy generic-only default recommendations hidden; explicit search and new scoped results preserved')
rows.push({id:'legacy-generic-feed',brandId:'brand',kind:'BRAINSTORM_FEED',period:'sources',version:10000,createdAt:new Date(),input:{matchKeywords:''},output:{sources:[{...source('cre_generic_food',300),matchingPolicy:'fixed-keywords-v1',keywordTagIds:[]},{...source('cre_relevant_shoe',200),matchingPolicy:'fixed-keywords-v1',keywordTagIds:['shoe']}]}})
const legacyRowsBefore=JSON.stringify(rows)
const scopedListing=await api.listBrainstorm('user','brand',db,true)
assert.deepEqual(scopedListing.items.map((i:any)=>i.sourceId),['cre_relevant_shoe'])
assert.equal(JSON.stringify(rows),legacyRowsBefore,'read filter never rewrites or deletes history')
console.log('PASS stale generic-only recommendations removed before cursor/evidence loading, historical rows untouched')

rows.find(r=>r.id==='legacy-generic-feed').input.keywordPolicy='fixed-keywords-v1'
knowledge.marketingSolution.publishingCalendar.months={'2026-10':[{id:'old-auto-adaptation',status:'ai_pending_review',title:'Brand script adapted from unrelated food',inspirationCreativeId:'cre_old_food',source:source('cre_old_food',10)}]}
const oldCalendar=JSON.stringify(knowledge)
assert.deepEqual((await api.listBrainstorm('user','brand',db,true)).items.map((i:any)=>i.sourceId),['cre_relevant_shoe'])
assert.equal(JSON.stringify(knowledge),oldCalendar,'old calendar script/history is retained without becoming a new match')
console.log('PASS legacy unselected calendar cannot bypass current keyword scope')

// Selected/replicated originals remain discoverable without reusing edited scripts.
rows=[];knowledge={marketingSolution:{publishingCalendar:{months:{'2026-11':[]}}}};evidenceRevision='r1';evidenceTimeline=[{startSec:0,endSec:4,visualDescription:'Authoritative original scene'}]
const selectedRecord={id:'selected-one',title:'Selected version',source:source('cre_usage',91),creativeBrowserSelection:{policy:'creative-browser-v2',reason:'like'},planning:'User edited script',updatedAt:'2026-11-01T01:00:00Z'}
const copyRecord={...selectedRecord,id:'copy-one',title:'Copied version',replicationCopy:{at:'2026-11-02T01:00:00Z'},updatedAt:'2026-11-02T01:00:00Z'}
knowledge.marketingSolution.publishingCalendar.months['2026-11']=[selectedRecord,copyRecord,{...copyRecord,id:'copy-archived',status:'archived'},{...copyRecord,id:'copy-deleted',status:'deleted'}]
const usageBefore=JSON.stringify(knowledge)
listing=await api.refreshBrainstorm('user','brand',{action:'refresh',force:true,keywords:'闪身步',expectedKeywords:''},db,async(input:any)=>{
 assert(!input.excludeCreativeIds.includes('cre_usage'));return {contentMatchRequestId:'usage',creativeCandidates:[source('cre_usage',91)],contentLibraryGaps:[]}
})
assert.equal(listing.items.length,1);assert.equal(listing.items[0].savedCreativeId,undefined)
assert.equal(listing.items[0].brandUsage.status,'replicated');assert.deepEqual(listing.items[0].brandUsage.creatives.map((c:any)=>c.creativeId),['copy-one','selected-one'])
assert(listing.items[0].originalScript.includes('Authoritative original scene'));assert(!listing.items[0].originalScript.includes('User edited'))
assert.equal(JSON.stringify(knowledge),usageBefore)
const rowsBeforeContinue=JSON.stringify(rows),auditBeforeContinue=JSON.stringify(audits)
let continuedExisting=await api.continueBrainstorm('user','brand','copy-one','cre_usage',db)
assert.equal(continuedExisting.creative.creativeId,'copy-one');assert.equal(continuedExisting.workspace,null)
assert.equal(JSON.stringify(rows),rowsBeforeContinue);assert.equal(JSON.stringify(audits),auditBeforeContinue);assert.equal(JSON.stringify(knowledge),usageBefore)
write=false;assert.equal((await api.continueBrainstorm('user','brand','copy-one','cre_usage',db)).creative.creativeId,'copy-one');assert.equal((await api.listBrainstorm('user','brand',db)).items[0].brandUsage.status,'replicated');write=true
for(const [creativeId,sourceId] of [['copy-archived','cre_usage'],['copy-deleted','cre_usage'],['copy-one','cre_foreign'],['missing','cre_usage']])await assert.rejects(api.continueBrainstorm('user','brand',creativeId,sourceId,db),(e:any)=>e.code==='brainstorm_continuation_unavailable')
access=false;await assert.rejects(api.continueBrainstorm('user','brand','copy-one','cre_usage',db),(e:any)=>e.code==='brainstorm_access_denied');access=true
// A new copy is idempotent and the original records remain unchanged.
const again=await api.copyBrainstorm('user','brand',{action:'copy',sourceId:'cre_usage',requestKey:'usage-again-000001',scriptMode:'original'},db)
assert.equal((await api.copyBrainstorm('user','brand',{action:'copy',sourceId:'cre_usage',requestKey:'usage-again-000001',scriptMode:'original'},db)).creativeId,again.creativeId)
listing=await api.listBrainstorm('user','brand',db);assert.equal(listing.items.length,1);assert.equal(listing.items[0].brandUsage.count,3)
assert.equal(selectedRecord.planning,'User edited script');assert.equal(copyRecord.planning,'User edited script')
// Existing calendar sources not returned in this round may be found by scrolling.
knowledge.marketingSolution.publishingCalendar.months['2026-11'].push({...copyRecord,id:'copy-later',source:source('cre_later_usage',91)})
const nextUsage=await api.loadMoreBrainstorm('user','brand',{action:'loadMore',requestKey:'usage-more-0000001',tagId:'tag_food'},db,async(input:any)=>{assert(!input.excludeCreativeIds.includes('cre_later_usage'));assert(input.excludeCreativeIds.includes('cre_usage'));return {contentMatchRequestId:'usage-more',creativeCandidates:[source('cre_later_usage',91)],contentLibraryGaps:[]}})
assert.equal(nextUsage.items[0].brandUsage.status,'replicated')
assert.equal((await api.listBrainstorm('user','brand',db,true)).items.length,2)
// Status on an idempotent load-more replay is recomputed, not frozen in a receipt.
knowledge.marketingSolution.publishingCalendar.months['2026-11'].find((i:any)=>i.id==='copy-later').status='deleted'
assert.equal((await api.loadMoreBrainstorm('user','brand',{action:'loadMore',requestKey:'usage-more-0000001',tagId:'tag_food'},db)).items[0].brandUsage,undefined)
// Refreshing current originals never repins an edited copy to the new version.
evidenceRevision='r2';evidenceTimeline=[{startSec:0,endSec:4,visualDescription:'Updated original scene'}]
listing=await api.refreshBrainstorm('user','brand',{action:'refresh',force:true},db,async()=>({contentMatchRequestId:'usage-new-source',creativeCandidates:[{...source('cre_usage',91),sourceRevision:'r2'}],contentLibraryGaps:[]}))
assert.equal(listing.items[0].brandUsage.status,'replicated');assert(listing.items[0].originalScript.includes('Updated original scene'))
assert.equal(copyRecord.source.sourceRevision,'r1');assert.equal(copyRecord.planning,'User edited script')
assert.equal((await api.continueBrainstorm('user','brand','copy-one','cre_usage',db)).creative.creativeId,'copy-one')
await choose('cre_usage','dislike')
assert(!(await api.listBrainstorm('user','brand',db)).items.some((i:any)=>i.sourceId==='cre_usage'))
await assert.rejects(api.continueBrainstorm('user','brand','copy-one','cre_usage',db),(e:any)=>e.code==='brainstorm_continuation_unavailable')
assert.deepEqual(usage.brainstormUsage([{month:'2026-11',item:copyRecord}], 'cre_unknown',{input:{decision:'like'}}),{status:'selected',count:0,creatives:[]})
console.log('PASS selected/replicated discovery, source dedup, current original evidence, live statuses, continuing without writes, repeat-copy idempotency, dislikes, read-only and access isolation')

// A deferred source stays in history, but cannot leak into a different keyword search.
rows=[];knowledge={marketingSolution:{publishingCalendar:{months:{}}}};evidenceRevision='r1';evidenceTimeline=[]
await api.refreshBrainstorm('user','brand',{action:'refresh',keywords:'Food',expectedKeywords:''},db,async()=>({contentMatchRequestId:'food-round',creativeCandidates:[source('cre_food_deferred',91)],contentLibraryGaps:[]}))
await choose('cre_food_deferred','defer')
listing=await api.refreshBrainstorm('user','brand',{action:'refresh',keywords:'闪身步',expectedKeywords:'Food'},db,async()=>({contentMatchRequestId:'step-round',creativeCandidates:[source('cre_shanshen_only',91)],contentLibraryGaps:[]}))
assert.deepEqual(listing.items.map((i:any)=>i.sourceId),['cre_shanshen_only'])
assert(rows.some(r=>r.kind===contract.BRAINSTORM_DECISION&&r.period==='cre_food_deferred'&&r.input.decision==='defer'))
assert(rows.some(r=>r.kind===contract.BRAINSTORM_FEED&&r.input.matchKeywords==='Food'))
console.log('PASS keyword changes preserve deferred history without displaying unrelated old matches')

// Request-scoped searches never become a brand's default query or another tab's list.
rows=[];knowledge={marketingSolution:{publishingCalendar:{months:{}}}};evidenceRevision='r1';evidenceTimeline=[]
rows.push({id:'brand-default',brandId:'brand',kind:'BRAINSTORM_FEED',period:'sources',version:1,createdAt:new Date(),input:{matchKeywords:'',keywordPolicy:brainstormMatch.BRAINSTORM_KEYWORD_POLICY,brandKeywordRevision:1},output:{sources:[source('cre_default',91)]}})
rows.push({id:'legacy-search',brandId:'brand',kind:'BRAINSTORM_FEED',period:'sources',version:178,createdAt:new Date(),input:{matchKeywords:'闪身步'},output:{sources:[source('cre_legacy_search',91)]}})
const sessionA='11111111-1111-4111-8111-111111111111',sessionB='22222222-2222-4222-8222-222222222222'
const browse=(session:string|null,run:()=>Promise<any>,user='user')=>browseContext.withBrainstormBrowse(user,'brand',session,run)
const defaultsBefore=JSON.stringify(rows)
listing=await browse(null,()=>api.listBrainstorm('user','brand',db))
assert.equal(listing.matchKeywords,'');assert.deepEqual(listing.items.map((i:any)=>i.sourceId),['cre_default']);assert.equal(JSON.stringify(rows),defaultsBefore)
const found=await browse(sessionA,()=>api.refreshBrainstorm('user','brand',{action:'refresh',keywords:'闪身步',expectedKeywords:''},db,async()=>({contentMatchRequestId:'session-a',creativeCandidates:[source('cre_session_a',91)],contentLibraryGaps:[]})))
assert.equal(found.matchKeywords,'闪身步');assert(found.items[0].videoUrl.includes('browseSessionId='+sessionA));assert(found.items[0].thumbnailUrl.includes('browseSessionId='+sessionA))
assert.equal((await browse(null,()=>api.listBrainstorm('user','brand',db))).matchKeywords,'')
assert.deepEqual((await browse(sessionB,()=>api.listBrainstorm('user','brand',db))).items.map((i:any)=>i.sourceId),['cre_default'])
assert.deepEqual((await browse(sessionA,()=>api.listBrainstorm('other-user','brand',db),'other-user')).items.map((i:any)=>i.sourceId),['cre_default'])
await browse(sessionB,()=>api.refreshBrainstorm('user','brand',{action:'refresh',keywords:'Food',expectedKeywords:''},db,async()=>({contentMatchRequestId:'session-b',creativeCandidates:[source('cre_session_b',91)],contentLibraryGaps:[]})))
assert.equal((await browse(sessionA,()=>api.listBrainstorm('user','brand',db))).matchKeywords,'闪身步')
await browse(sessionA,()=>api.loadMoreBrainstorm('user','brand',{action:'loadMore',requestKey:'session-more-000001'},db,async(input:any)=>{assert.equal(input.brandTagContext.keywords,'闪身步');assert(input.excludeCreativeIds.includes('cre_session_a'));assert(!input.excludeCreativeIds.includes('cre_session_b'));return {contentMatchRequestId:'session-a-more',creativeCandidates:[source('cre_session_a_more',91)],contentLibraryGaps:[]}}))
assert.equal((await browse(sessionB,()=>api.listBrainstorm('user','brand',db))).items.length,1)
assert.equal((await browse(sessionA,()=>api.brainstormVideo('user','brand','cre_session_a',undefined,db))).status,200)
await assert.rejects(browse(sessionB,()=>api.brainstormVideo('user','brand','cre_session_a',undefined,db)),(e:any)=>e.code==='brainstorm_source_not_found')
assert.equal((await browse(sessionA,()=>api.favoriteCandidates('user','brand',{sourceId:'cre_session_a'},db)))[0].idea.sourceId,'cre_session_a')
const scopedCopy=await browse(sessionA,()=>api.copyBrainstorm('user','brand',{action:'copy',sourceId:'cre_session_a',requestKey:'session-copy-000001'},db));assert(scopedCopy.creativeId)
assert.equal((await browse(sessionA,()=>api.listBrainstorm('user','brand',db))).items[0].brandUsage.status,'replicated')
await assert.rejects(browse(sessionB,()=>api.copyBrainstorm('user','brand',{action:'copy',sourceId:'cre_session_a',requestKey:'session-copy-000002'},db)),(e:any)=>e.code==='brainstorm_source_not_found')
await browse(null,()=>api.refreshBrainstorm('user','brand',{action:'refresh',force:true,keywords:'',expectedKeywords:''},db,async(input:any)=>{assert.equal(input.brandTagContext.keywords,'');return {contentMatchRequestId:'default-reset',creativeCandidates:[source('cre_default_updated',91)],contentLibraryGaps:[]}}))
const latestDefault=rows.filter(r=>r.kind==='BRAINSTORM_FEED'&&r.period==='sources').at(-1)
assert.equal(latestDefault.version,179);assert.equal(latestDefault.input.matchKeywords,'');assert.equal(rows.find(r=>r.id==='legacy-search').input.matchKeywords,'闪身步')
assert.equal((await browse(sessionA,()=>api.listBrainstorm('user','brand',db))).matchKeywords,'闪身步')
await assert.rejects(browse(null,()=>api.refreshBrainstorm('user','brand',{action:'refresh',keywords:'must-not-persist',expectedKeywords:''},db)),(e:any)=>e.code==='brainstorm_search_session_required')
assert.throws(()=>browseContext.withBrainstormBrowse('user','brand','invalid',()=>null),(e:any)=>e.code==='invalid_browse_session')
console.log('PASS transient searches: blank default, immutable legacy history, tab/user isolation, scoped pagination/media/favorites/copies, usage and monotonic default revision')

const originalEvidence=clients.fetchCreativeSourceEvidence
clients.fetchCreativeSourceEvidence=async(id:string,projection?:string)=>id==='cre_manual_text'?{creativeId:id,sourceRevision:'r1',sourceDigest:'a'.repeat(64),originalVideoUrl:null,scriptKind:'copy',scriptContent:projection?undefined:{kind:'post'},sourceEvidence:{originalText:'Shared text script'},timeline:[],tags:[]}:originalEvidence(id,projection)
const manualSource={...source('cre_manual_text',0),sourceType:'manual-library',matchingPolicy:'manual-library-v1',matchScore:null,sourceVideo:{title:'Manual text'},scriptContent:{kind:'post',originalText:'Shared text script'},sourceEvidence:{originalText:'Shared text script',timeline:[]}}
const [manualReference]=await brainstormStorage.storeBrainstormSources(db,'brand','user',[manualSource])
rows.push({id:libraryImports.libraryImportId('brand','cre_manual_text'),brandId:'brand',kind:libraryImports.LIBRARY_IMPORT,period:'cre_manual_text',status:'SAVED',createdAt:new Date(),output:{source:manualReference}})
for(const scope of [null,sessionA,sessionB]){
 const manualBrowse=await browse(scope,()=>api.listBrainstorm('user','brand',db))
 assert.equal(manualBrowse.items[0].sourceId,'cre_manual_text');assert.equal(manualBrowse.items[0].videoStatus,'not_provided');assert.equal(manualBrowse.items[0].originalScript,'Shared text script');assert.equal(manualBrowse.items[0].matchScore,null)
}
const favoriteManual=(await api.favoriteCandidates('user','brand',{sourceId:'cre_manual_text'},db))[0]
assert.equal(favoriteManual.idea.sourceType,'manual-library')
const manualCopy=await api.copyBrainstorm('user','brand',{action:'copy',sourceId:'cre_manual_text',requestKey:'manual-copy-000001'},db)
assert.equal(manualCopy.current.planning,'Shared text script');assert.equal(manualCopy.current.contentType,'图文')
const afterCopyBrowse=await browse(null,()=>api.listBrainstorm('user','brand',db))
assert.equal(afterCopyBrowse.items.filter((i:any)=>i.sourceId==='cre_manual_text').length,1);assert.equal(afterCopyBrowse.items[0].brandUsage.status,'replicated')
const legacyClient=await browseContext.withBrainstormBrowse('user','brand',null,()=>api.listBrainstorm('user','brand',db),false)
assert(!legacyClient.items.some((i:any)=>i.sourceType==='manual-library'),'old clients never receive unsupported null-score manual entries')
console.log('PASS shared manual text sources survive default/transient matching, sort first, dedup, favorite and copy without match scores')
await browse(null,()=>api.loadMoreBrainstorm('user','brand',{action:'loadMore',requestKey:'manual-more-000001'},db,async(input:any)=>{
 assert(input.excludeCreativeIds.includes('cre_manual_text'),'automatic continuation excludes existing manual imports')
 return {contentMatchRequestId:'manual-more',creativeCandidates:[source('cre_more_after_manual',90)],contentLibraryGaps:[]}
}))

const filters=discoveryModule.exports.browseFilters(new URLSearchParams('sort=created_desc&usage=unreplicated'))
const freshId='cre_brand_discovery', freshRow={id:freshId,matchScore:220,matchingPolicy:'fixed-keywords-v2',keywordTagIds:[],reason:'BBQ',labels:['hot']}
const discoveryRequests:any[]=[]
clients.fetchBrowseDiscovery=async(input:any)=>{
 discoveryRequests.push(input)
 const replicated=input.replicatedIds?.includes(freshId)
 return {items:(!input.onlyId||input.onlyId===freshId)&&!input.excludedIds?.includes(freshId)
   &&(input.filters?.usage==='replicated'?replicated:input.filters?.usage==='unreplicated'?!replicated:true)?[freshRow]:[],
   hasMore:false,platforms:['tiktok'],scriptTypes:[],brandTags:{tags:[]}}
}
const openDiscovery=(usage=filters.usage)=>browse(null,()=>api.listBrainstorm('user','brand',db,true,undefined,true,{...filters,usage}))
const feedCount=rows.length
write=false
const fresh=await openDiscovery()
assert.equal(fresh.canDecide,false);assert.equal(fresh.items[0].sourceId,freshId);assert.deepEqual(fresh.items[0].curationLabels,['hot'])
assert.equal(feedCount,rows.length,'discovery reads never write saved recommendations')
assert(!discoveryRequests[0].knownIds.includes(freshId))
write=true
const freshFavorite=await browse(null,()=>api.favoriteCandidates('user','brand',{sourceId:freshId},db))
assert.equal(freshFavorite[0].idea.sourceId,freshId)
await assert.rejects(browse(null,()=>api.copyBrainstorm('user','brand',{action:'copy',requestKey:'discovery-copy-conflict',sourceId:freshId,sourceDigest:'c'.repeat(64)},db)),/creative_source_changed/)
await browse(null,()=>api.copyBrainstorm('user','brand',{action:'copy',requestKey:'discovery-copy-00001',sourceId:freshId,sourceDigest:'a'.repeat(64)},db))
assert.equal((await openDiscovery()).items.length,0)
assert.equal((await openDiscovery('replicated')).items[0].brandUsage.status,'replicated')
console.log('PASS read-only live discovery, exact-brand source resolution, copy pins and replication filters')
const time=1796000000000
clients.fetchBrowseDiscovery=async(input:any)=>{
 if(input.after){assert.equal(input.after,freshId);assert.equal(input.afterTime,time)}
 return {items:input.after?[]:[{...freshRow,time}],hasMore:!input.after,platforms:[],scriptTypes:[],brandTags:{tags:[]}}
}
const firstPage=await openDiscovery('all')
const nextPage=(usage:string)=>browse(null,()=>api.listBrainstorm('user','brand',db,true,firstPage.nextCursor,true,{...filters,usage}))
assert.equal((await nextPage('all')).hasMore,false)
await assert.rejects(nextPage('replicated'),/brainstorm_cursor_changed/)

let interview:'missing'|'saved'|'unknown'|'indeterminate'='missing',interviewReads=0
db.brandPlanInterview={findFirst:async(args:any)=>{
 assert.deepEqual(args,{where:{brandId:'brand'},select:{id:true}})
 interviewReads++
 if(interview==='unknown')throw Error('temporary_store_failure')
 if(interview==='indeterminate')return undefined
 return interview==='saved'?{id:'interview'}:null
}}
const catalogId='cre_public_catalog',catalogRow={id:catalogId,matchScore:null,matchingPolicy:'catalog-browse-v1',time,keywordTagIds:[],reason:'',labels:['hot']}
const category={id:'tax_noodles',labelZh:'面食',labelEn:'Noodles',tags:[{id:'tag_breakfast',label:'早餐'}]}
const scopedFilters={...filters,categoryId:category.id}
clients.fetchBrowseDiscovery=async(input:any)=>{
 discoveryRequests.push(input)
 if(input.browseMode==='catalog'){
  assert.deepEqual(input.brandTagContext,{brandId:'brand'});assert.deepEqual(input.knownIds,[])
  return {items:input.after||input.onlyId&&input.onlyId!==catalogId?[]:[catalogRow],hasMore:!input.after&&!input.onlyId,platforms:['tiktok'],scriptTypes:[],catalogCategories:[category]}
 }
 return {items:[],hasMore:false,platforms:[],scriptTypes:[],brandTags:{tags:[]}}
}
const catalogPage=(cursor?:string,capable=true)=>browse(null,()=>api.listBrainstorm('user','brand',db,true,cursor,true,scopedFilters,capable))
const existingRows=rows.length
write=false
const catalog=await catalogPage()
assert.equal(catalog.browseMode,'catalog');assert.deepEqual(catalog.catalogCategories,[category])
assert.equal(catalog.canDecide,false);assert.equal(catalog.canSearchLibrary,false)
assert.equal(catalog.items[0].sourceId,catalogId);assert.equal(catalog.items[0].matchScore,null)
assert.equal(rows.length,existingRows)
assert.equal(discoveryRequests.at(-1).filters.categoryId,category.id)
assert.equal((await catalogPage(catalog.nextCursor)).hasMore,false)
assert.equal(discoveryRequests.at(-1).afterTime,time)
assert.equal((await catalogPage(undefined,false)).browseMode,undefined);assert.equal(discoveryRequests.at(-1).browseMode,undefined)
const candidate=await browse(null,()=>api.favoriteCandidates('user','brand',{sourceId:catalogId},db))
assert.equal(candidate[0].idea.matchScore,null)
await assert.rejects(browse(null,()=>api.copyBrainstorm('user','brand',{action:'copy',requestKey:'catalog-denied-001',sourceId:catalogId,sourceDigest:'a'.repeat(64)},db)),/brainstorm_access_denied|creative_edit_forbidden/)
const beforeUnauthorized=interviewReads
access=false
await assert.rejects(catalogPage(),/brainstorm_access_denied/)
assert.equal(interviewReads,beforeUnauthorized,'authorization precedes interview lookup')
access=true;write=true
for(const [state,mode] of [['saved','personalized'],['unknown','unknown'],['indeterminate','unknown']] as const){
 interview=state
 const scoped=await catalogPage()
 assert.equal(scoped.browseMode,mode)
 assert.equal(scoped.catalogCategories,undefined)
 assert.equal(discoveryRequests.at(-1).browseMode,undefined)
}
console.log('PASS empty interview catalog with canonical absence only; authorized read and existing write/library grants; unknown, saved and legacy keep personalized; stable category cursor')

interview='saved'
let paid=false
db.brandSubscription={findFirst:async()=>paid?{id:'paid',paidAt:new Date()}:null}
assert.equal((await catalogPage()).browseMode,'catalog','trial with an existing interview can browse all')
paid=true
assert.equal((await catalogPage()).browseMode,'personalized','subscribed defaults to brand suggestions')
const full=await browse(null,()=>api.listBrainstorm('user','brand',db,true,undefined,true,{...scopedFilters,scope:'all'},true))
assert.equal(full.browseMode,'catalog','subscribed may choose the full approved catalog')
assert.equal(full.items[0].sourceId,catalogId)
const rank=await browse(null,()=>api.listBrainstorm('user','brand',db,true,undefined,true,{...filters,scope:'recommended',sort:'recommended'},true))
assert.equal(rank.browseMode,'personalized')
assert.equal(discoveryRequests.at(-1).brandTagContext.industry,'bakery','Google Maps category is temporary matching context')
assert.deepEqual(discoveryModule.exports.browseFilters(new URLSearchParams('scope=all&sort=created_desc')).scope,'all')
console.log('PASS trial defaults to all; subscribed defaults to matched with all accessible; place category used only when primary category unavailable')
