import { growthPlanningRequest, type PlanningActor } from '@/lib/growthPlanning'

const isLocal = process.env.NODE_ENV !== 'production' && process.env.RENDER !== 'true'

export async function contentLibraryRequest(action:'search'|'library-source'|'calendar-match'|'calendar-pins',input:unknown):Promise<any>{
  const base=process.env.AMC_CONTENT_SERVICE_URL?.replace(/\/$/,'')||(isLocal?'http://localhost:4010':'')
  if(!base)throw Object.assign(new Error('content_library_unavailable'),{code:'content_library_unavailable',status:503})
  const token=process.env.AMC_CONTENT_SERVICE_TOKEN?.trim()||(isLocal?'local-service-token':'')
  const response=await fetch(`${base}/v1/content-library/${action}`,{method:'POST',cache:'no-store',signal:AbortSignal.timeout(action==='calendar-match'?180000:20000),headers:{'content-type':'application/json',...(token?{authorization:`Bearer ${token}`}:{})},body:JSON.stringify(input)})
  if(!response.ok){await response.body?.cancel();throw Object.assign(new Error('library_source_unavailable'),{code:response.status===404||response.status===409?'library_source_unavailable':'content_library_unavailable',status:[404,409].includes(response.status)?response.status:503})}
  return response.json()
}

export async function fetchPromotionStrategyMarketCalendar(input: {
  markets?: string[]
  year?: string | number
  merchantCategory?: string
}, actor: PlanningActor) {
  const params = new URLSearchParams()
  for (const market of input.markets || []) params.append('market', market)
  if (input.year) params.set('year', String(input.year))
  if (input.merchantCategory) params.set('merchantCategory', input.merchantCategory)
  return growthPlanningRequest<{
    ok?: boolean
    error?: string
    events?: Array<Record<string, unknown>>
    contentLibraryGaps?: Array<Record<string, unknown>>
  }>(`/v1/market-calendar?${params.toString()}`, { method: 'GET' }, actor)
}

export async function matchPromotionStrategyCreativeCandidates(input: unknown) {
  const baseUrl = process.env.AMC_CONTENT_SERVICE_URL?.replace(/\/$/, '') || (isLocal ? 'http://localhost:4010' : '')
  if (!baseUrl) throw new Error('amc_content_service_not_configured')
  const token = process.env.AMC_CONTENT_SERVICE_TOKEN?.trim() || (isLocal ? 'local-service-token' : '')
  const response = await fetch(`${baseUrl}/v1/content-library/match-promotion-point-creatives`, {
    signal: AbortSignal.timeout(45000),
    method: 'POST',
    cache: 'no-store',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(input),
  })
  const data = await response.json().catch(() => ({})) as { error?: string }
  if (!response.ok) throw new Error(data.error || `promotion_strategy_creative_match_failed:${response.status}`)
  return data as {
    brandTags?:{policy:string;tags:BrandMatchingTag[]}
    contentMatchRequestId: string
    libraryVersions: Record<string, unknown>
    creativeCandidates: Array<Record<string, unknown>>
    contentLibraryGaps: Array<Record<string, unknown>>
    candidateAssetNeeds: Array<Record<string, unknown>>
    candidateStoreVisitNeeds: Array<Record<string, unknown>>
    candidateMaterialPrintNeeds: Array<Record<string, unknown>>
  }
}

export async function matchPromotionStrategyCreativeBatch(input: unknown) {
  const baseUrl = process.env.AMC_CONTENT_SERVICE_URL?.replace(/\/$/, '') || (isLocal ? 'http://localhost:4010' : '')
  if (!baseUrl) throw new Error('amc_content_service_not_configured')
  const token = process.env.AMC_CONTENT_SERVICE_TOKEN?.trim() || (isLocal ? 'local-service-token' : '')
  const response = await fetch(`${baseUrl}/v1/content-library/match-promotion-point-creative-batch`, {
    method: 'POST',
    cache: 'no-store',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(input),
  })
  const data = await response.json().catch(() => ({})) as { error?: string }
  if (!response.ok) throw new Error(data.error || `promotion_strategy_creative_batch_failed:${response.status}`)
  return data as {
    contentMatchRequestId: string
    libraryVersions: Record<string, unknown>
    matches: Array<Record<string, unknown>>
    creativeCandidates: Array<Record<string, unknown>>
    contentLibraryGaps: Array<Record<string, unknown>>
    candidateAssetNeeds: Array<Record<string, unknown>>
    candidateStoreVisitNeeds: Array<Record<string, unknown>>
    candidateMaterialPrintNeeds: Array<Record<string, unknown>>
  }
}

export async function fetchCreativeSourceEvidence(creativeId:string,projection?:'browse'|'media') {
  const baseUrl=process.env.AMC_CONTENT_SERVICE_URL?.replace(/\/$/,'') || (isLocal?'http://localhost:4010':'')
  if(!baseUrl)throw new Error('amc_content_service_not_configured')
  const token=process.env.AMC_CONTENT_SERVICE_TOKEN?.trim() || (isLocal?'local-service-token':'')
  const response=await fetch(`${baseUrl}/v1/content-library/source-evidence`,{method:'POST',cache:'no-store',signal:AbortSignal.timeout(15000),headers:{'content-type':'application/json',...(token?{authorization:`Bearer ${token}`}:{})},body:JSON.stringify({creativeId,...(projection?{projection}:{})})})
  if(!response.ok){await response.body?.cancel();throw new Error(response.status===413?'library_evidence_too_large':response.status===404?'original_evidence_not_found':'original_evidence_unavailable')}
  const configured=Number(process.env.AMC_SOURCE_EVIDENCE_MAX_BYTES)
  const limit=Number.isSafeInteger(configured)&&configured>0&&configured<=64*1024*1024?configured:8*1024*1024
  if(Number(response.headers.get('content-length'))>limit){await response.body?.cancel();throw new Error('library_evidence_too_large')}
  if(!response.body)throw new Error('original_evidence_unavailable')
  const reader=response.body.getReader(),chunks:Uint8Array[]=[]
  let size=0
  try {
    while(true){
      const {done,value}=await reader.read()
      if(done)break
      size+=value.byteLength
      if(size>limit){await reader.cancel();throw new Error('library_evidence_too_large')}
      chunks.push(value)
    }
  } finally {reader.releaseLock()}
  return JSON.parse(Buffer.concat(chunks,size).toString('utf8'))
}

export async function fetchCreativeSourceThumbnail(raw:{creativeId:string;sourceRevision:string;sourceDigest:string},signal?:AbortSignal){
 const baseUrl=process.env.AMC_CONTENT_SERVICE_URL?.replace(/\/$/,'')||(isLocal?'http://localhost:4010':'')
 if(!baseUrl)throw new Error('amc_content_service_not_configured')
 const token=process.env.AMC_CONTENT_SERVICE_TOKEN?.trim()||(isLocal?'local-service-token':'')
 const response=await fetch(`${baseUrl}/v1/content-library/source-thumbnail`,{method:'POST',cache:'no-store',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(90000)]):AbortSignal.timeout(90000),headers:{'content-type':'application/json',...(token?{authorization:`Bearer ${token}`}:{})},body:JSON.stringify({creativeId:raw.creativeId,sourceRevision:raw.sourceRevision,sourceDigest:raw.sourceDigest})})
 if(!response.ok){await response.body?.cancel();throw new Error('creative_thumbnail_unavailable')}
 const data=await response.json()
 if(data.creativeId!==raw.creativeId||data.sourceRevision!==raw.sourceRevision||data.sourceDigest!==raw.sourceDigest||data.mimeType!=='image/webp'||typeof data.image!=='string'||data.image.length>1_400_000||!/^[A-Za-z0-9+/]+={0,2}$/.test(data.image))throw new Error('creative_thumbnail_unavailable')
 return new Response(Buffer.from(data.image,'base64'),{headers:{'Content-Type':'image/webp','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}})
}

export type BrandMatchingTag={id:string;label:string;aliases:string[]}
export async function fetchBrandMatchingTags(context:unknown):Promise<{policy:string;vocabularyVersion:string;tags:BrandMatchingTag[]}>{
 const baseUrl=process.env.AMC_CONTENT_SERVICE_URL?.replace(/\/$/,'')||(isLocal?'http://localhost:4010':'')
 if(!baseUrl)throw new Error('amc_content_service_not_configured')
 const token=process.env.AMC_CONTENT_SERVICE_TOKEN?.trim()||(isLocal?'local-service-token':'')
 const response=await fetch(`${baseUrl}/v1/content-library/brand-tags`,{method:'POST',cache:'no-store',signal:AbortSignal.timeout(10000),headers:{'content-type':'application/json',authorization:`Bearer ${token}`},body:JSON.stringify(context)})
 if(!response.ok)throw new Error('brand_tags_unavailable')
 const data=await response.json()
 if(data.policy!=='material-brand-tags-v2'||!Array.isArray(data.tags)||data.tags.some((t:any)=>typeof t.id!=='string'||!t.id.startsWith('tag_')||typeof t.label!=='string'||!Array.isArray(t.aliases)))throw new Error('invalid_brand_tags')
 return data
}

export async function fetchBrowseDiscovery(input:unknown){
 const base=process.env.AMC_CONTENT_SERVICE_URL?.replace(/\/$/,'')||(isLocal?'http://localhost:4010':'')
 if(!base)throw new Error('amc_content_service_not_configured')
 const token=process.env.AMC_CONTENT_SERVICE_TOKEN?.trim()||(isLocal?'local-service-token':'')
 const response=await fetch(base+'/v1/content-library/browse-discovery',{method:'POST',cache:'no-store',signal:AbortSignal.timeout(10000),headers:{'content-type':'application/json',authorization:`Bearer ${token}`},body:JSON.stringify(input)})
 if(!response.ok){await response.body?.cancel();if(response.status===409)throw Object.assign(new Error('brainstorm_cursor_changed'),{code:'brainstorm_cursor_changed',statusCode:409});throw new Error('creative_discovery_unavailable')}
 const data=await response.json()
 if(!Array.isArray(data.items)||data.items.length>8||typeof data.hasMore!=='boolean'||data.hasMore&&!data.items.length||!Array.isArray(data.platforms)||!Array.isArray(data.scriptTypes))throw new Error('invalid_creative_discovery')
 if((input as {browseMode?:string})?.browseMode==='catalog'&&(!Array.isArray(data.catalogCategories)||
  data.catalogCategories.some((c:any)=>typeof c?.id!=='string'||c.id!=='uncategorized'&&!/^tax_[\w-]{1,120}$/.test(c.id)||typeof c.labelZh!=='string'||typeof c.labelEn!=='string'||!Array.isArray(c.tags)||
    c.tags.some((t:any)=>typeof t?.id!=='string'||!/^tag_[\w-]+$/.test(t.id)||typeof t.label!=='string'))||
  data.items.some((row:any)=>row?.matchingPolicy!=='catalog-browse-v1'||row.matchScore!==null||!Number.isSafeInteger(row.time))))throw new Error('invalid_creative_discovery')
 return data
}

/** One Content round trip for current source revisions, video covers and brand tags. */
export async function fetchBrainstormBrowse(creativeIds:string[],brandTagContext:unknown){
 const baseUrl=process.env.AMC_CONTENT_SERVICE_URL?.replace(/\/$/,'')||(isLocal?'http://localhost:4010':'')
 if(!baseUrl)throw new Error('amc_content_service_not_configured')
 const token=process.env.AMC_CONTENT_SERVICE_TOKEN?.trim()||(isLocal?'local-service-token':'')
 const unique=[...new Set(creativeIds.filter(id=>typeof id==='string'&&/^cre_[a-zA-Z0-9_-]+$/.test(id)))],chunks=Array.from({length:Math.max(1,Math.ceil(unique.length/72))},(_,i)=>unique.slice(i*72,(i+1)*72))
 const pages=await Promise.all(chunks.map(async(ids,index)=>{
  const response=await fetch(`${baseUrl}/v1/content-library/browse-sources`,{method:'POST',cache:'no-store',signal:AbortSignal.timeout(10000),headers:{'content-type':'application/json',authorization:`Bearer ${token}`},body:JSON.stringify({creativeIds:ids,...(index===0?{brandTagContext}:{})})})
  if(!response.ok){await response.body?.cancel();throw new Error('original_evidence_unavailable')}
  if(!response.body)throw new Error('original_evidence_unavailable')
  const reader=response.body.getReader(),parts:Uint8Array[]=[];let size=0
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>16*1024*1024){await reader.cancel();throw new Error('library_evidence_too_large')}parts.push(value)}}finally{reader.releaseLock()}
  const data=JSON.parse(Buffer.concat(parts,size).toString('utf8'))
  if(!Array.isArray(data.items)||data.items.length!==ids.length||data.items.some((x:any)=>!ids.includes(x.creativeId)))throw new Error('invalid_browse_sources')
  return data
 }))
 return {items:pages.flatMap(p=>p.items),brandTags:pages[0].brandTags as {policy:string;tags:BrandMatchingTag[]}|null}
}

export async function fetchBrandKeywords(input:unknown){
 const baseUrl=process.env.AMC_CONTENT_SERVICE_URL?.replace(/\/$/,'')||(isLocal?'http://localhost:4010':'')
 if(!baseUrl)throw new Error('amc_content_service_not_configured')
 const token=process.env.AMC_CONTENT_SERVICE_TOKEN?.trim()||(isLocal?'local-service-token':'')
 const response=await fetch(`${baseUrl}/v1/content-library/brand-keywords`,{method:'POST',cache:'no-store',signal:AbortSignal.timeout(10000),headers:{'content-type':'application/json',authorization:`Bearer ${token}`},body:JSON.stringify(input)})
 const data=await response.json();if(!response.ok)throw Object.assign(new Error(data.error||'brand_keywords_unavailable'),{code:data.error||'brand_keywords_unavailable',statusCode:response.status})
 return data
}
