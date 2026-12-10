import {nativeError,digest} from './contract'
import {fetchBrowseDiscovery,fetchBrainstormBrowse} from '../promotion-strategy/clients'
import {brainstormTagContext} from './brainstorm-match'
import {skuFacts} from './facts'
import {readDislikedCreativeSources} from '../brand-plan/creativeVisibility'
import {brainstormBrowseContext} from './brainstorm-context'
import {readTrialPlaceCategory} from '../growthDataCenter'

export const CATALOG_BROWSE_POLICY='catalog-browse-v1'
export type CreativeBrowseMode='catalog'|'personalized'|'unknown'
export async function creativeBrowseMode(db:any,brandId:string,view:'default'|'recommended'|'all'='default'):Promise<CreativeBrowseMode>{
 // Call only after the canonical brand read check. All does not enable any other library permissions.
 if(view==='all')return 'catalog'
 if(view==='recommended')return 'personalized'
 try {
  if(db.brand?.findUnique&&db.brandSubscription?.findFirst) {
   const brand=await db.brand.findUnique({where:{id:brandId},select:{id:true,parentBrandId:true}})
   if(!brand?.id)return 'unknown'
   const now=new Date()
   const active=await db.brandSubscription.findFirst({where:{
     brandId:{in:brand.parentBrandId?[brandId,brand.parentBrandId]:[brandId]},status:'ACTIVE',
     AND:[{OR:[{contractEndDate:null},{contractEndDate:{gt:now}}]},{OR:[{contractStartDate:null},{contractStartDate:{lte:now}}]}]
   },orderBy:{createdAt:'desc'},select:{id:true,trialStartsAt:true,trialEndsAt:true,paidAt:true,feeWaived:true}})
   if(active?.id&&(active.paidAt||active.feeWaived||!active.trialEndsAt||active.trialEndsAt<=now))return 'personalized'
   if(active===null||active?.id)return 'catalog'
  }
  if(!db.brandPlanInterview?.findFirst)return 'unknown'
  const interview=await db.brandPlanInterview.findFirst({where:{brandId},select:{id:true}})
  return interview===null?'catalog':typeof interview?.id==='string'&&interview.id?'personalized':'unknown'
 }catch{return 'unknown'}
}

export function browseFilters(q:URLSearchParams){
 if(!['scope','platform','sort','usage','curation','tagIds','scriptTypeIds','categoryId'].some(key=>q.has(key)))return
 const scope=q.get('scope')||undefined
 const sort=q.get('sort')||'created_desc', usage=q.get('usage')||'unreplicated', platform=q.get('platform')||''
 const list=(key:string)=>[...new Set((q.get(key)||'').split(',').filter(Boolean))].sort()
 const curation=list('curation'),tagIds=list('tagIds'),scriptTypeIds=list('scriptTypeIds'),categoryId=q.get('categoryId')||''
 if(scope!==undefined&&scope!=='all'&&scope!=='recommended'||!['created_desc','updated_desc','published_desc','published_asc','recommended'].includes(sort)||!['all','replicated','unreplicated'].includes(usage)
   ||platform.length>80||categoryId&&categoryId!=='uncategorized'&&!/^tax_[\w-]{1,120}$/.test(categoryId)||curation.some(v=>!['new','hot','potential'].includes(v))||[tagIds,scriptTypeIds].some(ids=>ids.length>20||ids.some(id=>!/^tag_[\w-]+$/.test(id))))throw nativeError('invalid_browse_filters',400)
 return {...(scope?{scope}:{}),sort,usage,platform,curation,tagIds,scriptTypeIds,...(categoryId?{categoryId}:{})}
}
export type BrowseFilters=NonNullable<ReturnType<typeof browseFilters>>

export async function discoverForBrand(db:any,brandId:string,keywords:string,knownIds:string[],filters?:BrowseFilters,onlyId?:string,page?:{after?:string;afterTime?:number;excludedIds:string[];replicatedIds:string[]},mode:CreativeBrowseMode='unknown'){
 if(mode==='catalog')return fetchBrowseDiscovery({brandTagContext:{brandId},knownIds:[],filters,onlyId,...page,browseMode:'catalog'})
 const facts=await db.brand.findUnique({where:{id:brandId},select:{id:true,name:true,description:true,industry:true,address:true,googleBusinessUrl:true,googlePlaceId:true,knowledge:{select:{menuItems:true}}}})
 if(!facts)throw nativeError('brainstorm_access_denied',404)
 const category=(filters?.scope==='recommended'||filters?.sort==='recommended')&&!facts.industry?(await readTrialPlaceCategory(facts)):null
 const brandTagContext=brainstormTagContext({...facts,industry:facts.industry||category,productCatalog:skuFacts(facts.knowledge?.menuItems)},keywords)
 return fetchBrowseDiscovery({brandTagContext,knownIds,filters,onlyId,...page})
}

export function discoverySource(row:any,raw:any){
 const isCatalog=row?.matchingPolicy===CATALOG_BROWSE_POLICY&&row.matchScore===null
 if((!row?.matchScore&&!isCatalog)||raw?.creativeId!==row.id||!raw.originalVideoUrl)return null
 if(isCatalog&&(typeof raw.sourceRevision!=='string'||!raw.sourceRevision||!/^[a-f0-9]{64}$/.test(raw.sourceDigest||'')))return null
 return {inspirationCreativeId:row.id,sourceRevision:raw.sourceRevision,sourceDigest:raw.sourceDigest,
  matchScore:row.matchScore,matchingPolicy:row.matchingPolicy,keywordTagIds:row.keywordTagIds,
  recommendationReason:row.reason,sourceVideo:{title:raw.title,platform:raw.platform,videoUrl:raw.originalVideoUrl,sourceUrl:raw.originalPostUrl},
  sourceEvidence:{...raw.sourceEvidence,timeline:raw.timeline},scriptContent:{kind:'video'}}
}

// New discoveries need no feed write. Resolve a single source against the authorized brand and its search session.
export async function liveDiscoverySource(db:any,brandId:string,saved:any,sourceId:string){
 if(!brainstormBrowseContext(brandId)||!/^cre_[\w-]+$/.test(sourceId))return null
 if((await readDislikedCreativeSources(db,brandId,{})).has(sourceId))return null
 const mode=await creativeBrowseMode(db,brandId)
 const result=await discoverForBrand(db,brandId,saved?.input?.matchKeywords||'',[],undefined,sourceId,undefined,mode)
 const row=result.items.find((item:any)=>item.id===sourceId)|| (mode!=='catalog'?(await discoverForBrand(db,brandId,'',[],undefined,sourceId,undefined,'catalog')).items.find((item:any)=>item.id===sourceId):undefined)
 if(!row)return null
 const evidence=await fetchBrainstormBrowse([sourceId],undefined)
 return discoverySource(row,evidence.items[0]?.source)
}

export function discoveryCursor(after:string|undefined,scope:unknown){
 const prefix='browse:'+digest(scope).slice(0,16)+':'
 const boundary=after?.startsWith(prefix)?/^(?:(-?\d{1,16}):)?(cre_[\w-]+)$/.exec(after.slice(prefix.length)):null
 if(after&&!boundary)throw nativeError('brainstorm_cursor_changed',409)
 const afterTime=boundary?.[1]===undefined?undefined:Number(boundary[1])
 if(afterTime!==undefined&&!Number.isSafeInteger(afterTime))throw nativeError('brainstorm_cursor_changed',409)
 return {after:boundary?.[2],afterTime,prefix}
}
