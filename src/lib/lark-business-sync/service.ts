import {randomUUID} from 'node:crypto'
import {Pool,type PoolClient} from 'pg'
import {prisma} from '../prisma'
import {encryptSecret,decryptSecret} from '../model-management/secrets'
import {LarkProvider,isLarkError} from '../lark-documents/provider'
import {BASE_TOKEN,TABLES,nextRun,businessDate,planUpserts,userRows,orderRows,type Row,text} from './contract'
import {BusinessBase,deviceRequest,exchange} from './provider'
import {ignoredHistoricalSubscriptionIds} from '../integrations/immediIgnoredSubscriptions'
const state=globalThis as typeof globalThis & {businessSyncPool?:Pool;businessSyncTimer?:ReturnType<typeof setInterval>;businessSyncRunning?:boolean}
function pool(){return state.businessSyncPool??=new Pool({connectionString:process.env.DATABASE_URL,max:1,connectionTimeoutMillis:10000,idleTimeoutMillis:10000})}
async function locked<T>(run:(c:PoolClient)=>Promise<T>){
  const c=await pool().connect()
  // An open session advisory lock serializes all config, refresh and sync operations across instances.
  let lost=false;const onError=()=>{lost=true};c.on('error',onError)
  try{const r=await c.query('SELECT pg_try_advisory_lock(112512,211) AS acquired');if(!r.rows[0].acquired)return null
    return await run(c)
  }finally{if(!lost)await c.query('SELECT pg_advisory_unlock(112512,211)').catch(()=>{});c.off('error',onError);c.release(lost)}
}
async function config(c:PoolClient){return (await c.query('SELECT * FROM "LarkBusinessSync" WHERE id=$1',['default'])).rows[0]}
async function owner(c:PoolClient,row:any){
  const r=await c.query('SELECT status,role,type,"authVersion" FROM "User" WHERE id=$1',[row.ownerId]),u=r.rows[0]
  if(!u||u.status!=='ACTIVE'||u.role!=='ADMIN'||u.type!=='HUMAN'||u.authVersion!==row.authVersion)throw Error('SYNC_OWNER_AUTHORIZATION_REVOKED')
}
export async function syncStatus(){
  const rows=await prisma.$queryRaw`SELECT "authorizationPending","enabled","baseToken","ownerId","appId","expiresAt","nextRunAt","lastRun","deviceExpiresAt",("tokenCipher" IS NOT NULL) AS connected FROM "LarkBusinessSync" WHERE id='default'`
  const runs=await prisma.$queryRaw`SELECT * FROM "LarkBusinessSyncRun" ORDER BY "startedAt" DESC LIMIT 10`
  return {schedule:'02:00',timezone:'Asia/Singapore',config:rows[0]||null,runs}
}
export async function connectSync(actor:{userId:string;authVersion:number},brandId:string){
  return locked(async c=>{
    const brand=await prisma.brand.findUnique({where:{id:brandId},select:{larkAppId:true,larkAppSecret:true}})
    if(!brand?.larkAppId||!brand.larkAppSecret)throw Error('LARK_APPLICATION_NOT_CONFIGURED')
    const secret=brand.larkAppSecret.startsWith('v1.')?decryptSecret(brand.larkAppSecret):brand.larkAppSecret
    const device=await deviceRequest(brand.larkAppId,secret)
    await c.query(`INSERT INTO "LarkBusinessSync" ("authorizationPending",id,"baseToken","ownerId","authVersion","appId","appSecretCipher","deviceCipher","deviceExpiresAt","nextRunAt") VALUES (TRUE,'default',$1,$2,$3,$4,$5,$6,$7,$8)
      ON CONFLICT(id) DO UPDATE SET "authorizationPending"=TRUE,enabled=FALSE,"ownerId"=EXCLUDED."ownerId","authVersion"=EXCLUDED."authVersion","appId"=EXCLUDED."appId","appSecretCipher"=EXCLUDED."appSecretCipher","deviceCipher"=EXCLUDED."deviceCipher","deviceExpiresAt"=EXCLUDED."deviceExpiresAt","tokenCipher"=NULL,"expiresAt"=NULL,"updatedAt"=NOW()`,[BASE_TOKEN,actor.userId,actor.authVersion,brand.larkAppId,encryptSecret(secret),encryptSecret(device.deviceCode),new Date(Date.now()+device.expiresIn*1000),new Date()])
    return {verificationUrl:device.url,expiresIn:device.expiresIn}
  })
}
async function saveToken(c:PoolClient,d:any){
  await c.query('UPDATE "LarkBusinessSync" SET "tokenCipher"=$1,"expiresAt"=$2,"deviceCipher"=NULL,"deviceExpiresAt"=NULL,"updatedAt"=NOW() WHERE id=$3',[encryptSecret(JSON.stringify(d)),new Date(Date.now()+d.expires_in*1000),'default'])
}
async function accessToken(c:PoolClient,row:any){
  const old=JSON.parse(decryptSecret(row.tokenCipher))
  if(new Date(row.expiresAt).getTime()>Date.now()+120000)return old.access_token as string
  const d=await exchange(row.appId,decryptSecret(row.appSecretCipher),{grant_type:'refresh_token',refresh_token:old.refresh_token})
  if(!d)throw Error('LARK_PERSONAL_AUTHORIZATION_REQUIRED')
  await saveToken(c,d);return d.access_token as string
}
export async function pollSyncAuthorization(){
  return locked(async c=>{
    const row=await config(c);if(!row)return {connected:false}
    await owner(c,row)
    let credentials:any
    if(row.deviceCipher){
      credentials=await exchange(row.appId,decryptSecret(row.appSecretCipher),{grant_type:'urn:ietf:params:oauth:grant-type:device_code',device_code:decryptSecret(row.deviceCipher)})
      if(!credentials)return {connected:false,pending:true}
      // A device grant is single-use. Persist successful tokens before any
      // separate identity/schema call, so a transient validation failure is recoverable.
      await saveToken(c,credentials)
    }else{
      if(!row.tokenCipher)return {connected:false}
      if(row.enabled)return {connected:true}
      await accessToken(c,row)
      credentials=JSON.parse(decryptSecret((await config(c)).tokenCipher))
    }
    if(!credentials.refresh_token)throw Error('LARK_OFFLINE_AUTHORIZATION_REQUIRED')
    const identity=await new LarkProvider().identity(credentials.access_token)
    await new BusinessBase(credentials.access_token).fields(TABLES.users)
    await c.query('UPDATE "LarkBusinessSync" SET "tokenCipher"=$1,"authorizationPending"=FALSE,enabled=TRUE,"nextRunAt"=$2,"updatedAt"=NOW() WHERE id=$3',[encryptSecret(JSON.stringify({...credentials,openId:identity.open_id})),new Date(),'default'])
    await prisma.auditLog.create({data:{actorId:row.ownerId,actorType:'HUMAN',action:'LARK_BUSINESS_SYNC_CONNECTED',resourceType:'LarkBusinessSync',resourceId:BASE_TOKEN,newValue:{appId:row.appId,openId:identity.open_id}}})
    return {connected:true}
  })
}
export async function setSyncEnabled(enabled:boolean){return locked(async c=>{await c.query('UPDATE "LarkBusinessSync" SET enabled=$1,"authorizationPending"=FALSE,"updatedAt"=NOW() WHERE id=$2',[enabled,'default']);return {enabled}})}

const gaps=[
  '渠道伙伴、销售归属、主理人补贴、激励核定：AMC无已核实映射，保留人工维护。',
  '净回款、GST、媒体预算及退款：现有支付收据未包含完整净额拆分，不推算AMC服务费收入。',
  '注册/品牌台账不自动计入2027用户目标；订阅套餐与KPI档位未确认映射。',
  '续约率、内容达标、活跃度与2027目标实绩：未建立完整证据链，不填零、不覆盖。',
]
async function snapshot(cutoff:Date){
  return prisma.$transaction(async(tx:any)=>{
    const users=await tx.user.findMany({where:{type:'HUMAN',createdAt:{lt:cutoff}},select:{id:true,country:true}})
    const brands=await tx.brand.findMany({where:{createdAt:{lt:cutoff}},select:{id:true,name:true,ownerId:true,owners:{select:{userId:true}},subscriptions:{where:{createdAt:{lt:cutoff},id:{notIn:ignoredHistoricalSubscriptionIds}},orderBy:{createdAt:'desc'},select:{id:true,status:true,feeWaived:true,totalDueUsd:true,paidAt:true,createdAt:true,contractEndDate:true,trialStartsAt:true,trialEndsAt:true}}}})
    const subscriptions=await tx.brandSubscription.findMany({where:{createdAt:{lt:cutoff},id:{notIn:ignoredHistoricalSubscriptionIds}},select:{id:true,createdAt:true,currency:true,feeWaived:true,totalDueUsd:true,durationMonths:true,brand:{select:{name:true}}}})
    const receipts=await tx.paymentReceipt.findMany({where:{paidAt:{lt:cutoff}},select:{id:true,paidAt:true,expectedCents:true,receivedCents:true,order:{select:{currency:true,orderType:true,orderId:true}}}})
    return {users,brands,subscriptions,receipts}
  },{isolationLevel:'RepeatableRead',timeout:30000})
}
async function applyRows(c:PoolClient,api:BusinessBase,table:string,key:string,rows:Row[],runId:string){
  const fields=await api.fields(table),names=[...new Set(rows.flatMap(r=>Object.keys(r)).concat(key))]
  for(const name of names){const field=fields.find(f=>f.name===name);if(!field)throw Error('LARK_SCHEMA_CHANGED')
    for(const row of rows){const v=row[name];if(v!==undefined&&Array.isArray(v)&&field.type==='select'&&v.some(x=>!field.options?.some(o=>o.name===x)))throw Error('LARK_OPTION_CHANGED')}
  }
  const existing=await api.records(table,names),plan=planUpserts(existing,rows,key)
  // An interrupted/unknown creation is never blindly recreated, even after a process restart.
  const pending=await c.query(`SELECT summary FROM "LarkBusinessSyncRun" WHERE state IN ('RUNNING','UNKNOWN','FAILED') AND id<>$1 AND summary->>'pendingTable'=$2`,[runId,table])
  const foundKeys=new Set(existing.map(r=>text(r.fields[key])))
  for(const old of pending.rows)for(const k of old.summary.pendingKeys||[])if(!foundKeys.has(k))throw Error('LARK_UNKNOWN_CREATE_REQUIRES_RECONCILIATION')
  for(let i=0;i<plan.create.length;i+=200){
    const batch=plan.create.slice(i,i+200)
    await c.query('UPDATE "LarkBusinessSyncRun" SET summary=$1 WHERE id=$2',[{pendingTable:table,pendingKeys:batch.map(r=>r[key])},runId])
    await api.create(table,batch)
    await c.query('UPDATE "LarkBusinessSyncRun" SET summary=$1 WHERE id=$2',[{},runId])
  }
  const updates=Object.entries(plan.update)
  for(let i=0;i<updates.length;i+=200){await c.query('SELECT 1');await api.update(table,Object.fromEntries(updates.slice(i,i+200)))}
  const actual=await api.records(table,names),verified=planUpserts(actual,rows,key)
  if(verified.create.length||Object.keys(verified.update).length)throw Error('LARK_READBACK_NOT_VERIFIED')
  return {sourceRows:rows.length,created:plan.create.length,updated:updates.length,unchanged:plan.skipped,verified:rows.length}
}
export async function runBusinessSync(trigger:'scheduled'|'manual'='scheduled',clock=new Date()){
  return locked(async c=>{
    const row=await config(c)
    if(!row?.enabled)return {state:'DISABLED'}
    if(trigger==='scheduled'&&new Date(row.nextRunAt)>clock)return {state:'NOT_DUE'}
    const runId=randomUUID(),date=businessDate(clock)
    await c.query(`INSERT INTO "LarkBusinessSyncRun"(id,"businessDate",trigger) VALUES($1,$2,$3)`,[runId,date,trigger])
    let summary:any={runId,businessDate:date,timezone:'Asia/Singapore',gaps}
    try{
      await owner(c,row)
      const token=await accessToken(c,row),api=new BusinessBase(token)
      // Current valid ledger snapshot, with a consistent explicit cutoff; no invented historical state.
      const cutoff=new Date(),source=await snapshot(cutoff)
      summary.cutoff=cutoff.toISOString()
      summary.tables={users:await applyRows(c,api,TABLES.users,'用户ID',userRows(source.users,source.brands,cutoff,source.receipts),runId),orders:await applyRows(c,api,TABLES.orders,'合同/订单号',orderRows(source.subscriptions,source.receipts),runId)}
      summary={...summary,state:'SUCCEEDED',verified:true}
      await c.query('UPDATE "LarkBusinessSyncRun" SET state=$1,"finishedAt"=NOW(),summary=$2 WHERE id=$3',['SUCCEEDED',summary,runId])
      await c.query('UPDATE "LarkBusinessSync" SET "lastRun"=$1,"nextRunAt"=$2,"updatedAt"=NOW() WHERE id=$3',[summary,nextRun(clock),'default'])
      console.info('[AMC Lark business sync]',JSON.stringify(summary));return summary
    }catch(error){
      const code=isLarkError(error)?error.code:error instanceof Error&&/^[A-Z0-9_]+$/.test(error.message)?error.message:'BUSINESS_SYNC_FAILED'
      const definiteRejection=isLarkError(error)&&error.status>=400&&error.status<500&&error.code.startsWith('LARK_API_')
      const pending=definiteRejection?{}:(await c.query('SELECT summary FROM "LarkBusinessSyncRun" WHERE id=$1',[runId])).rows[0]?.summary||{}
      summary={...summary,...pending,state:pending.pendingKeys?'UNKNOWN':'FAILED',verified:false,error:code}
      await c.query('UPDATE "LarkBusinessSyncRun" SET state=$1,"finishedAt"=NOW(),summary=$2 WHERE id=$3',[summary.state,summary,runId])
      await c.query('UPDATE "LarkBusinessSync" SET "lastRun"=$1,"nextRunAt"=$2,"updatedAt"=NOW() WHERE id=$3',[summary,new Date(Date.now()+15*60000),'default'])
      console.warn('[AMC Lark business sync]',JSON.stringify({runId,state:summary.state,error:code}));return summary
    }
  })
}
// Completion is driven by the user approving in Lark, never by a chat reply.
// The due timestamp survives a restart between token persistence and first sync.
export async function processBusinessSyncTick(clock=new Date()){
  const rows=await prisma.$queryRaw`SELECT enabled,"authorizationPending",("deviceCipher" IS NOT NULL) AS pending,("tokenCipher" IS NOT NULL) AS stored,"deviceExpiresAt" FROM "LarkBusinessSync" WHERE id='default'`
  const row=rows[0]
  if(!row)return {state:'DISABLED'}
  let runClock=clock
  if(!row.enabled&&row.authorizationPending){
    if(!row.pending&&!row.stored)return {state:'AUTHORIZATION_REQUIRED'}
    if(row.pending&&(!row.deviceExpiresAt||new Date(row.deviceExpiresAt)<=clock))return {state:'AUTHORIZATION_EXPIRED'}
    const authorization=await pollSyncAuthorization()
    if(!authorization?.connected)return {state:'AUTHORIZATION_PENDING'}
    runClock=new Date(Math.max(clock.getTime(),Date.now()))
  }
  return runBusinessSync('scheduled',runClock)
}
export function startBusinessSyncWorker(){
  if(state.businessSyncTimer)return
  const tick=async()=>{if(state.businessSyncRunning)return;state.businessSyncRunning=true
    try{await processBusinessSyncTick()}catch{console.warn('[AMC Lark business sync] worker unavailable; retry next minute')}
    finally{state.businessSyncRunning=false}}
  state.businessSyncTimer=setInterval(()=>void tick(),60000);state.businessSyncTimer.unref();void tick()
}
