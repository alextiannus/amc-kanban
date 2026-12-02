import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {prisma} from '../src/lib/prisma.ts'
import {readBrandInformation,updateBrandInformation} from '../src/lib/brand-information.ts'
import {savePlanningDocument} from '../src/lib/ai-native/planning-document.ts'
import {planningRevision} from '../src/lib/ai-native/planning-workspace-contract.ts'
const url=new URL(process.env.DATABASE_URL!);assert.equal(url.hostname,'127.0.0.1');assert(url.pathname.startsWith('/amc_lineage_test_'))
const id=randomUUID()
try{
 await prisma.user.create({data:{id,email:id+'@example.invalid',type:'HUMAN',role:'ADMIN',password:'fixture-not-login'}})
 await prisma.brand.create({data:{id,name:'Scope fixture',description:'稳定品牌介绍',address:'STORE_ADDRESS_SENTINEL',phone:'STORE_PHONE_SENTINEL'}})
 await prisma.brandKnowledge.create({data:{brandId:id,stores:[{name:'STORE_SENTINEL'}],marketingSolution:{coCreation:{marketing_plan:{content:'2026-12本月主推门店活动'}}}}})
 const before=await readBrandInformation(id);assert(!before?.content.includes('STORE_'))
 const body='## 品牌介绍\n稳定品牌事实。\n\n## 目标用户群体\n偏好自选搭配的长期客群。\n\n## 整体价位\n人均 S$20–40，待确认。'
 const receipt=await updateBrandInformation(id,id,{content:body},before!.revision);assert(receipt.saved)
 for(const patch of [{content:'门店地址：87 Beach Road'},{description:'Bugis店独有铁板产品。'}])await assert.rejects(()=>updateBrandInformation(id,id,patch,receipt.revision),/brand_base_scope_violation/)
 assert.equal((await readBrandInformation(id))?.content,body,'rejected write must not alter base')
 const workspace=await prisma.brandKnowledge.findUnique({where:{brandId:id}})
 await assert.rejects(()=>savePlanningDocument(id,id,{stage:'brand_information',action:'save',content:'本月主推门店活动。',expectedRevision:planningRevision(workspace!.marketingSolution)}),/brand_base_scope_violation/)
 await savePlanningDocument(id,id,{stage:'marketing_plan',action:'save',content:'2026-12本月主推门店活动。',expectedRevision:planningRevision(workspace!.marketingSolution)})
 const after=await prisma.brand.findUnique({where:{id},include:{knowledge:true}})
 assert.equal(after!.address,'STORE_ADDRESS_SENTINEL');assert.equal(after!.phone,'STORE_PHONE_SENTINEL');assert.deepEqual(after!.knowledge!.stores,[{name:'STORE_SENTINEL'}]);assert.equal((await readBrandInformation(id))?.content,body)
 assert.equal(await prisma.auditLog.count({where:{resourceId:id,action:'BRAND_INFORMATION_UPDATED'}}),1)
 console.log('PASS PostgreSQL brand base scope: native/document writes fenced, rejection atomic, separate month plan and store data preserved')
}finally{await prisma.auditLog.deleteMany({where:{resourceId:id}});await prisma.brand.deleteMany({where:{id}});await prisma.user.deleteMany({where:{id}});await prisma.$disconnect()}
