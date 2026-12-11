// Run inside the AMC service. Never export its credentials to a local machine.
import {prisma} from '../src/lib/prisma'
import {connectSync,pollSyncAuthorization,runBusinessSync,setSyncEnabled,syncStatus} from '../src/lib/lark-business-sync/service'
const [action,email,brandId]=process.argv.slice(2)
let result:unknown
try{
 if(action==='status')result=await syncStatus()
 else if(action==='run')result=await runBusinessSync('manual')
 else if(action==='poll')result=await pollSyncAuthorization()
 else if(action==='pause')result=await setSyncEnabled(false)
 else if(action==='connect'){
   if(!email||!brandId)throw Error('OWNER_EMAIL_AND_BRAND_ID_REQUIRED')
   const owner=await prisma.user.findUnique({where:{email},select:{id:true,authVersion:true,status:true,type:true,role:true}})
   if(!owner||owner.type!=='HUMAN'||owner.role!=='ADMIN'||owner.status!=='ACTIVE')throw Error('ACTIVE_HUMAN_ADMIN_REQUIRED')
   result=await connectSync({userId:owner.id,authVersion:owner.authVersion},brandId)
 }else throw Error('USE_STATUS_CONNECT_POLL_RUN_PAUSE')
 console.log('AMC_LARK_JOB '+JSON.stringify(result))
 await prisma.$disconnect();process.exit(0)
}catch(e){console.error('AMC_LARK_JOB '+JSON.stringify({error:e instanceof Error&&/^[A-Z0-9_]+$/.test(e.message)?e.message:'JOB_FAILED'}));await prisma.$disconnect();process.exit(1)}
