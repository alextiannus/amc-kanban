import { nativeHttp } from '@/lib/ai-native/http'
import { calendarMatchMonth, queueCalendarMonth } from '@/lib/calendarMatches'
type Context = {params:Promise<{id:string}>}
export async function GET(request:Request,context:Context) {
  const {id}=await context.params
  const q=new URL(request.url).searchParams
  return nativeHttp(request,async user=>{
    const date=q.get('date')??undefined
    const result=await calendarMatchMonth(user,id,q.get('month')||'',date)
    if(date)return result
    return {...result,days:result.days.map(({date,title,status,version,items})=>({date,title,status,version,count:items.length}))}
  })
}
export async function POST(request:Request,context:Context) {
  const {id}=await context.params
  return nativeHttp(request,(user,input)=>queueCalendarMonth(user,id,input.month))
}
