import assert from 'node:assert/strict'
import {createHmac,randomUUID} from 'node:crypto'
import {createServer} from 'node:net'
import {once} from 'node:events'
const db=new URL(process.env.DATABASE_URL || '')
assert.equal(db.hostname,'127.0.0.1');assert.equal(db.port,'55641');assert.equal(db.pathname,'/insight_mail_test')
process.env.AMC_INSIGHT_MAIL_TOKEN='isolated-mail-gateway-test-token-abcdefghij'
const accepted:string[]=[]
const smtp=createServer(socket=>{
 socket.setEncoding('utf8');socket.write('220 local.test ESMTP\r\n')
 let buf='',data=false, message=''
 socket.on('data',chunk=>{
  buf+=chunk
  while(buf.includes('\r\n')){
   const end=buf.indexOf('\r\n'),line=buf.slice(0,end);buf=buf.slice(end+2)
   if(data){
    if(line==='.') {data=false;accepted.push(message);message='';socket.write('250 recorded\r\n')}
    else message+=line+'\n'
   } else if (/^(EHLO|HELO) /i.test(line)) socket.write('250 local.test\r\n')
   else if (/^DATA$/i.test(line)){data=true;socket.write('354 End with dot\r\n')}
   else if (/^QUIT$/i.test(line))socket.end('221 bye\r\n')
   else socket.write('250 ok\r\n')
  }
 })
})
smtp.listen(0,'127.0.0.1');await once(smtp,'listening')
const port=(smtp.address() as {port:number}).port
const {prisma}=await import('../src/lib/prisma')
const {GET,POST}=await import('../src/app/api/internal/website-insight-email/route')
try {
 await prisma.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS "SystemConfig" ("id" text PRIMARY KEY,"smtpHost" text,"smtpPort" integer,"smtpSecure" boolean,"smtpUser" text,"smtpPassword" text,"smtpFrom" text,"smtpFromName" text)')
 await prisma.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS "IdempotencyRecord" ("id" text PRIMARY KEY,"scope" text NOT NULL,"key" text NOT NULL,"requestHash" text NOT NULL,"statusCode" integer,"response" jsonb,"expiresAt" timestamp NOT NULL,"createdAt" timestamp NOT NULL DEFAULT now(),"updatedAt" timestamp NOT NULL,UNIQUE("scope","key"))')
 await prisma.$executeRaw`INSERT INTO "SystemConfig" ("id","smtpHost","smtpPort","smtpSecure","smtpFrom") VALUES ('default','127.0.0.1',${port},false,'sender@example.test') ON CONFLICT ("id") DO UPDATE SET "smtpPort"=EXCLUDED."smtpPort"`
 const endpoint='http://127.0.0.1/api/internal/website-insight-email'
 const payload={job:randomUUID(),deliveryKey:randomUUID(),email:'review@example.test',lang:'en',kind:'report',access:'f'.repeat(43)}
 const make=(method:string,body='',valid=true)=>{
  const t=Math.floor(Date.now()/1000).toString()
  const mac=createHmac('sha256',process.env.AMC_INSIGHT_MAIL_TOKEN!).update(method+'\n'+t+'\n'+body).digest('hex')
  return new Request(endpoint,{method,headers:{'content-length':String(Buffer.byteLength(body)),'x-amc-insight-time':t,'x-amc-insight-signature':valid?mac:'0'.repeat(64)},body:method==='POST'?body:undefined})
 }
 assert.equal((await (await GET(make('GET'))).json()).state,'ready')
 assert.equal((await POST(make('POST',JSON.stringify(payload),false))).status,401)
 assert.equal((await (await POST(make('POST',JSON.stringify(payload)))).json()).state,'sent')
 assert.equal((await (await POST(make('POST',JSON.stringify(payload)))).json()).state,'sent')
 assert.equal(accepted.length,1)
 assert.match(accepted[0],/Your AMC AI Insight Report is ready/)
 assert.match(accepted[0],/To: review@example.test/)
 assert.match(accepted[0],/amc.immedi.ai\/services\/ai-insight-download.html/)
 assert.equal((await POST(make('POST',JSON.stringify({...payload,email:'different@example.test'})))).status,409)
 assert.equal(accepted.length,1)
 console.log('Existing SMTP gateway: signed request, real local SMTP receipt, wrong signature rejected, recipient binding and duplicate prevention passed')
} finally { await prisma.$disconnect();smtp.close() }
