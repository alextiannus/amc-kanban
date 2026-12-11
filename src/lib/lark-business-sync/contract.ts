export const BASE_TOKEN = 'MkwDbhd4ga15w5sDOs4lnVBWgde'
export const TABLES = { users:'tbljwxHGtPcDWWGi', orders:'tblw9WaDQZFNrNyn' } as const
export const SCOPES = 'offline_access auth:user.id:read base:table:read base:field:read base:record:read base:record:create base:record:update'
export type Row = Record<string, unknown>
export const singaporeDate = (date:Date) => new Date(date.getTime()+8*3600_000).toISOString().slice(0,10)
export function nextRun(now:Date) {
  const localDate=singaporeDate(now)
  const today=new Date(`${localDate}T02:00:00+08:00`)
  return today>now ? today : new Date(today.getTime()+86400_000)
}
export const businessDate=(now:Date)=>singaporeDate(new Date(new Date(`${singaporeDate(now)}T00:00:00+08:00`).getTime()-1))
export const text=(v:unknown):string=>typeof v==='string'?v:Array.isArray(v)?v.map(x=>typeof x==='string'?x:(x as any)?.text||'').join(''):''
export function userRows(users:any[],brands:any[],now:Date,receipts:any[]=[]):Row[] {
  const rows:Row[]=[]
  const confirmed=new Set(receipts.filter(r=>r.paidAt&&r.receivedCents>0&&r.receivedCents===r.expectedCents&&r.order?.orderType==='brand_subscription').map(r=>r.order.orderId))
  for(const user of users){
    const owned=brands.filter(b=>b.ownerId===user.id||b.owners?.some((o:any)=>o.userId===user.id))
    // Explicit user key, then brand key: distinct brands never overwrite one another.
    for(const brand of owned.length?owned:[null]){
      const row:Row={'用户ID':brand?`amc:user:${user.id}:brand:${brand.id}`:`amc:user:${user.id}`}
      if(brand)row['品牌/门店名称']=brand.name
      const subs=(brand?.subscriptions||[]).filter((s:any)=>s.createdAt<=now)
      const paid=subs.find((s:any)=>confirmed.has(s.id)&&s.status==='ACTIVE'&&!s.feeWaived&&s.totalDueUsd>0&&s.paidAt&&s.paidAt<=now&&(!s.contractEndDate||s.contractEndDate>now))
      const trial=subs.find((s:any)=>s.status==='ACTIVE'&&s.trialStartsAt&&s.trialStartsAt<=now&&s.trialEndsAt>now)
      if(paid){row['用户状态']=['付费在服'];row['在服标记']=['在服']}
      else if(trial)row['用户状态']=['试用']
      // An unverified legacy subscription is not proof of payment or nonpayment.
      else if(!subs.length)row['用户状态']=['注册未付费']
      else row['用户状态']=null
      // Clear stale sync-owned service claims after expiry; unknown is not churn.
      if(!paid){row['在服标记']=null;row['到期日期']=null}
      const end=paid?.contractEndDate
      if(end)row['到期日期']=end.toISOString()
      const country=(user.country||'').trim().toUpperCase()
      if(['SG','SINGAPORE','新加坡'].includes(country))row['市场']=['新加坡']
      if(['MY','MALAYSIA','马来西亚'].includes(country))row['市场']=['马来西亚']
      // 2027 KPI inclusion, tier, activity and content quality require approved evidence.
      rows.push(row)
    }
  }
  return rows
}
export function orderRows(subscriptions:any[],receipts:any[]):Row[]{
  const rows:Row[]=[]
  for(const sub of subscriptions){
    if(!sub.brand)continue
    const row:Row={'合同/订单号':`amc:subscription:${sub.id}`,'客户品牌':sub.brand.name,'周期月数':sub.durationMonths}
    // Legacy totalDueUsd is a historical quote field; never promote it to actual receipts.
    if(['USD','SGD'].includes(sub.currency)){
      row['币种']=[sub.currency]
      if(!sub.feeWaived)row['报价未税金额']=sub.totalDueUsd
    }
    if(sub.createdAt<new Date('2027-01-01T00:00:00+08:00'))row['计入2100份']=['测试期不计入']
    rows.push(row)
  }
  for(const r of receipts){
    if(!r.paidAt||r.receivedCents==null)continue
    const row:Row={'合同/订单号':`amc:receipt:${r.id}`,'首笔到账日期':r.paidAt.toISOString()}
    const currency=String(r.order.currency).toUpperCase()
    if(['SGD','USD','CNY'].includes(currency))row['币种']=[currency==='CNY'?'RMB':currency]
    // Gross payment is not net revenue; only exact recorded financial splits can fill revenue.
    if(r.paidAt<new Date('2027-01-01T00:00:00+08:00'))row['计入2100份']=['测试期不计入']
    rows.push(row)
  }
  return rows
}
export function planUpserts(existing:{id:string;fields:Row}[],desired:Row[],key:string){
  const map=new Map<string,{id:string;fields:Row}>()
  for(const r of existing){const k=text(r.fields[key]);if(!k)continue;if(map.has(k))throw Error('LARK_DUPLICATE_BUSINESS_KEY');map.set(k,r)}
  const seen=new Set<string>(),create:Row[]=[],update:Record<string,Row>={};let skipped=0
  for(const r of desired){const k=text(r[key]);if(!k||seen.has(k))throw Error('AMC_DUPLICATE_BUSINESS_KEY');seen.add(k)
    const old=map.get(k);if(!old){create.push(r);continue}
    const delta=Object.fromEntries(Object.entries(r).filter(([f,v])=>JSON.stringify(v)!==JSON.stringify(old.fields[f])))
    if(Object.keys(delta).length)update[old.id]=delta;else skipped++
  }
  return {create,update,skipped}
}
