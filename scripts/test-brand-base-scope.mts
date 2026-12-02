import assert from 'node:assert/strict'
import {brandBaseScopeIssues,assertBrandBaseScope} from '../src/lib/brand-base-scope.ts'
import {brandInformationText} from '../src/lib/brand-information-document.ts'
for(const text of ['## 目标用户群体\n偏好自选串串的消费者。\n## 整体价位\n人均 S$20–40，待确认。','品牌主打四川及重庆风味，按签计价，锅底单独收费。','整体价位待确认，不根据单品价格推算人均。'])assert.doesNotThrow(()=>assertBrandBaseScope(text))
for(const text of ['地址：87 Beach Road, Singapore 189685','Bugis门店独有铁板产品。','Jurong East独有老妈锅底。','目前主要推广Bugis店。','本月主推到店活动。','2026-12营销方向：团购。','每签 S$0.45','S$12 per bottle','## 门店差异\n店铺内容。'])assert.throws(()=>assertBrandBaseScope(text),/brand_base_scope_violation/,text)
assert(brandBaseScopeIssues('## 目标用户群体\n长期客群。').length===0)
const projected=brandInformationText({name:'Fixture',description:'稳定品牌介绍',industry:'餐饮',market:'SG',address:'STORE_ADDRESS_SENTINEL',businessHours:'STORE_HOURS_SENTINEL',merchantInformation:{content:'INTERVIEW_SENTINEL'},researchInformation:{content:'RESEARCH_SENTINEL'}})
for(const source of ['STORE_ADDRESS_SENTINEL','STORE_HOURS_SENTINEL','INTERVIEW_SENTINEL','RESEARCH_SENTINEL'])assert(!projected.includes(source))
assert(projected.includes('目标用户群体'));assert(projected.includes('整体价位'));assert(projected.includes('待确认'))
console.log('PASS brand base scope: stable audience/range retained, addresses/store differences/dated directions/item prices rejected, sources remain separate')
