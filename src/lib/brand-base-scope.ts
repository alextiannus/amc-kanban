/** Stable brand facts only. Store operations and dated plans have separate contexts. */
export const BRAND_BASE_SCOPE_INSTRUCTIONS='Brand Information is stable, brand-wide base information only: identity/positioning, business categories as a separate section, specific named core products/services with their characteristics, common differentiators, consumption model, long-term target audience and overall price positioning or a confirmed per-person range. Preserve named products in the brand portfolio even when availability varies by store; discuss availability separately without store-specific details in the base document. Never substitute category summaries for named core products. Recover product details from original source and audit history before asking the owner to repeat them; preserve the original evidence and product names during summarization. Never insert store addresses/contact/hours, differences or claims of universal store availability, current campaign directions, item prices or temporary offers into this base document or description. Keep store differences in the latest conversation and navigation-only reminders; keep dated directions in their month plan. Existing store metadata and original evidence remain separate and must not be deleted. Do not infer audience demographics, affordability or per-person spend from item prices; mark unknown values pending confirmation. Preserve uncertainty and do not promote research/AI suggestions into facts. If a requested detail is out of scope, discuss it in the current conversation instead of repeatedly trying to save it in Brand Information.'

export function brandBaseScopeIssues(content:string):string[]{
 const issues:string[]=[]
 if(/(?:^|\n)\s*(?:#{1,6}\s*)?(?:\*\*)?(?:门店地址|地址|营业时间|电话|门店差异|各店特色|分店特色|当期营销方向|本期营销方向|Address|Store differences|Business hours|Phone)\s*[：:*\n]/im.test(content)||/\b\d{1,5}\s+(?:[A-Za-z]+\s+){0,5}(?:Road|Rd|Street|St|Drive|Dr|Avenue|Ave|Lane|Ln|Boulevard|Blvd)\b|#\d{1,3}-\d{1,4}\b|Singapore\s+\d{6}\b/i.test(content))issues.push('store_details')
 if(/(?:门店|分店|店铺).{0,24}(?:独有|独特|区别|不同)|(?:Bugis|Jurong\s*East|Jalan\s*Besar).{0,16}(?:门店|店|独有|独特)|(?:独有|仅在|仅限).{0,16}(?:门店|分店)|store[- ]exclusive|store[- ]specific/i.test(content))issues.push('store_differences')
 if(/(?:本月|当月|本期|当期|本季度|下个月|目前).{0,20}(?:主推|推广重点|营销方向|营销目标)|主要推广.{0,20}(?:店|门店)|20\d{2}[-年](?:0?[1-9]|1[0-2])(?:月)?.{0,24}(?:主推|营销方向|推广重点)|this\s+(?:month|quarter).{0,30}(?:campaign|promot)/i.test(content))issues.push('dated_direction')
 if(/每(?:签|瓶|份|杯|串|件).{0,16}(?:S\$|\$|元)|(?:S\$|\$)\s*\d+(?:\.\d+)?\s*(?:\/|per\s+)(?:签|瓶|份|杯|串|件|skewer|bottle|item)|(?:限时优惠|折扣码|优惠券|coupon|discount\s+code)/i.test(content))issues.push('item_or_offer_price')
 return issues
}
export function assertBrandBaseScope(content:string){
 const issues=brandBaseScopeIssues(content)
 if(issues.length)throw Object.assign(Error('brand_base_scope_violation'),{code:'brand_base_scope_violation',statusCode:422,issues})
}
