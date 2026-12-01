import {nativeError,digest} from './contract'
import {fetchBrowseDiscovery,fetchBrainstormBrowse} from '../promotion-strategy/clients'
import {brainstormTagContext} from './brainstorm-match'
import {skuFacts} from './facts'
import {readDislikedCreativeSources} from '../brand-plan/creativeVisibility'
import {brainstormBrowseContext} from './brainstorm-context'

export function browseFilters(q:URLSearchParams){
 if(!['platform','sort','usage','curation','tagIds','scriptTypeIds'].some(key=>q.has(key)))return
 const sort=q.get('sort')||'created_desc', usage=q.get('usage')||'unreplicated', platform=q.get('platform')||''
 const list=(key:string)=>[...new Set((q.get(key)||'').split(',').filter(Boolean))].sort()
 const curation=list('curation'),tagIds=list('tagIds'),scriptTypeIds=list('scriptTypeIds')
 if(!['created_desc','updated_desc','published_desc','published_asc','recommended'].includes(sort)||!['all','replicated','unreplicated'].includes(usage)
   ||platform.length>80||curation.some(v=>!['new','hot','potential'].includes(v))||[tagIds,scriptTypeIds].some(ids=>ids.length>20||ids.some(id=>!/^tag_[\w-]+$/.test(id))))throw nativeError('invalid_browse_filters',400)
 return {sort,usage,platform,curation,tagIds,scriptTypeIds}
}
export type BrowseFilters=NonNullable<ReturnType<typeof browseFilters>>

export async function discoverForBrand(db:any,brandId:string,keywords:string,knownIds:string[],filters?:BrowseFilters,onlyId?:string,page?:{after?:string;afterTime?:number;excludedIds:string[];replicatedIds:string[]}){
 const facts=await db.brand.findUnique({where:{id:brandId},select:{id:true,name:true,description:true,industry:true,knowledge:{select:{menuItems:true}}}})
 if(!facts)throw nativeError('brainstorm_access_denied',404)
 const brandTagContext=brainstormTagContext({...facts,productCatalog:skuFacts(facts.knowledge?.menuItems)},keywords)
 return fetchBrowseDiscovery({brandTagContext,knownIds,filters,onlyId,...page})
}

export function discoverySource(row:any,raw:any){
 if(!row?.matchScore||raw?.creativeId!==row.id||!raw.originalVideoUrl)return null
 return {inspirationCreativeId:row.id,sourceRevision:raw.sourceRevision,sourceDigest:raw.sourceDigest,
  matchScore:row.matchScore,matchingPolicy:row.matchingPolicy,keywordTagIds:row.keywordTagIds,
  recommendationReason:row.reason,sourceVideo:{title:raw.title,platform:raw.platform,videoUrl:raw.originalVideoUrl,sourceUrl:raw.originalPostUrl},
  sourceEvidence:{...raw.sourceEvidence,timeline:raw.timeline},scriptContent:{kind:'video'}}
}

// New discoveries need no feed write. Resolve a single source against the authorized brand and its search session.
export async function liveDiscoverySource(db:any,brandId:string,saved:any,sourceId:string){
 if(!brainstormBrowseContext(brandId)||!/^cre_[\w-]+$/.test(sourceId))return null
 if((await readDislikedCreativeSources(db,brandId,{})).has(sourceId))return null
 const result=await discoverForBrand(db,brandId,saved?.input?.matchKeywords||'',[],undefined,sourceId)
 const row=result.items.find((item:any)=>item.id===sourceId)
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
