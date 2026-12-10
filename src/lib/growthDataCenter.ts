import { randomUUID } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import {
  selectLatestGrowthResearchReportVersionReference,
  type GrowthReportVersionCandidate,
} from '@/lib/growthReportViewer'

type GrowthLinkedBrand = {
  id: string
  name: string
  location?: string | null
  address?: string | null
  description?: string | null
  industry?: string | null
  growthBrandKey?: string | null
  owners?: Array<{ role?: string | null; user?: { email?: string | null; nickname?: string | null } | null }>
}

function growthBaseUrl() {
  const isProd = process.env.NODE_ENV === 'production' || process.env.RENDER === 'true'
  return (process.env.AMC_GROWTH_API_URL || (isProd
    ? 'https://amc-growth.onrender.com'
    : 'http://localhost:4188')).replace(/\/$/, '')
}

function growthHeaders() {
  const token = process.env.AMC_KNOWLEDGE_TOKEN || process.env.AMC_GROWTH_TOKEN || ''
  return {
    'content-type': 'application/json',
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  }
}

async function growthRequest(path: string, init: RequestInit, timeoutMs=15000) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(`${growthBaseUrl()}${path}`, {
      ...init,
      headers: { ...growthHeaders(), ...(init.headers || {}) },
      cache: 'no-store',
      signal: controller.signal,
    })
  } finally {
    clearTimeout(timeout)
  }
}

// Merchant-triggered discovery only. Return a category as a temporary browse hint, not brand truth.
export async function readTrialPlaceCategory(brand:{name:string;address?:string|null;googleBusinessUrl?:string|null;googlePlaceId?:string|null}) {
  const addressIsLink=/^https:\/\//i.test(brand.address?.trim()||'')
  const address=addressIsLink?null:brand.address
  const mapsUrl=brand.googleBusinessUrl||(addressIsLink?brand.address:null)||
   (brand.googlePlaceId?`https://www.google.com/maps/search/?api=1&query_place_id=${encodeURIComponent(brand.googlePlaceId)}`:null)
  if(!brand.name||!address&&!mapsUrl)return null
  try {
    const response=await growthRequest('/v1/internal/merchant-trial-place',{method:'POST',body:JSON.stringify({
      name:brand.name,address,mapsUrl
    })},6500)
    if(!response.ok)return null
    const value=await response.json()
    return value.status==='matched'&&typeof value.category==='string'&&/^[A-Za-z -]{2,60}$/.test(value.category)?value.category:null
  }catch{return null}
}

export async function readGrowthReportArtifact(pathValue: string) {
  const path = pathValue.startsWith('/') ? pathValue : `/${pathValue}`
  const allowed = /^\/v1\/admin\/report-versions\/\d+\/(download|download-json)$/.test(path)
    || /^\/(?:public\/)?downloads\/brand-intelligence-intake\/(?!.*\.\.)[A-Za-z0-9_./-]+\.pdf$/.test(path)
  if (!allowed) throw new GrowthDataCenterError(400, 'growth_report_artifact_path_invalid')
  const response = await growthRequest(path, { method: 'GET' })
  if (!response.ok) throw new GrowthDataCenterError(response.status, `growth_report_artifact_failed:${response.status}`)
  return {
    body: await response.arrayBuffer(),
    contentType: response.headers.get('content-type') || 'application/octet-stream',
    contentDisposition: response.headers.get('content-disposition') || '',
  }
}

export class GrowthDataCenterError extends Error {
  status: number
  code: string

  constructor(status: number, code: string) {
    super(code)
    this.name = 'GrowthDataCenterError'
    this.status = status
    this.code = code
  }
}

export type GrowthMerchantSnapshotConflict = {
  path: string
  code: string
  kanban_value: unknown
  growth_value: unknown
  last_applied_value: unknown
}

export type GrowthMerchantSnapshotResponse = {
  ok: boolean
  status: 'synced' | 'partial' | 'conflict'
  source_system: string
  external_id: string
  brand_key: string
  source_version: number
  applied_paths: string[]
  unchanged_paths: string[]
  skipped_paths: string[]
  conflicts: GrowthMerchantSnapshotConflict[]
  locations: Array<{ store_id: string; location_key: string }>
}

export async function publishGrowthMerchantSnapshot(input: {
  brandId: string
  payload: Record<string, unknown>
  actor?: {
    id?: string | null
    email?: string | null
    type?: string | null
    roles?: string[]
  }
}) {
  const response = await growthRequest(
    `/v1/internal/merchant-snapshots/amc-kanban/${encodeURIComponent(input.brandId)}`,
    {
      method: 'PUT',
      headers: {
        'x-amc-actor-id': input.actor?.id || '',
        'x-amc-actor-email': input.actor?.email || '',
        'x-amc-actor-type': input.actor?.type || 'SYSTEM',
        'x-amc-actor-roles': (input.actor?.roles || []).join(','),
      },
      body: JSON.stringify(input.payload),
    }
  )
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>
  if (!response.ok) {
    throw new GrowthDataCenterError(
      response.status,
      typeof payload.error === 'string'
        ? payload.error
        : `growth_snapshot_publish_failed:${response.status}`
    )
  }
  return payload as GrowthMerchantSnapshotResponse
}

export async function ensureGrowthMerchantForBrand(brand: GrowthLinkedBrand) {
  const response = await growthRequest('/v1/internal/merchants/upsert', {
    method: 'POST',
    body: JSON.stringify({
      source_system: 'amc-kanban',
      external_id: brand.id,
      canonical_name: brand.name,
      market: brand.location || null,
      category: brand.industry || null,
      metadata: {
        kanban_brand_id: brand.id,
        address: brand.address || null,
      },
    }),
  })
  const merchant = await response.json().catch(() => ({})) as { brand_key?: string; error?: string }
  if (!response.ok) {
    throw new GrowthDataCenterError(
      response.status,
      merchant.error || `growth_merchant_upsert_failed:${response.status}`
    )
  }
  if (!merchant.brand_key) throw new GrowthDataCenterError(502, 'growth_merchant_upsert_missing_brand_key')
  if (brand.growthBrandKey !== merchant.brand_key) {
    await prisma.brand.update({
      where: { id: brand.id },
      data: { growthBrandKey: merchant.brand_key },
    })
  }
  return merchant.brand_key
}

export async function ensureGrowthMerchantByBrandId(brandId: string) {
  const brand = await prisma.brand.findUnique({
    where: { id: brandId },
    select: {
      id: true,
      name: true,
      location: true,
      address: true,
      description: true,
      industry: true,
      growthBrandKey: true,
    },
  })
  if (!brand) throw new Error('brand_not_found')
  return ensureGrowthMerchantForBrand(brand)
}

export async function publishGrowthMerchantEvent(input: {
  brandId: string
  eventType: string
  payload?: Record<string, unknown>
  occurredAt?: Date
}) {
  const brand = await prisma.brand.findUnique({
    where: { id: input.brandId },
    select: {
      id: true,
      name: true,
      location: true,
      address: true,
      description: true,
      industry: true,
      growthBrandKey: true,
    },
  })
  if (!brand) throw new Error('brand_not_found')
  const brandKey = await ensureGrowthMerchantForBrand(brand)
  const response = await growthRequest('/v1/internal/merchant-events', {
    method: 'POST',
    body: JSON.stringify({
      event_id: randomUUID(),
      event_type: input.eventType,
      producer: 'amc-kanban',
      brand_key: brandKey,
      occurred_at: (input.occurredAt || new Date()).toISOString(),
      payload: input.payload || {},
    }),
  })
  if (!response.ok) throw new Error(`growth_merchant_event_failed:${response.status}`)
  return response.json()
}

export async function readGrowthMerchantData(brandKey: string) {
  const merchantPath = `/v1/merchants/${encodeURIComponent(brandKey)}`
  const [profileResponse, knowledgeResponse, brandStoryResponse, growthPlanResponse, contentBriefsResponse, merchant360Response] = await Promise.all([
    growthRequest(`${merchantPath}/profile`, { method: 'GET' }),
    growthRequest(`${merchantPath}/knowledge`, { method: 'GET' }),
    growthRequest(`${merchantPath}/brand-story`, { method: 'GET' }),
    growthRequest(`${merchantPath}/growth-plan`, { method: 'GET' }),
    growthRequest(`${merchantPath}/content-briefs`, { method: 'GET' }),
    growthRequest(`/v1/internal/merchants/${encodeURIComponent(brandKey)}/360`, { method: 'GET' }),
  ])
  if (!profileResponse.ok) {
    throw new Error(`growth_merchant_profile_read_failed:${profileResponse.status}`)
  }
  if (!knowledgeResponse.ok) {
    throw new Error(`growth_merchant_knowledge_read_failed:${knowledgeResponse.status}`)
  }
  if (!merchant360Response.ok) {
    throw new Error(`growth_merchant_360_read_failed:${merchant360Response.status}`)
  }
  const optionalStatus = {
    knowledge: knowledgeResponse.status,
    brandStory: brandStoryResponse.status,
    growthPlan: growthPlanResponse.status,
    contentBriefs: contentBriefsResponse.status,
    merchant360: merchant360Response.status,
  }
  return {
    profile: await profileResponse.json(),
    knowledge: knowledgeResponse.ok ? await knowledgeResponse.json() : { items: [] },
    brandStory: brandStoryResponse.ok ? await brandStoryResponse.json() : null,
    growthPlan: growthPlanResponse.ok ? await growthPlanResponse.json() : null,
    contentBriefs: contentBriefsResponse.ok ? await contentBriefsResponse.json() : null,
    merchant360: await merchant360Response.json(),
    resourceStatus: optionalStatus,
  }
}

export type GrowthBrandIntelligenceJob = {
  requested_stage?: string | null
  latest_evidence_snapshot_id?: string | null
  initial_evidence_snapshot_id?: string | null
  automatic_report?: { blockers?: Array<{ code?: string; message?: string }> } | null
  ok?: boolean
  accepted?: boolean
  job_id?: string
  status?: string
  progress?: number
  market?: string | null
  category?: string | null
  brand_name?: string | null
  created_at?: string | null
  completed_at?: string | null
  result?: Record<string, unknown> | null
  report_versions?: Record<string, {
    report_version_id?: string
    tier?: string
    report_path?: string | null
    report_content?: string | null
    viewer_url?: string | null
    markdown_download_url?: string | null
    pdf_download_url?: string | null
    json_download_url?: string | null
    structured_report?: Record<string, unknown> | null
    result?: Record<string, unknown> | null
    created_at?: string
  }>
  report_version_id?: string | null
  report_template_version?: string | null
  viewer_url?: string | null
  markdown_download_url?: string | null
  pdf_download_url?: string | null
  json_download_url?: string | null
  generated_at?: string | null
  freshness?: Record<string, unknown> | null
  structured_report?: Record<string, unknown> | null
  latest_report_tier?: string | null
  latest_report_path?: string | null
  latest_report_html_path?: string | null
  latest_report_markdown?: string | null
  latest_report_content?: string | null
  latest_report_pdf_path?: string | null
  latest_report_pdf_download_path?: string | null
  initial_report_path?: string | null
  advanced_report_path?: string | null
  coverage_score?: number | null
  source_coverage?: Record<string, unknown>
  error?: unknown
}

export async function findLatestGrowthResearchReportReference(input: {
  growthBrandKeys: Array<string | null | undefined>
}) {
  const brandKeys = [...new Set(input.growthBrandKeys.map((value) => String(value || '').trim()).filter(Boolean))]
  const versions: GrowthReportVersionCandidate[] = []
  for (const brandKey of brandKeys) {
    const response = await growthRequest(`/v1/admin/reports/${encodeURIComponent(brandKey)}/versions`, { method: 'GET' })
    const payload = await response.json().catch(() => ({})) as { items?: GrowthReportVersionCandidate[]; error?: string }
    if (!response.ok) {
      throw new GrowthDataCenterError(response.status, payload.error || `growth_report_versions_failed:${response.status}`)
    }
    versions.push(...(payload.items || []))
  }
  return selectLatestGrowthResearchReportVersionReference(versions)
}

/** Read saved research only; pinned reads never fall forward to the latest version. */
export async function findLatestGrowthInsightVersion(keys:string[],options:{language?:string;version?:string;brandId?:string}={}){
 keys=[...new Set(keys.map(key=>key.trim()).filter(Boolean))]
 if(!keys.length&&!options.brandId)return null
 const language=options.language==='en'?'en':'zh',reports:any[]=[]
 if(options.version&&!/^\d+$/.test(options.version))throw new GrowthDataCenterError(404,'report_not_found')
 for(const key of options.version?['']:(keys.length?keys:[''])){
  const path=options.version?`/v1/internal/report-versions/${options.version}`:key?`/v1/internal/reports/${encodeURIComponent(key)}/latest?language=${language}`:`/v1/internal/reports/kanban-brands/${encodeURIComponent(options.brandId!)}/latest?language=${language}`
  const response=await growthRequest(path,{method:'GET',headers:options.brandId?{'x-amc-brand-id':options.brandId}:{}})
  if(!response.ok)throw new GrowthDataCenterError(response.status,'growth_report_version_failed')
  const report=(await response.json()).report
  if(!report)continue
  if((!keys.includes(report.brand_key)&&(!options.brandId||report.kanban_brand_id!==options.brandId))||!/^\d+$/.test(String(report.report_version_id))||options.version&&String(report.report_version_id)!==options.version)throw new GrowthDataCenterError(404,'growth_report_version_mismatch')
  if(!['initial','advanced'].includes(report.tier)||/management|monthly/i.test(report.result?.report_type||'')||!report.report_content?.trim())continue
  reports.push(report)
 }
 reports.sort((a,b)=>Number(b.language===language)-Number(a.language===language)||(Date.parse(b.created_at)||0)-(Date.parse(a.created_at)||0)||(BigInt(a.report_version_id)>BigInt(b.report_version_id)?-1:1))
 const report=reports[0]
 if(!report)return null
 const result=report.result||{}
 const normalizePdf=(value:unknown)=>{
  if(typeof value!=='string')return ''
  try{const url=new URL(value.replace(/^generated\/public\//,'/public/'),growthBaseUrl());return url.origin===new URL(growthBaseUrl()).origin?url.pathname:''}catch{return ''}
 }
 return {...report,result,pdf_download_path:normalizePdf(report.pdf_download_path||report.pdf_download_url||report.pdf_report_path||result.pdf_download_path||result.pdf_download_url||result.pdf_report_path)}
}

export async function readGrowthReportSource(reportVersion:string,source:string,version:string){
 if(!/^\d+$/.test(reportVersion)||!/^\w{32}$/.test(source)||!/^\w{64}$/.test(version))throw new GrowthDataCenterError(404,'report_source_not_found')
 const response=await growthRequest(`/v1/internal/report-versions/${reportVersion}/sources/${source}?version=${version}`,{method:'GET'})
 if(!response.ok)throw new GrowthDataCenterError(response.status,'report_source_unavailable')
 return (await response.json()).source
}

export async function generateGrowthResearchReportForBrand(brand: GrowthLinkedBrand & {
  website?: string | null
  phone?: string | null
  googleBusinessUrl?: string | null
  googleReviewUrl?: string | null
  accounts?: Array<{ platformId: string; profileUrl?: string | null; handle?: string | null; displayName?: string | null; followerCount?: number | null; ratingScore?: number | null }>
}, merchantContext: Record<string, unknown>, options: { jobId?: string; requestKey?: string; sourceRevision?:string; onCreated?: (jobId:string)=>Promise<void>; maxWaitMs?: number } = {}) {
  // Scheduled autopilot may reconcile an original job, never create one.
  if (!options.jobId && options.requestKey?.startsWith('autopilot-')) {
    throw new GrowthDataCenterError(409, 'autopilot_research_creation_disabled')
  }
  const owner = brand.owners?.find((item) => item.role === 'owner' && item.user?.email)?.user
    || brand.owners?.find((item) => item.user?.email)?.user
  const contactEmail = owner?.email || process.env.AMC_GROWTH_REPORT_EMAIL || 'contact@immedi.ai'
  const contactName = owner?.nickname || owner?.email?.split('@')[0] || 'AMC Kanban'
  const socialProfiles: Record<string, string> = {}
  for (const account of brand.accounts || []) {
    const platform = normalizeGrowthSocialPlatform(account.platformId)
    const value = account.profileUrl || account.handle || ''
    if (platform && value && !socialProfiles[platform]) socialProfiles[platform] = value
  }
  const payload = {
    insight_source_key:'amc-kanban-'+brand.id,
    insight_source_revision:options.sourceRevision||null,
    brand_name: brand.name,
    market: brand.location || brand.address || 'Singapore',
    category: brand.industry || 'Local merchant',
    contact_name: contactName,
    email: contactEmail,
    website_url: brand.website || '',
    google_maps_url: brand.googleBusinessUrl || brand.googleReviewUrl || '',
    instagram_url: socialProfiles.instagram || '',
    facebook_url: socialProfiles.facebook || '',
    tiktok_url: socialProfiles.tiktok || '',
    xiaohongshu_url: socialProfiles.xiaohongshu || '',
    manual_social_profiles: {
      instagram: socialProfiles.instagram || '',
      tiktok: socialProfiles.tiktok || '',
      xiaohongshu: socialProfiles.xiaohongshu || '',
    },
    social_profiles: socialProfiles,
    excluded_social_platforms: Array.isArray(merchantContext.excluded_platforms)
      ? merchantContext.excluded_platforms
      : [],
    main_concern: '生成品牌计划前的线上经营摸底调研报告。',
    report_tier: 'initial',
    report_template_version: 'v5',
    auto_generate_report: true,
    generate_advanced: false,
    merchant_context: merchantContext,
    source: 'amc-kanban-brand-plan',
    force_refresh: true,
    external_evidence: {
      schema_version: 'amc.brand_intelligence.evidence.v1',
      collected_at: new Date().toISOString(),
      public_sources: [],
      collection_notes: [
        `AMC-Kanban brand_id=${brand.id}`,
        brand.description ? `品牌介绍：${brand.description}` : '',
        brand.address ? `门店地址：${brand.address}` : '',
        brand.phone ? `联系电话：${brand.phone}` : '',
      ].filter(Boolean),
    },
  }
  let created: GrowthBrandIntelligenceJob
  if (options.jobId) {
    const response=await growthRequest(`/v1/brand-intelligence/jobs/${encodeURIComponent(options.jobId)}`,{method:'GET'})
    if(!response.ok) throw new GrowthDataCenterError(response.status,'growth_research_status_failed')
    created=await response.json()
  } else {
  const createResponse = await growthRequest('/v1/brand-intelligence-intake', {
    method: 'POST',
    headers: {
      'idempotency-key': options.requestKey || `amc-kanban-brand-plan:${brand.id}:${Date.now()}`,
    },
    body: JSON.stringify(payload),
  })
  created = await createResponse.json().catch(() => ({})) as GrowthBrandIntelligenceJob
  if (!createResponse.ok) {
    throw new GrowthDataCenterError(createResponse.status, String((created as Record<string, unknown>).error || 'growth_research_create_failed'))
  }

  if(created.job_id && options.onCreated) await options.onCreated(created.job_id)
  }
  const jobId = created.job_id || options.jobId
  if (!jobId) throw new GrowthDataCenterError(502, 'growth_research_job_missing')

  const maxWaitMs = options.maxWaitMs ?? 0
  const pollIntervalMs = Math.max(2000, Number(process.env.AMC_GROWTH_REPORT_POLL_MS || 5000))
  const deadline = Date.now() + maxWaitMs
  let job: GrowthBrandIntelligenceJob = created
  while (Date.now() < deadline) {
    if (['completed', 'needs_review', 'initial_ready', 'evidence_review', 'failed', 'cancelled'].includes(String(job.status))) break
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs))
    const statusResponse = await growthRequest(`/v1/brand-intelligence/jobs/${encodeURIComponent(jobId)}`, { method: 'GET' })
    const statusPayload = await statusResponse.json().catch(() => ({})) as GrowthBrandIntelligenceJob
    if (!statusResponse.ok) {
      throw new GrowthDataCenterError(statusResponse.status, String((statusPayload as Record<string, unknown>).error || 'growth_research_status_failed'))
    }
    job = statusPayload
  }
  return job
}

export async function readGrowthResearchJob(jobId:string) {
  const response=await growthRequest(`/v1/brand-intelligence/jobs/${encodeURIComponent(jobId)}`,{method:'GET'})
  if(!response.ok)throw new GrowthDataCenterError(response.status,'growth_research_status_failed')
  return await response.json() as GrowthBrandIntelligenceJob
}

export async function regenerateGrowthV5FromSnapshot(brandId: string, jobId: string, merchantContext: Record<string, unknown>, requestKey: string) {
  const response = await growthRequest(`/v1/brand-intelligence/jobs/${encodeURIComponent(jobId)}/automatic-report`, {
    method: 'POST', headers: { 'x-amc-brand-id': brandId },
    body: JSON.stringify({ merchant_context: merchantContext, request_key: requestKey }),
  })
  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    throw new GrowthDataCenterError(response.status, data.error || 'growth_regeneration_failed')
  }
  return await response.json() as GrowthBrandIntelligenceJob
}

function normalizeGrowthSocialPlatform(platformId: string) {
  const key = platformId.toLowerCase()
  if (key.includes('instagram')) return 'instagram'
  if (key.includes('tiktok')) return 'tiktok'
  if (key.includes('facebook') || key === 'fb') return 'facebook'
  if (key.includes('xiaohongshu') || key === 'xhs') return 'xiaohongshu'
  return ''
}

export async function readGrowthMerchantKnowledge(brandKey: string) {
  const response = await growthRequest(
    `/v1/merchants/${encodeURIComponent(brandKey)}/knowledge`,
    { method: 'GET' }
  )
  if (!response.ok) {
    throw new Error(`growth_merchant_knowledge_read_failed:${response.status}`)
  }
  return response.json() as Promise<{ items?: Array<Record<string, unknown>> }>
}

export async function publishGrowthMerchantKnowledgeRevision(input: {
  brandKey: string
  knowledgeKey: 'brand.tone' | 'audience.primary' | 'brand.unique_selling_points'
  expectedVersion: number
  statement: string
  structuredValue: unknown
  actor: {
    id: string
    email?: string | null
    type?: string | null
    roles?: string[]
  }
}) {
  const response = await growthRequest(
    `/v1/internal/merchants/${encodeURIComponent(input.brandKey)}/knowledge/${encodeURIComponent(input.knowledgeKey)}`,
    {
      method: 'PUT',
      headers: {
        'x-amc-actor-id': input.actor.id,
        'x-amc-actor-email': input.actor.email || '',
        'x-amc-actor-type': input.actor.type || 'HUMAN',
        'x-amc-actor-roles': (input.actor.roles || []).join(','),
      },
      body: JSON.stringify({
        expected_version: input.expectedVersion,
        statement: input.statement,
        structured_value: input.structuredValue,
        note: 'Kanban 品牌定位逐行编辑',
      }),
    }
  )
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>
  if (!response.ok) {
    throw new GrowthDataCenterError(
      response.status,
      typeof payload.error === 'string' ? payload.error : `growth_knowledge_publish_failed:${response.status}`
    )
  }
  return payload
}

/** Scoped application bridge; never grants a Growth admin session to the caller. */
export async function growthAutopilotEvidence(jobId:string,brandId:string,userId:string,review?:{expectedSnapshotId:string;note:string}) {
  const response=await growthRequest(`/v1/brand-intelligence/jobs/${encodeURIComponent(jobId)}/autopilot-evidence`,{
    method:review?'POST':'GET',headers:{'x-amc-brand-id':brandId,'x-amc-actor-id':userId},
    ...(review?{body:JSON.stringify(review)}:{}),
  })
  const data=await response.json().catch(()=>({}))
  if(!response.ok)throw new GrowthDataCenterError(response.status,data.error||'growth_evidence_unavailable')
  return data
}

/** Canonical source configuration remains in Growth; callers supply a server-bound brand identity. */
export async function readGrowthInsightSources(identity:Record<string,unknown>){return growthInsightSourcesRequest(identity,false)}
export async function writeGrowthInsightSources(input:Record<string,unknown>){return growthInsightSourcesRequest(input,true)}
async function growthInsightSourcesRequest(input:Record<string,unknown>,write:boolean){
 const response=await growthRequest('/v1/brand-intelligence/source-set',{method:write?'PUT':'POST',body:JSON.stringify(input)})
 const value=await response.json().catch(()=>({}));if(!response.ok)throw new GrowthDataCenterError(response.status,value.error||'growth_sources_unavailable')
 if(!/^[a-f0-9]{64}$/.test(value.revision||'')||!Array.isArray(value.sources))throw new GrowthDataCenterError(502,'growth_sources_invalid')
 return value
}

// Compatibility name for historical callers. New reports prefer V5.
export const findLatestGrowthV3ReportReference = findLatestGrowthResearchReportReference
