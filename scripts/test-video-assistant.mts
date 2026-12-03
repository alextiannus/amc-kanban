import assert from 'node:assert/strict'
import {createVideoAssistant, projectRevision} from '../src/lib/video-assistant/core.ts'
const rows=new Map<string,any>();let counter=0,calls:any[]=[],denied=false,lose=false
const confirmation={id:'cost1',estimatedAmount:1.2,currency:'USD',expiresAt:'2026-11-09T00:15:00Z'}
const amcCredit={amount:300,unit:'AMC Credit',chargePolicy:'reserve_settle_release'}
const pricedQuote={confirmation,breakdown:{pricingConfigured:true},amcCredit}
let quote:any=pricedQuote
const draft:any={id:'p1',brandId:'b1',createdBy:'u1',title:'新品',status:'draft',libraryState:'draft',objective:'新品短片',referenceAssetIds:['a1'],audioSettings:{nativeAudioEnabled:true},shots:[{shotId:'s1',prompt:'菜品特写',durationSec:15}],input:{productionOptions:{voiceMode:'model',subtitlesEnabled:true}}}
const deps:any={now:()=>Date.parse('2026-11-09T00:00:00Z'),origin:'https://amc.example',authorize:async()=>{if(denied)throw Error('denied')},
 reserve:async(key:string,fingerprint:string,value:any)=>{const old=[...rows.values()].find(r=>r.key===key);if(old){assert.equal(old.fingerprint,fingerprint);return {...old,created:false}}const row={id:'r'+(++counter),key,fingerprint,value};rows.set(row.id,row);return {...row,created:true}},
 lookup:async(key:string)=>[...rows.values()].find(r=>r.key===key),get:async(id:string)=>rows.get(id),save:async(id:string,value:any)=>{rows.get(id).value=value},
 content:async(_actor:any,method:string,path:string,body:any)=>{calls.push({method,path,body});if(path.endsWith('/estimate'))return structuredClone(quote);if(path.endsWith('/generate')){if(lose)throw Error('lost');draft.status='processing';return structuredClone(draft)}if(path.endsWith('/confirm')){draft.libraryState='completed';return {ok:true,assetId:'final1'}}if(path.includes('/download'))return {url:'https://media.example/final.mp4'};return structuredClone(draft)}}
const service=createVideoAssistant(deps),actor={userId:'u1'},scope={brandId:'b1',projectId:'p1'}
const created=await service.call(actor,'video_create_draft',{brandId:'b1',requestKey:'create-001',prompt:'新品短片',assetIds:['a1'],language:'zh',platform:'tiktok',durationSec:15,aspectRatio:'9:16'})
assert.equal(created.projectId,'p1')
const n=calls.length;await service.call(actor,'video_create_draft',{brandId:'b1',requestKey:'create-001',prompt:'新品短片',assetIds:['a1'],language:'zh',platform:'tiktok',durationSec:15,aspectRatio:'9:16'});assert.equal(calls.length,n)
const approval=await service.call(actor,'video_request_generation',{...scope,requestKey:'render-001',expectedRevision:projectRevision(draft)})
assert.equal(approval.state,'awaiting_input');assert.equal(calls.filter(c=>c.path.endsWith('/generate')).length,0)
const id=approval.approvalId
await assert.rejects(()=>service.confirm({userId:'other'},id),/not_found/)
draft.shots[0].prompt='人工已修改';await assert.rejects(()=>service.confirm(actor,id),/revision_conflict/)
draft.shots[0].prompt='菜品特写'
const approval2=await service.call(actor,'video_request_generation',{...scope,requestKey:'render-002',expectedRevision:projectRevision(draft)})
await Promise.all([service.confirm(actor,approval2.approvalId),service.confirm(actor,approval2.approvalId)])
assert.equal(calls.filter(c=>c.path.endsWith('/generate')).length,1)
assert.equal((await service.call(actor,'video_get_project',scope)).status,'processing')
const approval3=await service.call(actor,'video_request_generation',{...scope,requestKey:'render-003',expectedRevision:projectRevision(draft)})
lose=true;const unknown=await service.confirm(actor,approval3.approvalId);assert.equal(unknown.state,'reconciliation_required');const before=calls.length;await service.confirm(actor,approval3.approvalId);assert.equal(calls.length,before+1,'only re-read project, never resubmit uncertain generation')
await assert.rejects(()=>service.call(actor,'video_get_output',scope),/review_required/)
draft.status='complete';draft.assemblyJob={id:'assembly1',status:'completed',outputs:[{id:'media1',mimeType:'video/mp4',url:'https://media.example/preview.mp4'}]}
const review=await service.call(actor,'video_request_review',{...scope,requestKey:'review-001',expectedRevision:projectRevision(draft)})
await service.confirm(actor,review.approvalId)
assert.equal((await service.call(actor,'video_get_output',scope)).outputs[0].download.url,'https://amc.example/api/video-assistant/output?brandId=b1&projectId=p1&mediaId=media1')
denied=true;await assert.rejects(()=>service.call(actor,'video_get_project',scope),/denied/)
console.log('PASS shared video closure: durable replay, human confirmation, changed revision, owner isolation, concurrent submit, uncertain result, real progress, final review/download, revocation')

denied=false; lose=false
const missingQuote = {
  confirmation: {...confirmation, estimatedAmount:null},
  breakdown:{pricingConfigured:false, total:null, generationMode:'timeline',
    generation:{configured:true,modelName:'S2.5',profileId:'configured-seedance'},
    items:[{pricingConfigured:false,amount:null,profileId:'configured-seedance'}]},
  amcCredit,
}
const request=(requestKey:string)=>service.call(actor,'video_request_generation',{...scope,requestKey,expectedRevision:projectRevision(draft)})
const countGenerate=()=>calls.filter(c=>c.path.endsWith('/generate')).length
const beforeMissing=countGenerate()
quote=missingQuote
const fallback=await request('missing-estimate-valid')
assert.equal(fallback.state,'awaiting_input')
assert.equal(fallback.estimate.estimatedAmount,null)
assert.equal(fallback.estimate.providerEstimateUnavailable,true)
assert.equal(fallback.estimate.amcCredit.amount,300)
const preview=await service.preview(actor,fallback.approvalId)
assert.equal(preview.estimate.estimatedAmount,null)
assert.equal(preview.estimate.providerEstimateUnavailable,true)
assert.equal(countGenerate(),beforeMissing,'MCP and preview never submit anything')
await assert.rejects(()=>service.confirm(actor,fallback.approvalId),/video_provider_estimate_ack_required/)
await assert.rejects(()=>service.confirm({userId:'other'},fallback.approvalId,true),/not_found/)
assert.equal(countGenerate(),beforeMissing,'no fallback execution without signed-in owner acknowledgement')
draft.shots[0].prompt='changed after fallback quote'
await assert.rejects(()=>service.confirm(actor,fallback.approvalId,true),/revision_conflict/)
draft.shots[0].prompt='菜品特写'
const freshFallback=await request('missing-estimate-after-edit')
await Promise.all([service.confirm(actor,freshFallback.approvalId,true),service.confirm(actor,freshFallback.approvalId,true)])
assert.equal(countGenerate(),beforeMissing+1)
assert.equal(calls.filter(c=>c.path.endsWith('/generate')).at(-1).body.confirmationId,confirmation.id)
for (const [idx,bad] of [
  {...missingQuote,confirmation:{...missingQuote.confirmation, expiresAt:'2026-11-08T00:00:00Z'}},
  {...missingQuote,confirmation:{...missingQuote.confirmation,id:null}},
  {...missingQuote,confirmation:{...missingQuote.confirmation,estimatedAmount:0}},
  {...missingQuote,breakdown:{...missingQuote.breakdown,generationMode:'per_shot'}},
  {...missingQuote,breakdown:{...missingQuote.breakdown,pricingContract:'qianfan-token-estimate@1'}},
  {...missingQuote,breakdown:{...missingQuote.breakdown,generation:{...missingQuote.breakdown.generation,modelName:'other-model'}}},
  {...missingQuote,breakdown:{...missingQuote.breakdown,items:[{pricingConfigured:false,amount:null,profileId:'another-profile'}]}},
].entries()){
  quote=bad
  await assert.rejects(()=>request('reject-bad-quote-'+idx),/video_pricing_unavailable/)
}
quote={...missingQuote,amcCredit:{...amcCredit,amount:undefined}}
await assert.rejects(()=>request('missing-amc-credit'),/video_credit_estimate_unavailable/)
assert.equal(countGenerate(),beforeMissing+1)
console.log('PASS optional Seedance supplier quote: null, explicit acknowledgement, revision/ownership, existing Content confirmation, duplicate suppression, reject inconsistent receipts')
