export type CalendarReference = {date:string;sourceId:string}
type MatchDay = {date:string;title:string;body:string;status:string;items:Array<{sourceId:string;title:string}>;gap:string}
type MonthDay = {date:string;title:string;status:string;count:number}
type MatchRead = {month:string;date?:string;days:(MatchDay|MonthDay)[];revision:string}

export function latestCalendarCalls<T extends {capability:string;input?:unknown}>(calls:T[]) {
  const latest=new Map<string,T>()
  for(const call of calls) {
    if(call.capability!=='amc.calendar_matches') continue
    const scope=call.input as {month?:string;date?:string}|undefined
    const key=scope?.date||scope?.month
    if(key) latest.set(key,call)
  }
  return [...latest.values()]
}

export function calendarReferenceRequest(goal:string) {
  const dateContext=/日历|月历|当天|当日|这天|那天|所选日期|选中(?:的)?日期|本月|整月|\d+\s*[月./-]\s*\d+|calendar|selected date|this day|that day|this month/i
  return dateContext.test(goal) && /对标|灵感库|爆款库|创意推荐|推荐.*(?:创意|视频|参考)|推荐结果|参考视频|inspiration|creative references?|recommend/i.test(goal)
}

/** Check explicit calendar dates independently of the assistant's chosen tool argument. */
export function requestedCalendarDates(goal:string,calendarMonth?:string,selectedDate?:string) {
  const dates=new Set<string>()
  for(const match of goal.matchAll(/(?<!\d)(?:(\d{4})[-年/.])?(\d{1,2})[-月/.](\d{1,2})(?:日|号)?(?!\d)/g)){
    const [,year,month,day]=match
    const prefix=goal.slice(0,match.index),suffix=goal.slice(match.index+match[0].length)
    if(match[0].includes('.')&&(/(?:[$¥￥€£]|SGD|USD|CNY)\s*$/i.test(prefix)||/^\s*(?:元|块|新币|新元|美元|SGD|USD|CNY)/i.test(suffix)))continue
    const mm=month.padStart(2,'0')
    const effectiveYear=year||(calendarMonth?.endsWith('-'+mm)?calendarMonth.slice(0,4):'')
    if(+month>=1&&+month<=12&&+day>=1&&+day<=31)
      dates.add((effectiveYear?effectiveYear+'-':'')+mm+'-'+day.padStart(2,'0'))
  }
  if(!dates.size&&selectedDate&&/当天|当日|这天|所选日期|选中(?:的)?日期|selected date|this day/i.test(goal))dates.add(selectedDate)
  return [...dates]
}

export function previousCalendarChoice(goal:string,previous?:CalendarReference[]) {
  if(!previous?.length || requestedCalendarDates(goal).length) return
  const match=goal.match(/第\s*([一二三123])\s*(?:条|个|支|款)|\b(first|second|third)\s+(?:one|idea|reference|video)\b/i)
  if(!match)return
  const n:Record<string,number>={'一':0,'二':1,'三':2,'1':0,'2':1,'3':2,first:0,second:1,third:2}
  return previous[n[(match[1]||match[2]).toLowerCase()]]
}

export function checkCalendarReferences(content:string,refs:CalendarReference[]|undefined,reads:MatchRead[],followUp=false,attempted=reads.length>0) {
  const rows=reads.filter(read=>read.date).flatMap(read=>read.days).filter((day):day is MatchDay=>'items' in day)
  const titles=new Set(rows.flatMap(day=>day.items.map(item=>item.title)))
  if(refs!==undefined && (!Array.isArray(refs)||refs.length>93)) return 'Invalid calendarReferences.'
  for(const ref of refs||[]) {
    const item=rows.find(day=>day.date===ref?.date)?.items.find(item=>item.sourceId===ref.sourceId)
    if(!item||!content.includes('《'+item.title+'》'))return 'Use only the exact date and source ID returned by the daily tool and quote its original title in 《》.'
  }
  if(attempted) {
    for(const [,title] of content.matchAll(/《([^》]+)》/g)) {
      if(!titles.has(title)||!refs?.some(r=>rows.some(d=>d.date===r.date&&d.items.some(i=>i.sourceId===r.sourceId&&i.title===title))))
        return 'Each quoted original must have a verified calendarReferences entry for its day.'
    }
    if(!followUp && rows.some(day=>day.items.length) && !refs?.length) return 'Include the selected original using its exact title in 《》 and bind calendarReferences.'
  }
}
