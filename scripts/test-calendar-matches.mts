import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as crypto from 'node:crypto'
import ts from 'typescript'
import { PGlite } from '@electric-sql/pglite'
import { validCalendarDate,validCalendarMonth } from '../src/lib/calendarNotes.ts'
import { calendarReferenceRequest,checkCalendarReferences,requestedCalendarDates,previousCalendarChoice } from '../src/lib/ai-native/calendar-references.ts'
const db=new PGlite()
const previousToken=process.env.CONTENT_SERVICE_INTERNAL_TOKEN
try{
  const bootstrap=readFileSync('prisma/migrations/20261202000200_calendar_matches_all_brands/migration.sql','utf8')
  const calendar='2026-12'
  await db.exec(`create table "Brand"(id text primary key,name text,industry text,description text);
    create table "CalendarNote"(id text primary key,"brandId" text,date text,title text,body text,color text,version int);
    insert into "Brand" values ('pilot','Pilot'),('other','Other');
    insert into "CalendarNote" values ('legacy','pilot','2026-12-04','探店','旧计划','yellow',1);`)
  await db.exec(readFileSync('prisma/migrations/20261202000100_calendar_note_matches/migration.sql','utf8'))
  const query=async(sql:TemplateStringsArray,...args:any[])=>{
    const result=await db.query(sql.reduce((s,v,i)=>s+(i?'$'+i:'')+v,''),args)
    return result.rows
  }
  const adapter={$queryRaw:query,$executeRaw:query,$transaction:async(fn:any)=>fn(adapter)}
  let callback:(action:string,input:any)=>Promise<any>=async()=>({revision:'1',items:[],gap:'缺少逐道分镜'})
  const deps:Record<string,any>={
    'node:crypto':crypto,'./prisma':{prisma:adapter},'./promotion-strategy/clients':{contentLibraryRequest:(a:string,i:any)=>callback(a,i)},
    './creative-library':{libraryDislikes:async()=>new Set()},'./ai-native/brainstorm':{authorizeBrainstorm:async()=>({canSearchLibrary:true})},
    './user-management/brandAccess':{canUserAccessBrand:async()=>true},'./ai-native/contract':{nativeError:(s:string)=>Error(s)},
    './calendarNotes':{validCalendarMonth,validCalendarDate},
  }
  const mod={exports:{} as any}
  new Function('require','module','exports',ts.transpileModule(readFileSync('src/lib/calendarMatches.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)((s:string)=>deps[s],mod,mod.exports)
  const api=mod.exports,month=()=>api.calendarMatchMonth('user','pilot',calendar)
  assert.equal((await month()).days[0].status,'unmatched')
  await db.exec('DROP TRIGGER calendar_note_queue_match ON "CalendarNote"')
  await db.exec(bootstrap)
  assert.equal((await month()).days[0].status,'pending','legacy plans enter the queue without a click')
  assert.equal((await api.calendarMatchMonth('user','other',calendar)).enabled,true)
  await api.queueCalendarMonth('user','pilot',calendar);await api.queueCalendarMonth('user','pilot',calendar)
  assert.equal((await month()).days[0].status,'pending')
  await db.exec(`insert into "CalendarNote" values ('else','other','2026-12-05','同日','其他品牌','yellow',1);`)
  assert.equal(await api.runCalendarMatch(),true)
  assert.equal((await month()).days[0].status,'gap')
  assert.equal(await api.runCalendarMatch(),true,'a second brand is processed with no configuration')
  assert.equal(await api.runCalendarMatch(),false)
  await db.exec(bootstrap)
  assert.equal(await api.runCalendarMatch(),false,'worker restarts preserve completed results')
  const first=(await api.calendarMatchSummaries('pilot'))[0]
  assert.equal(first.gaps,1)
  process.env.CONTENT_SERVICE_INTERNAL_TOKEN='local-calendar-test'
  const route={exports:{} as any}
  const modules:Record<string,unknown>={'node:crypto':crypto,'@/lib/calendarMatches':api,'@/lib/prisma':{prisma:adapter}}
  new Function('require','module','exports',ts.transpileModule(readFileSync('src/app/api/internal/calendar-gaps/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)((key:string)=>modules[key],route,route.exports)
  const gaps=(brandIds:string[]|null,token='local-calendar-test')=>route.exports.POST(new Request('http://fixture/api/internal/calendar-gaps',{method:'POST',headers:{'x-content-service-token':token},body:JSON.stringify({brandIds})}))
  assert.equal((await gaps(null,'wrong')).status,401)
  assert.equal((await (await gaps(['pilot'])).json()).items[0].id,'legacy')
  assert.deepEqual((await (await gaps(['other'])).json()).items.map((i:any)=>i.id),['else'])
  assert.equal((await (await gaps(null)).json()).items.length,2)
  assert.deepEqual((await (await gaps([])).json()).items,[])
  await db.exec(`update "CalendarNote" set color='blue',version=2 where id='legacy';update "CalendarNoteMatch" set "dueAt"=now() where "noteId"='legacy'`)
  callback=async(_a,i)=>{assert.equal(i.ifUnchanged,'1');return {unchanged:true,revision:'1'}}
  await api.runCalendarMatch()
  assert.equal((await api.calendarMatchSummaries('pilot'))[0].revision,first.revision)
  const item={sourceId:'cre_verified',title:'原片',sourceRevision:'v1'}
  callback=async()=>({revision:'2',items:[item],gap:''})
  await db.exec(`update "CalendarNoteMatch" set "dueAt"=now() where "noteId"='legacy'`)
  await api.runCalendarMatch()
  assert.equal((await api.calendarMatchSummaries('pilot'))[0].matched,1)
  assert.deepEqual((await (await gaps(['pilot'])).json()).items,[])
  await db.exec(`update "CalendarNote" set body='新要求',version=3 where id='legacy'`)
  callback=async()=>{
    await db.exec(`update "CalendarNote" set body='更新的要求',version=4 where id='legacy'`)
    return {revision:'old',items:[item],gap:''}
  }
  await api.runCalendarMatch()
  assert.equal((await month()).days[0].status,'pending')
  callback=async()=>{throw Error('outage')}
  await api.runCalendarMatch()
  assert.equal((await month()).days[0].status,'error');assert.deepEqual(await api.calendarMatchSummaries('pilot'),[])
  assert.equal((await month()).days[0].retryState,'scheduled')
  for(let attempt=0;attempt<2;attempt++){
    await db.exec(`update "CalendarNoteMatch" set "dueAt"=now() where "noteId"='legacy'`)
    await api.runCalendarMatch()
  }
  assert.equal((await month()).days[0].retryState,'manual')
  await api.queueCalendarMonth('user','pilot',calendar)
  assert.equal((await month()).days[0].retryState,'scheduled')
  callback=async()=>({revision:'3',items:[item],gap:''})
  await api.runCalendarMatch()
  callback=async()=>{throw Error('pins unavailable')}
  assert.equal((await api.calendarMatchMonth('user','pilot',calendar,'2026-12-04')).days[0].retryState,'read_failed')
  assert.equal((await month()).days[0].status,'matched')
  await db.exec(`update "CalendarNote" set title='',body='',version=5 where id='legacy'`)
  assert.equal((await month()).days.length,0);assert.equal(await api.runCalendarMatch(),false)
  assert(calendarReferenceRequest('按12月5日的要求推荐几个视频'))
  assert.deepEqual(requestedCalendarDates('2026-12-05和12月7日参考'),['2026-12-05','12-07'])
  assert.deepEqual(requestedCalendarDates('12.5 的套餐卖 S$9.9，另有 8.8 元的配菜','2026-12'),['2026-12-05'])
  assert.deepEqual(requestedCalendarDates('按当天要求推荐视频','2026-12','2026-12-05'),['2026-12-05'])
  assert.deepEqual(requestedCalendarDates('汇总本月推荐','2026-12','2026-12-05'),[])
  assert.equal(previousCalendarChoice('用第二条细化拍法',[{date:'2026-12-05',sourceId:'a'},{date:'2026-12-05',sourceId:'b'}])?.sourceId,'b')
  const reads:any=[{month:calendar,date:'2026-12-05',days:[{date:'2026-12-05',items:[item]}]}]
  assert.equal(checkCalendarReferences('参考《原片》',[{date:'2026-12-05',sourceId:item.sourceId}],reads),undefined)
  assert(checkCalendarReferences('参考《原片》',[{date:'2026-12-04',sourceId:item.sourceId}],reads))
  assert(checkCalendarReferences('参考《编造的视频》',undefined,reads))
  await db.exec('DROP TRIGGER calendar_note_queue_match ON "CalendarNote"; DROP TABLE "CalendarNoteMatch"')
  await db.exec(bootstrap)
  assert.equal((await api.calendarMatchMonth('user','other',calendar)).days[0].status,'pending')
  assert.equal((await month()).days.length,0)
  console.log('PASS all-brand automatic backfill, fresh and pre-existing schema, restart, brand isolation, date-bound citations and note lifecycle')
}finally{if(previousToken===undefined)delete process.env.CONTENT_SERVICE_INTERNAL_TOKEN;else process.env.CONTENT_SERVICE_INTERNAL_TOKEN=previousToken
  await db.close()}
