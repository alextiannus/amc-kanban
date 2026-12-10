import {nativeHttp} from '@/lib/ai-native/http'
import {nativeError} from '@/lib/ai-native/contract'
import {canUserAccessBrand} from '@/lib/user-management/brandAccess'
import {prisma} from '@/lib/prisma'
import {getHuaweiObsConfig} from '@/lib/integrations/huaweiObs'
import {requestRemoteTrialEdit} from '@/lib/amc-content/remoteContentService'
export const dynamic='force-dynamic'
export const maxDuration=30
type Context={params:Promise<{id:string}>}
async function handle(request:Request,context:Context,write:boolean){
 const {id:brandId}=await context.params
 return nativeHttp(request,async(userId,body)=>{
  if(!await canUserAccessBrand(brandId,userId,write?'WRITE':'READ',prisma))throw nativeError('brand_access_denied',404)
  if(process.env.AMC_TRIAL_VIDEO_EDIT_ENABLED==='false')throw nativeError('trial_disabled',404)
  const brand=await prisma.brand.findUnique({where:{id:brandId},select:{id:true,parentBrandId:true}})
  if(!brand)throw nativeError('brand_access_denied',404)
  const scopeId=brand.parentBrandId||brandId,now=new Date()
  const active=await prisma.brandSubscription.findFirst({where:{brandId:{in:[...new Set([scopeId,brandId])]},status:'ACTIVE',
   AND:[{OR:[{contractStartDate:null},{contractStartDate:{lte:now}}]},{OR:[{contractEndDate:null},{contractEndDate:{gt:now}}]}]},
   orderBy:{createdAt:'desc'},select:{trialEndsAt:true,trialStartsAt:true,paidAt:true,feeWaived:true}})
  const eligible=!active||!active.paidAt&&!active.feeWaived&&!!active.trialEndsAt&&active.trialEndsAt>now&&(!active.trialStartsAt||active.trialStartsAt<=now)
  const args={brandId,scopeId,actorId:userId,eligible}
  if(write){
   if(!body||!Array.isArray(body.clips)||body.clips.length<1||body.clips.length>4||typeof body.requestKey!=='string'||
    body.confirmClipRights!==true||Object.keys(body).some(k=>!['requestKey','clips','confirmClipRights'].includes(k))||
    body.clips.some((c:any)=>!c||typeof c.assetId!=='string'||!/^\w[\w-]{0,127}$/.test(c.assetId)||
      !Number.isInteger(c.durationSec)||c.durationSec<1||c.durationSec>15))throw nativeError('trial_invalid_edit',400)
   const assets=await findAssets(brandId,body.clips.map((c:any)=>c.assetId))
   const clips=body.clips.map((c:{assetId:string;durationSec:number})=>{
    const asset=assets.find(a=>a.id===c.assetId)
    if(!asset)throw nativeError('trial_asset_unavailable',422)
    return {assetId:asset.id,url:asset.url,durationSec:c.durationSec}
   })
   return requestRemoteTrialEdit('queue',{...args,requestKey:body.requestKey,clips})
  }
  const [state,assets]=await Promise.all([requestRemoteTrialEdit('state',args),eligible?findAssets(brandId):Promise.resolve([])])
  return {...state,canSubmit:await canUserAccessBrand(brandId,userId,'WRITE',prisma),assets:assets.map(a=>({id:a.id,name:a.filename||a.id}))}
 },8192)
}
type TrialMedia={id:string;url:string;filename:string|null}
async function findAssets(brandId:string,ids?:string[]):Promise<TrialMedia[]>{
 const storage=getHuaweiObsConfig()
 if(!storage)return []
 const host=`${storage.bucket}.${storage.endpoint}`.toLowerCase()
 const rows:TrialMedia[]=await prisma.mediaAsset.findMany({where:{brandId,...(ids?{id:{in:ids}}:{}),mimeType:{in:['video/mp4','video/quicktime','video/webm']},
  sizeBytes:{gt:0,lte:50_000_000},OR:[{rightsStatus:{in:['owned','licensed','OWNED','LICENSED']}},{sourceType:'upload',uploadedBy:{not:null},rightsStatus:null}]},
  select:{id:true,url:true,filename:true},orderBy:{createdAt:'desc'},take:50})
 return rows.filter(a=>{try{const u=new URL(a.url);return u.protocol==='https:'&&u.hostname===host&&!u.port&&!u.search&&!u.hash&&
  !u.username&&!u.password&&u.pathname.startsWith(`/brands/${brandId}/assets/`)}catch{return false}})
}
export const GET=(r:Request,c:Context)=>handle(r,c,false)
export const POST=(r:Request,c:Context)=>handle(r,c,true)
