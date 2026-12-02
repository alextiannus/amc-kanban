import { timingSafeEqual } from 'node:crypto'
import { calendarMatchPilotBrands } from '@/lib/calendarMatches'
import { prisma } from '@/lib/prisma'

// Content resolves the signed lab identity and current create grant before sending its brand scope.
export async function POST(request:Request) {
  const expected=Buffer.from(process.env.CONTENT_SERVICE_INTERNAL_TOKEN?.trim()||'')
  const actual=Buffer.from(request.headers.get('x-content-service-token')||'')
  if(!expected.length||actual.length!==expected.length||!timingSafeEqual(expected,actual))return Response.json({error:'Unauthorized'},{status:401})
  const input=await request.json().catch(()=>null)
  if(!input || input.brandIds!==null && (!Array.isArray(input.brandIds)||!input.brandIds.every((id:unknown)=>typeof id==='string')) ||
    input.after!=null && (typeof input.after!=='string'||input.after.length>200))return Response.json({error:'Invalid scope'},{status:400})
  const pilot=calendarMatchPilotBrands()
  const scope=pilot===null?input.brandIds:pilot.filter(id=>input.brandIds===null||input.brandIds.includes(id))
  const rows=await prisma.$queryRaw<Array<{id:string;brand:string;date:string;title:string;body:string;gap:string}>>`SELECT n.id,b.name AS brand,n.date,n.title,n.body,j.result->>'gap' AS gap
    FROM "CalendarNoteMatch" j JOIN "CalendarNote" n ON n.id=j."noteId" JOIN "Brand" b ON b.id=n."brandId"
    WHERE j.status='gap' AND (${scope===null} OR n."brandId" IN (SELECT jsonb_array_elements_text(${JSON.stringify(scope||[])}::jsonb)))
    AND n.id>${input.after??''} ORDER BY n.id LIMIT 51`
  const items=rows.slice(0,50)
  return Response.json({items,next:rows.length>50?items[49].id:null},{headers:{'Cache-Control':'no-store'}})
}
