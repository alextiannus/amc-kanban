import assert from 'node:assert/strict'
import {nextRun,businessDate,userRows,orderRows,planUpserts} from '../src/lib/lark-business-sync/contract.ts'
const now=new Date('2026-12-11T18:00:00+08:00')
assert.equal(nextRun(now).toISOString(),'2026-12-11T18:00:00.000Z')
assert.equal(nextRun(new Date('2026-12-12T02:00:00+08:00')).toISOString(),'2026-12-12T18:00:00.000Z')
assert.equal(businessDate(now),'2026-12-10')
assert.equal(nextRun(new Date('2026-12-11T01:59:00+08:00')).toISOString(),'2026-12-10T18:00:00.000Z')
const users=[{id:'u',country:'SG'},{id:'v',country:null}]
const brands=[{id:'a',name:'A',ownerId:'u',subscriptions:[]},{id:'b',name:'B',ownerId:'u',subscriptions:[{status:'ACTIVE',feeWaived:true,createdAt:new Date('2026-01-01')}]}]
const rows=userRows(users,brands,now)
assert.equal(rows.length,3);assert.equal(new Set(rows.map(r=>r['用户ID'])).size,3)
assert.deepEqual(rows[0]['用户状态'],['注册未付费']);assert.equal(rows[1]['用户状态'],null)
assert.equal(rows[1]['计入用户数2000'],undefined);assert.equal(rows[1]['订阅档'],undefined)
const expired=userRows([{id:'u'}],[{id:'a',name:'A',ownerId:'u',subscriptions:[{status:'ACTIVE',feeWaived:false,totalDueUsd:100,paidAt:new Date('2026-01-01'),createdAt:new Date('2026-01-01'),contractEndDate:new Date('2026-02-01')}]}],now)[0]
assert.equal(expired['在服标记'],null);assert.equal(expired['用户状态'],null)
const ordered=orderRows([{id:'s',brand:{name:'A'},createdAt:now,currency:'USD',totalDueUsd:100,durationMonths:3}], [{id:'r',paidAt:now,receivedCents:10900,order:{currency:'SGD'}}])
assert.equal(ordered.length,2);assert.equal(ordered[0]['报价未税金额'],100);assert.equal(ordered[0]['应收金额'],undefined);
assert.equal(orderRows([{id:'waived',brand:{name:'A'},createdAt:now,currency:'SGD',totalDueUsd:100,durationMonths:3,feeWaived:true}],[])[0]['报价未税金额'],undefined);
assert.equal(ordered[0]['实收净回款'],undefined);assert.equal(ordered[1]['AMC服务费收入(计入)'],undefined)
assert.deepEqual(ordered[0]['计入2100份'],['测试期不计入'])
assert.equal(orderRows([], [{paidAt:null,receivedCents:100,order:{currency:'USD'}}]).length,0)
const old=[{id:'rec1',fields:{'用户ID':'u','品牌/门店名称':'Old','备注':'人工审批'}}]
const desired=[{'用户ID':'u','品牌/门店名称':'New'}]
const plan=planUpserts(old,desired,'用户ID')
assert.deepEqual(plan.update,{rec1:{'品牌/门店名称':'New'}})
assert.equal(planUpserts([{id:'rec1',fields:{...desired[0],'备注':'保持'}}],desired,'用户ID').skipped,1)
assert.throws(()=>planUpserts([...old,...old],desired,'用户ID'),/DUPLICATE/)
assert.throws(()=>planUpserts([], [...desired,...desired],'用户ID'),/DUPLICATE/)
console.log('Lark business sync: schedule, evidence boundaries, duplicate protection and manual-field preservation passed')

const active={id:'s-paid',status:'ACTIVE',feeWaived:false,totalDueUsd:100,paidAt:new Date('2026-01-01'),createdAt:new Date('2026-01-01'),contractEndDate:new Date('2027-02-01')}
const paidBrand=[{id:'a',name:'A',ownerId:'u',subscriptions:[active]}]
assert.equal(userRows([{id:'u'}],paidBrand,now)[0]['用户状态'],null,'Admin activation timestamp is not a payment receipt')
assert.deepEqual(userRows([{id:'u'}],paidBrand,now,[{paidAt:new Date('2026-01-01'),expectedCents:10900,receivedCents:10900,order:{orderType:'brand_subscription',orderId:'s-paid'}}])[0]['用户状态'],['付费在服'])
