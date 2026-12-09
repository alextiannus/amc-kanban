import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const require=createRequire(import.meta.url), ts=require(process.env.TYPESCRIPT_ROOT||'typescript');
const path='../src/app/api/internal/growth/outlet-report-email/route.ts';
const source=readFileSync(new URL(path,import.meta.url),'utf8');
const {outputText,diagnostics}=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS},reportDiagnostics:true});
assert.deepEqual(diagnostics,[]);
const exports={}, token='synthetic-test-key', now=String(Math.floor(Date.now()/1000));
const sent=[];
let from='contact@immedi.ai';
const mail={getSmtpConfig:async()=>({from,fromName:'AMC Team'}),sendEmail:async options=>{sent.push(options);return {success:true};}};
vm.runInNewContext(outputText,{exports,Buffer,URL,JSON,process:{env:{CONTENT_SERVICE_INTERNAL_TOKEN:token}},require:id=>id==='next/server'?{NextResponse:{json:(...a)=>Response.json(...a)}}:id==='@/lib/email'?mail:require(id)});
const draft={
  jobId:'00000000-0000-0000-0000-123456789abc', access:'fake-test-not-active-abcdefghijklmnopqrstuvwxy', to:from,
  brand:'KUANZHAI KITCHEN', outlet:'47 Jln Pemimpin',language:'zh'
};
function request(data, sign=true) {
  const raw=JSON.stringify(data);
  const digest=createHmac('sha256',sign?token:'wrong-key').update('AMC:Growth:outlet-report-mail:v1\n'+now+'\n'+raw).digest('hex');
  return new Request('https://sender.invalid',{method:'POST',headers:{'x-amc-mail-signature':digest,'x-amc-mail-timestamp':now},body:raw});
}
assert.equal((await exports.POST(request(draft,false))).status,401);
assert.equal((await exports.POST(request({...draft,to:'not-approved@example.invalid'}))).status,400);
from='other@example.invalid';assert.equal((await exports.POST(request(draft))).status,503);
assert.deepEqual(sent,[]);
from='contact@immedi.ai';
assert.equal((await exports.POST(request(draft))).status,202);
assert.equal(sent[0].to,'contact@immedi.ai');
assert.equal(sent[0].subject,'【AMC】KUANZHAI KITCHEN 门店调研报告');
assert.match(sent[0].text,/^47 Jln Pemimpin 门店的调研报告已完成。请打开报告查看门店现状和这周可以先做的事。/);
assert.match(sent[0].html,/https:\/\/amc\.immedi\.ai\/assessment\//);
console.log('PASS: signed internal transport, exact available sender and test recipient, and reviewed email copy');

