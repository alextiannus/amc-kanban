import { randomUUID, createHash } from 'node:crypto'
import { prisma } from './prisma'
import { contentLibraryRequest } from './promotion-strategy/clients'
import { libraryDislikes } from './creative-library'
import { authorizeBrainstorm } from './ai-native/brainstorm'
import { canUserAccessBrand } from './user-management/brandAccess'
import { nativeError } from './ai-native/contract'
import { validCalendarDate, validCalendarMonth } from './calendarNotes'

export function calendarMatchPilotBrands() {
  const value=process.env.AMC_CALENDAR_MATCH_BRANDS?.trim()
  return value==='*'?null:(value||'').split(',').map(id=>id.trim()).filter(Boolean)
}
export function calendarMatchesEnabled(brandId:string) {
  const brands=calendarMatchPilotBrands()
  return brands===null || brands.includes(brandId)
}

type MatchItem = {sourceId:string;sourceRevision:string;sourceDigest:string;title:string;platform:string;evidence:string;reason:string;adaptation:string}
type Result = {items?:MatchItem[];gap?:string;exclusions?:string}
type Day = {id:string;date:string;title:string;body:string;status:string;result:Result|null;version:number;changedAt:Date|null}
type Job = {noteId:string;noteVersion:number;brandId:string;date:string;title:string;body:string;name:string;industry:string|null;description:string|null;libraryRevision:string|null;result:Result}

export async function calendarMatchMonth(userId:string,brandId:string,month:string,date?:string) {
  if (!validCalendarMonth(month) || date!==undefined && (!validCalendarDate(date)||!date.startsWith(month+'-'))) throw nativeError('invalid_calendar_month',400)
  const access=await authorizeBrainstorm(userId,brandId)
  if(!calendarMatchesEnabled(brandId))return {brandId,month,enabled:false,days:[],canPreview:false}
  const rows:Day[]=await prisma.$queryRaw`SELECT n.id,n.date,n.title,n.body,n.version,j.status,j.result,j."changedAt"
    FROM "CalendarNote" n LEFT JOIN "CalendarNoteMatch" j ON j."noteId"=n.id
    WHERE n."brandId"=${brandId} AND n.date LIKE ${month+'-%'} AND n.body<>'' AND (${date??''}='' OR n.date=${date??''})
    ORDER BY n.date`
  const dislikes=rows.some(r=>r.status==='matched')?await libraryDislikes(prisma,brandId):new Set<string>()
  // Before a discussion cites a specific original, check the current approval and source pin.
  // A failed Content read is an availability issue, never a request for the curator.
  const selected=rows[0]
  if(date && selected?.status==='matched' && selected.result?.items?.length) {
    try{
      const {valid}=await contentLibraryRequest('calendar-pins',{items:selected.result.items.map(({sourceId,sourceRevision})=>({sourceId,sourceRevision}))})
      if(valid!==true)selected.status='pending'
    }catch{selected.status='error'}
  }
  const days=rows.map(r=>{
    const visible=(r.result?.items||[]).filter(i=>!dislikes.has(i.sourceId))
    const invalid=r.status==='matched' && visible.length!==r.result?.items?.length
    return {date:r.date,title:r.title,body:r.body,version:r.version,status:invalid&&!visible.length?'pending':r.status||'unmatched',
      items:r.status==='matched'?visible:[],gap:r.status==='gap'?r.result?.gap||'':'',changedAt:r.changedAt}
  })
  return {brandId,month,enabled:true,days,canPreview:access.canSearchLibrary}
}

export async function queueCalendarMonth(userId:string,brandId:string,month:string) {
  if(!validCalendarMonth(month)) throw nativeError('invalid_calendar_month',400)
  if(!await canUserAccessBrand(brandId,userId,'WRITE')) throw nativeError('calendar_write_denied',403)
  if(!calendarMatchesEnabled(brandId))throw nativeError('calendar_matching_disabled',409)
  // Serialize with calendar note saves so a concurrent clear cannot resurrect a job.
  await prisma.$transaction(async (tx:Pick<typeof prisma,'$queryRaw'|'$executeRaw'>)=>{
    await tx.$queryRaw`SELECT id FROM "Brand" WHERE id=${brandId} FOR UPDATE`
    await tx.$executeRaw`INSERT INTO "CalendarNoteMatch" ("noteId","noteVersion")
      SELECT id,version FROM "CalendarNote" WHERE "brandId"=${brandId} AND date LIKE ${month+'-%'} AND body<>''
      ON CONFLICT ("noteId") DO NOTHING`
    await tx.$executeRaw`UPDATE "CalendarNoteMatch" j SET "dueAt"=now(),failures=0 FROM "CalendarNote" n
      WHERE j."noteId"=n.id AND n."brandId"=${brandId} AND n.date LIKE ${month+'-%'} AND j.status='error' AND j.lease IS NULL`
  })
  return {ok:true,brandId,month}
}

export async function calendarMatchSummaries(brandId:string) {
  if(!calendarMatchesEnabled(brandId))return []
  return prisma.$queryRaw<Array<{month:string;matched:number;gaps:number;revision:string}>>`
    SELECT left(n.date,7) AS month,count(*) FILTER(WHERE j.status='matched')::int AS matched,
      count(*) FILTER(WHERE j.status='gap')::int AS gaps,
      md5(string_agg(n.date||j.status||j."changedAt"::text,',' ORDER BY n.date)) AS revision
    FROM "CalendarNoteMatch" j JOIN "CalendarNote" n ON n.id=j."noteId"
    WHERE n."brandId"=${brandId} AND j.status IN ('matched','gap') GROUP BY left(n.date,7) ORDER BY month DESC`
}

export async function runCalendarMatch() {
  const brands=calendarMatchPilotBrands()
  if(brands?.length===0)return false
  const lease=randomUUID()
  const [job]:Job[]=await prisma.$queryRaw`WITH candidate AS (
    SELECT j."noteId" FROM "CalendarNoteMatch" j JOIN "CalendarNote" n ON n.id=j."noteId"
    WHERE j."dueAt"<=now() AND (${brands===null} OR n."brandId" IN (SELECT jsonb_array_elements_text(${JSON.stringify(brands||[])}::jsonb)))
    ORDER BY j."dueAt" LIMIT 1 FOR UPDATE OF j SKIP LOCKED
  ), claimed AS (
    UPDATE "CalendarNoteMatch" j SET lease=${lease},"dueAt"=now()+interval '5 minutes'
    FROM candidate c WHERE j."noteId"=c."noteId" RETURNING j.*
  ) SELECT j.*,n.date,n.title,n.body,n."brandId",b.name,b.industry,left(b.description,600) AS description FROM claimed j
    JOIN "CalendarNote" n ON j."noteId"=n.id JOIN "Brand" b ON b.id=n."brandId"`
  if (!job) return false
  try {
    const exclude=[...await libraryDislikes(prisma,job.brandId)]
    const exclusions=createHash('sha256').update(JSON.stringify(exclude)).digest('hex')
    const prior=job.result.items||[]
    // A healthy match only needs a pin/visibility check. Re-rank on withdrawal or dislike.
    if (prior.length && prior.every(i=>!exclude.includes(i.sourceId))) {
      const checked=await contentLibraryRequest('calendar-pins',{items:prior.map(({sourceId,sourceRevision})=>({sourceId,sourceRevision}))})
      if (checked.valid===true) {
        await finishUnchanged(job,lease,'matched')
        return true
      }
    }
    const data=await contentLibraryRequest('calendar-match',{brandId:job.brandId,brandName:job.name,industry:job.industry,description:job.description,title:job.title,body:job.body,exclude,
      jobId:'calendar-'+createHash('sha256').update(job.noteId+':'+job.noteVersion).digest('hex').slice(0,32),
      ifUnchanged:job.result.gap&&job.result.exclusions===exclusions?job.libraryRevision:null})
    if (data.unchanged===true && job.result.gap) await finishUnchanged(job,lease,'gap')
    else {
      if (!Array.isArray(data.items)||data.items.length>3||typeof data.revision!=='string'||!data.items.length&&!data.gap)
        throw Error('invalid_calendar_match_response')
      const status=data.items.length?'matched':'gap'
      const result=JSON.stringify({items:data.items,gap:data.gap,exclusions})
      await prisma.$executeRaw`UPDATE "CalendarNoteMatch" SET status=${status},result=${result}::jsonb,
        "libraryRevision"=${data.revision},lease=NULL,failures=0,"changedAt"=now(),
        "dueAt"=now()+CASE WHEN ${status}='gap' THEN interval '2 minutes' ELSE interval '15 minutes' END
        WHERE "noteId"=${job.noteId} AND "noteVersion"=${job.noteVersion} AND lease=${lease}`
    }
  } catch {
    await prisma.$executeRaw`UPDATE "CalendarNoteMatch" SET status='error',lease=NULL,failures=failures+1,
      "dueAt"=CASE WHEN failures>=2 THEN 'infinity'::timestamptz ELSE now()+interval '30 seconds'*power(2,failures) END, "changedAt"=now()
      WHERE "noteId"=${job.noteId} AND lease=${lease}`
  }
  return true
}

async function finishUnchanged(job:Job,lease:string,status:'matched'|'gap') {
  await prisma.$executeRaw`UPDATE "CalendarNoteMatch" SET lease=NULL,failures=0,
    "changedAt"=CASE WHEN status<>${status} THEN now() ELSE "changedAt" END,status=${status},
    "dueAt"=now()+CASE WHEN ${status}='gap' THEN interval '2 minutes' ELSE interval '15 minutes' END
    WHERE "noteId"=${job.noteId} AND lease=${lease}`
}

export function startCalendarMatchWorker() {
  const state=globalThis as typeof globalThis & {calendarMatchTimer?:NodeJS.Timeout}
  if(state.calendarMatchTimer) return
  const tick=async()=>{
    let delay=5000
    try { if(await runCalendarMatch()) delay=100 }
    catch(error) { console.warn('[calendar-match] worker unavailable',(error as {code?:string}).code||'database_unavailable');delay=30000 }
    state.calendarMatchTimer=setTimeout(tick,delay);state.calendarMatchTimer.unref()
  }
  state.calendarMatchTimer=setTimeout(tick,1000);state.calendarMatchTimer.unref()
}
