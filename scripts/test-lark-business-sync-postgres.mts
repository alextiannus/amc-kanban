import assert from 'node:assert/strict'
import {prisma} from '../src/lib/prisma'
import {encryptSecret,decryptSecret} from '../src/lib/model-management/secrets'
import {runBusinessSync,pollSyncAuthorization,processBusinessSyncTick,setSyncEnabled} from '../src/lib/lark-business-sync/service'
import {TABLES} from '../src/lib/lark-business-sync/contract'
const fixtureUrl=new URL(process.env.DATABASE_URL||'')
assert.equal(fixtureUrl.hostname,'127.0.0.1');assert.equal(fixtureUrl.pathname,'/amc_lark_sync_test','Only the isolated local fixture database is allowed')
process.env.MODEL_CONFIG_ENCRYPTION_KEY='1'.repeat(64)
const user=await prisma.user.create({data:{email:'lark-sync-fixture@example.invalid',password:'fixture',role:'ADMIN',country:'SG'}})
const brand=await prisma.brand.create({data:{name:'Fixture brand',ownerId:user.id}})
const ledgers=new Map<string,Map<string,Record<string,unknown>>>(Object.values(TABLES).map(t=>[t,new Map()]))
let fetches=0,unknown=false,loseCreate=false
const fields:Record<string,string>={'用户ID':'text','品牌/门店名称':'text','用户状态':'select','在服标记':'select','市场':'select','到期日期':'datetime','合同/订单号':'text','客户品牌':'text','周期月数':'number','币种':'select','报价未税金额':'number','计入2100份':'select','首笔到账日期':'datetime'}
globalThis.fetch=async(url,init)=>{
 fetches++;const u=new URL(String(url)),table=u.pathname.split('/tables/')[1]?.split('/')[0],ledger=ledgers.get(table)!
 let data:any
 if(u.pathname.endsWith('/fields'))data={fields:Object.entries(fields).map(([name,type])=>({id:name,name,type,options:['注册未付费','付费在服','试用','在服','新加坡','马来西亚','USD','SGD','RMB','测试期不计入'].map(name=>({name}))}))}
 else if(u.pathname.endsWith('batch_create')){
   const rows=JSON.parse(String(init?.body)).create_records
   if(loseCreate){loseCreate=false;throw Error('network result unknown before receipt')}
   const ids=rows.map((r:any)=>{const id='rec'+ledger.size;ledger.set(id,{...r,'备注':'人工备注'});return id})
   if(unknown){unknown=false;throw Error('network result unknown after commit')}
   data={record_id_list:ids}
 }else if(u.pathname.endsWith('batch_update')){
   for(const [id,delta] of Object.entries(JSON.parse(String(init?.body)).update_records))ledger.set(id,{...ledger.get(id),...delta as any})
   data={}
 }else{
   const names=u.searchParams.getAll('field_id')
   data={fields:names,field_type_list:names.map(n=>fields[n]),data:[...ledger.values()].map(r=>names.map(n=>r[n]??null)),record_id_list:[...ledger.keys()],has_more:false}
 }
 return new Response(JSON.stringify({code:0,data}))
}
await prisma.$executeRaw`INSERT INTO "LarkBusinessSync"(id,enabled,"baseToken","ownerId","authVersion","appId","appSecretCipher","tokenCipher","expiresAt","nextRunAt") VALUES('default',TRUE,'MkwDbhd4ga15w5sDOs4lnVBWgde',${user.id},1,'fixture',${encryptSecret('fake')},${encryptSecret(JSON.stringify({access_token:'fake',refresh_token:'fake'}))},${new Date(Date.now()+3600000)},${new Date(0)})`
const first=await runBusinessSync('manual');assert.equal(first.state,'SUCCEEDED');assert.equal(first.tables.users.created,1)
const again=await runBusinessSync('manual');assert.equal(again.state,'SUCCEEDED');assert.equal(again.tables.users.created,0);assert.equal(again.tables.users.unchanged,1)
assert.equal([...ledgers.get(TABLES.users)!.values()][0]['备注'],'人工备注')
const due=await runBusinessSync('scheduled');assert.equal(due.state,'NOT_DUE')
await prisma.user.create({data:{email:'unknown@example.invalid',password:'fixture',createdAt:new Date('2026-01-01')}});unknown=true
const uncertain=await runBusinessSync('manual');assert.equal(uncertain.state,'UNKNOWN')
const reconciled=await runBusinessSync('manual');assert.equal(reconciled.state,'SUCCEEDED');assert.equal(ledgers.get(TABLES.users)!.size,2)
await prisma.user.create({data:{email:'unresolved@example.invalid',password:'fixture',createdAt:new Date('2026-01-01')}});loseCreate=true
assert.equal((await runBusinessSync('manual')).state,'UNKNOWN')
const blocked=await runBusinessSync('manual');assert.equal(blocked.error,'LARK_UNKNOWN_CREATE_REQUIRES_RECONCILIATION');assert.equal(ledgers.get(TABLES.users)!.size,2)
await prisma.user.update({where:{id:user.id},data:{status:'SUSPENDED'}})
const before=fetches,revoked=await runBusinessSync('manual');assert.equal(revoked.error,'SYNC_OWNER_AUTHORIZATION_REVOKED');assert.equal(fetches,before)
await prisma.user.update({where:{id:user.id},data:{status:'ACTIVE'}})
await prisma.$executeRaw`UPDATE "LarkBusinessSync" SET enabled=FALSE,"tokenCipher"=NULL,"expiresAt"=NULL,"deviceCipher"=${encryptSecret('fixture-device-code')},"deviceExpiresAt"=${new Date(Date.now()+600000)} WHERE id='default'`
const dataFetch=globalThis.fetch;let tokenRequests=0,failSchema=true
const authReply=()=>new Response(JSON.stringify({access_token:'fixture-access',refresh_token:'fixture-refresh',expires_in:7200,token_type:'Bearer'}))
globalThis.fetch=async(url,init)=>{
 const path=new URL(String(url)).pathname
 if(path==='/oauth/v3/token'){tokenRequests++;return authReply()}
 if(path==='/open-apis/authen/v1/user_info')return new Response(JSON.stringify({code:0,data:{open_id:'fixture-open-id'}}))
 if(path.endsWith('/fields')&&failSchema){failSchema=false;return new Response(JSON.stringify({code:99991672}),{status:403})}
 return dataFetch(url,init)
}
await assert.rejects(pollSyncAuthorization())
const [saved]:any[]=await prisma.$queryRaw`SELECT "tokenCipher","deviceCipher",enabled FROM "LarkBusinessSync" WHERE id='default'`
assert.equal(saved.deviceCipher,null);assert.equal(saved.enabled,false)
assert.equal(JSON.parse(decryptSecret(saved.tokenCipher)).refresh_token,'fixture-refresh')
assert.equal(saved.tokenCipher.includes('fixture-refresh'),false)
assert.equal((await pollSyncAuthorization())?.connected,true)
assert.equal(tokenRequests,1,'Failed schema validation reuses encrypted tokens instead of consuming a device grant twice')
// The background worker must finish a real user approval without a chat callback.
await prisma.$executeRaw`DELETE FROM "LarkBusinessSyncRun"`
await prisma.$executeRaw`UPDATE "LarkBusinessSync" SET enabled=FALSE,"authorizationPending"=TRUE,"tokenCipher"=NULL,"expiresAt"=NULL,"deviceCipher"=${encryptSecret('background-device')},"deviceExpiresAt"=${new Date(Date.now()+600000)},"nextRunAt"=${new Date(Date.now()+86400000)} WHERE id='default'`
const validationFetch=globalThis.fetch;let pendingExchange=true,backgroundWrites=0
const beforeBackground=tokenRequests
globalThis.fetch=async(url,init)=>{
 const path=new URL(String(url)).pathname
 if(path==='/oauth/v3/token'&&pendingExchange){pendingExchange=false;tokenRequests++;return new Response(JSON.stringify({error:'authorization_pending'}),{status:400})}
 if(path.endsWith('batch_create')||path.endsWith('batch_update'))backgroundWrites++
 return validationFetch(url,init)
}
assert.equal((await processBusinessSyncTick())?.state,'AUTHORIZATION_PENDING')
assert.equal(backgroundWrites,0,'No writes before the actual Lark approval')
const automatic=await processBusinessSyncTick();assert.equal(automatic?.state,'SUCCEEDED')
assert.equal(tokenRequests-beforeBackground,2)
assert.equal(ledgers.get(TABLES.users)!.size,3)
const [connected]:any[]=await prisma.$queryRaw`SELECT enabled,"authorizationPending","nextRunAt" FROM "LarkBusinessSync" WHERE id='default'`
assert.equal(connected.enabled,true);assert.equal(connected.authorizationPending,false)
assert(connected.nextRunAt>new Date())
assert.equal(new Date(connected.nextRunAt).getUTCHours(),18,'Next run is 02:00 Singapore')
const writesAfterInitial=backgroundWrites
assert.equal((await processBusinessSyncTick())?.state,'NOT_DUE');assert.equal(backgroundWrites,writesAfterInitial)
await setSyncEnabled(false)
const requestsBeforePause=fetches
assert.equal((await processBusinessSyncTick())?.state,'DISABLED')
assert.equal(fetches,requestsBeforePause,'An explicitly paused stored connection stays paused')
await prisma.$executeRaw`UPDATE "LarkBusinessSync" SET enabled=FALSE,"authorizationPending"=TRUE,"tokenCipher"=NULL,"deviceCipher"=${encryptSecret('expired-device')},"deviceExpiresAt"=${new Date(Date.now()-1000)} WHERE id='default'`
const tokensBeforeExpiry=tokenRequests
assert.equal((await processBusinessSyncTick())?.state,'AUTHORIZATION_EXPIRED');assert.equal(tokenRequests,tokensBeforeExpiry)
globalThis.fetch=async(url,init)=>{
 if(new URL(String(url)).pathname==='/oauth/v3/token'){tokenRequests++;return new Response(JSON.stringify({error:'invalid_grant'}),{status:400})}
 return validationFetch(url,init)
}
await assert.rejects(pollSyncAuthorization(),/LARK_OAUTH_INVALID_GRANT/)
assert.equal(tokenRequests,tokensBeforeExpiry+1,'Explicit completion uses the provider as the grant authority')
console.log('Background authorization: real consent gating, automatic initial sync, next 02:00, manual pause and expiry passed')
console.log('PostgreSQL sync: persistence, idempotency, schedule, unknown-write reconciliation, preserved manual fields and revocation passed')
await prisma.$disconnect();process.exit(0)
