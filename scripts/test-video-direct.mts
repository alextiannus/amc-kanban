import assert from 'node:assert/strict'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createVideoAssistant, projectRevision } from '../src/lib/video-assistant/core'
import { registerPersonalVideoSubmission } from '../src/lib/video-assistant/tools'

const actor = {userId:'owner', authVersion:1, credentialId:'key1'}
const draft:any = {id:'p1', brandId:'b1', createdBy:'owner', status:'draft', progress:{stage:'ready_to_submit',shots:{queued:0}}, shots:[]}
const baseQuote:any = {confirmation:{id:'estimate-a', estimatedAmount:null, currency:'USD', expiresAt:'2026-12-05T00:00:00Z'},
  amcCredit:{amount:300,unit:'AMC Credit',chargePolicy:'reserve_settle_release'},breakdown:{generationMode:'timeline',
    generation:{profileId:'current',modelName:'S2.5',configured:true},items:[{profileId:'current',amount:null,pricingConfigured:false}],
    pricingConfigured:false,total:null}}
let quote=baseQuote, dispatches=0, assemblies=0, valid=true, denyWrite=false, lost=false, changed=false
const rows=new Map<string,any>()
const service=createVideoAssistant({
  origin:'https://amc.example',now:()=>Date.parse('2026-12-04T00:00Z'),
  authorize:async(a,b,permission)=>{if(a.userId!=='owner'||b!=='b1'||denyWrite&&permission.endsWith('generate')) throw Object.assign(Error('denied'),{status:403})},
  assertPersonalCredential:async a=>{if(!valid||a.credentialId!=='key1') throw Object.assign(Error('video_personal_credential_required'),{status:401})},
  content:async(_a,_m,path,body)=>{
    if(path.endsWith('/estimate')){if(changed) draft.scriptVersion='modified during estimate';return structuredClone(quote)}
    if(path.endsWith('/assemble')){assemblies++;assert.deepEqual(body,{brandId:'b1',backgroundMusicMode:'off'});return {id:'assembly-1',status:'queued'}}
    if(!path.endsWith('/generate'))return structuredClone(draft)
    dispatches++
    if(lost)throw Error('network interrupted after request')
    assert.deepEqual(body,{brandId:'b1',confirmationId:'estimate-a'})
    return {...structuredClone(draft),status:'processing',progress:{stage:'video_generation',shots:{queued:1}},
      segments:[{job:{id:'job-1',status:'submitted',providerTaskId:'seedance-task-1',secret:'do-not-return'}}]}
  },
  reserve:async(key,fingerprint,value)=>{
    const prior=rows.get(key)
    if(prior){if(prior.fingerprint!==fingerprint)throw Error('conflict');return {...prior,created:false}}
    const row={id:key, value, fingerprint};rows.set(key,row);return {...row,created:true}
  },
  get:async id=>rows.get(id),lookup:async key=>rows.get(key),save:async(id,value)=>{rows.get(id).value=value},
})
const server = new McpServer({name:'personal-test',version:'1'})
registerPersonalVideoSubmission(server,async()=>actor,service)
const client=new Client({name:'cli-test',version:'1'}),[a,b]=InMemoryTransport.createLinkedPair()
await server.connect(b);await client.connect(a)
try {
  const input=()=>({brandId:'b1',projectId:'p1',expectedRevision:projectRevision(draft),maxAmcCredits:300,allowUnknownSupplierEstimate:true as const})
  const submit=(requestKey:string,opts:object={})=>client.callTool({name:'video_submit_generation',arguments:{...input(),requestKey,...opts}}) as Promise<any>
  const rejects=async(code:string,key:string,opts:object={})=>{const r=await submit(key,opts);assert.equal(r.isError,true);assert.equal(r.structuredContent.error,code)}
  await rejects('video_provider_estimate_ack_required','test-no-consent',{allowUnknownSupplierEstimate:undefined})
  await rejects('video_credit_limit_exceeded','test-no-credits',{maxAmcCredits:299})
  await rejects('video_revision_conflict','test-old-revision',{expectedRevision:'a'.repeat(64)})
  assert.equal((await submit('test-smuggled',{confirmationId:'client-approval'})).isError,true)
  valid=false;await rejects('video_personal_credential_required','test-no-credential');valid=true
  denyWrite=true;assert.equal((await submit('test-no-write')).isError,true);denyWrite=false
  quote={...baseQuote,breakdown:{...baseQuote.breakdown,generation:{...baseQuote.breakdown.generation,modelName:'not-that-model'},pricingConfigured:true},confirmation:{...baseQuote.confirmation,estimatedAmount:3}}
  await rejects('video_direct_model_unavailable','test-other-model')
  quote={...quote,breakdown:{...quote.breakdown,generation:baseQuote.breakdown.generation}}
  await rejects('video_supplier_limit_exceeded','test-priced-over',{supplierLimit:{amount:2,currency:'USD'}})
  await rejects('video_supplier_limit_exceeded','test-priced-currency',{supplierLimit:{amount:3,currency:'SGD'}})
  quote=baseQuote
  changed=true;await rejects('video_revision_conflict','test-racing-edit');changed=false
  assert.equal(dispatches,0)
  const {approvalId}=await service.call(actor,'video_request_generation',{...input(),requestKey:'browser-prepare'})
  await Promise.all([submit('test-dispatch-1'),submit('test-dispatch-2'),service.confirm(actor,approvalId,true)])
  assert.equal(dispatches,1,'same revision submits once across CLI keys and browser')
  const response=await submit('test-dispatch-3')
  assert.equal(response.structuredContent.state,'submitted')
  assert.deepEqual(response.structuredContent.result.renderJobs,[{id:'job-1',status:'submitted',providerTaskId:'seedance-task-1'}])
  assert.equal(JSON.stringify(response).includes('do-not-return'),false)
  draft.scriptVersion='new revision with uncertain response';lost=true
  const uncertain=await submit('test-ambiguous-1')
  assert.equal(uncertain.structuredContent.state,'reconciliation_required')
  assert.equal((await submit('test-ambiguous-2')).structuredContent.state,'reconciliation_required')
  assert.equal(dispatches,2,'unknown response must not resubmit, even with a new key')
  const assemble=(requestKey:string)=>client.callTool({name:'video_assemble_without_music',arguments:{
    brandId:'b1',projectId:'p1',expectedRevision:projectRevision(draft),requestKey}}) as Promise<any>
  assert.equal((await assemble('no-completed-render')).structuredContent?.error,'video_music_recovery_not_available')
  draft.status='failed';draft.progress={stage:'failed',shots:{total:1,completed:1,queued:0,active:0,failed:0}}
  draft.lastError={code:'OTHER'}
  assert.equal((await assemble('non-music-error')).structuredContent?.error,'video_music_recovery_not_available')
  draft.lastError={code:'BACKGROUND_MUSIC_BALANCE'}
  const recover=await Promise.all([assemble('music-recovery-1'),assemble('music-recovery-2')])
  assert.equal(assemblies,1)
  assert(recover.some(r=>r.structuredContent?.assemblyId==='assembly-1'))
  assert.equal((await assemble('music-recovery-replay')).structuredContent?.assemblyId,'assembly-1')
  assert.equal(dispatches,2,'assembly must not call video generation')
  console.log('PASS explicit Personal MCP render: existing permissions, owner, revision, cost caps and unknown cost, shared browser/CLI dedup, uncertainty and genuine provider receipt projection')
}finally{await client.close();await server.close()}
