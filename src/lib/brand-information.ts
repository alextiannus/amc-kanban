import {assertBrandBaseScope} from './brand-base-scope'
import {brandInformationText} from './brand-information-document'
import type {Prisma} from '@prisma/client'
import {createHash} from 'node:crypto'
import {prisma} from './prisma'
export const BRAND_INFORMATION_FIELDS=['name','description','location','address','phone','website','industry'] as const
export const brandInformationSelect={id:true,name:true,description:true,location:true,address:true,phone:true,website:true,industry:true} as const
export function brandInformationRevision(value:any){return createHash('sha256').update(JSON.stringify([...BRAND_INFORMATION_FIELDS.map(key=>value?.[key]??null),value?.knowledge?.marketingSolution?.coCreation?.brand_information?.content??null])).digest('hex')}
export function projectBrandInformation(brand:any,interview?:any,report?:any){
 const stored=brand?.knowledge?.marketingSolution?.coCreation?.brand_information?.content
 if(typeof stored==='string')return {id:brand.id,name:brand.name,content:stored,revision:brandInformationRevision(brand)}
 const information={name:brand?.name,description:brand?.description,industry:brand?.industry,market:brand?.knowledge?.market}
 return {id:brand?.id,name:brand?.name,content:brandInformationText(information),revision:brandInformationRevision(brand)}
}
export async function readBrandInformation(brandId:string){
 const brand=await prisma.brand.findUnique({where:{id:brandId},select:{...brandInformationSelect,knowledge:{select:{marketingSolution:true,market:true}}}})
 return brand?projectBrandInformation(brand):null
}

export async function updateBrandInformation(brandId:string,userId:string,patch:Record<string,string>,expectedRevision:string){
 const keys=Object.keys(patch)
 if(!keys.length||keys.some(key=>!(key==='content'||BRAND_INFORMATION_FIELDS.includes(key as any))||typeof patch[key]!=='string'||patch[key].length>(key==='content'?24000:12000))||('name' in patch&&!patch.name.trim()))throw Error('invalid_brand_information_patch')
 for(const key of ['content','description'])if(key in patch)assertBrandBaseScope(patch[key])
 return prisma.$transaction(async (tx:Prisma.TransactionClient)=>{
  await tx.$queryRaw`SELECT id FROM "Brand" WHERE id=${brandId} FOR UPDATE`
  const before=await tx.brand.findUnique({where:{id:brandId},select:{...brandInformationSelect,knowledge:{select:{marketingSolution:true}}}})
  if(!before)throw Error('brand_not_found')
  if(brandInformationRevision(before)!==expectedRevision)throw Error('brand_information_changed_read_again')
  const updated=await tx.brand.update({where:{id:brandId},data:Object.fromEntries(keys.filter(key=>key!=='content').map(key=>[key,patch[key].trim()||null])),select:brandInformationSelect})
  let current=(before.knowledge?.marketingSolution||{}) as any
  if('content' in patch){
   current={...current,coCreation:{...current.coCreation,brand_information:{...current.coCreation?.brand_information,content:patch.content.trim(),updatedAt:new Date().toISOString(),updatedBy:userId,status:'active'}}}
   await tx.brandKnowledge.upsert({where:{brandId},create:{brandId,marketingSolution:current},update:{marketingSolution:current}})
  }
  await tx.auditLog.create({data:{actorId:userId,actorType:'HUMAN',action:'BRAND_INFORMATION_UPDATED',resourceType:'Brand',resourceId:brandId,oldValue:{...Object.fromEntries(BRAND_INFORMATION_FIELDS.map(key=>[key,before[key]])),document:(before.knowledge?.marketingSolution as any)?.coCreation?.brand_information||null},newValue:{...updated,...('content' in patch?{content:patch.content.trim()}: {})},metadata:{source:'ai_conversation',fields:keys}}})
  return {saved:true,verified:true,brandInformation:updated,revision:brandInformationRevision({...updated,knowledge:{marketingSolution:current}})}
 })
}
