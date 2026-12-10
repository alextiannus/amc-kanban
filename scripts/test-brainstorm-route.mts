import * as browseContext from '../src/lib/ai-native/brainstorm-context.ts'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import ts from 'typescript'
import {nativeError} from '../src/lib/ai-native/contract.ts'
let auth:any=null,origin=true,calls:any[]=[]
const load=(file:string,deps:any)=>{const mod={exports:{} as any};new Function('require','module','exports',ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)((key:string)=>{assert(key in deps,key);return deps[key]},mod,mod.exports);return mod.exports}
const http=load('src/lib/ai-native/http.ts',{'../user-management/auth':{resolveSessionOrApiKey:async()=>auth},'../role-permissions/request-origin':{allowedRoleWriteOrigin:()=>origin}})
const service=Object.fromEntries(['continueBrainstorm','copyBrainstorm','listBrainstorm','refreshBrainstorm','decideBrainstorm','replicateBrainstorm','dismissCalendarCreative','decideSavedBrainstorm'].map(name=>[name,async(userId:string,brandId:string,body:any,_first?:boolean,_after?:string,_separate?:boolean,filters?:unknown,catalog?:boolean)=>{calls.push({name,userId,brandId,body,filters,catalog,manualLibrary:browseContext.brainstormBrowseContext('brand')?.manualLibrary});assert.equal(userId,'actual-user');assert.equal(brandId,'brand');return {ok:true}}]))
const discovery=load('src/lib/ai-native/browse-discovery.ts',{'./contract':{nativeError},'../promotion-strategy/clients':{},'./facts':{},'./brainstorm-match':{},'../brand-plan/creativeVisibility':{},'./brainstorm-context':browseContext})
const route=load('src/app/api/brands/[id]/ai/brainstorm/route.ts',{'@/lib/ai-native/browse-discovery':discovery,'@/lib/ai-native/brainstorm-context':browseContext,'@/lib/ai-native/http':http,'@/lib/ai-native/brainstorm':service,'@/lib/ai-native/contract':{nativeError}})
const ctx={params:Promise.resolve({id:'brand'})},url='https://kanban.example/api/brands/brand/ai/brainstorm'
const post=(body:any)=>new Request(url,{method:'POST',headers:{origin:'https://kanban.example'},body:JSON.stringify(body)})
assert.equal((await route.GET(new Request(url),ctx)).status,401);assert.equal((await route.POST(post({action:'decide'}),ctx)).status,401)
auth={user:{id:'actual-user',type:'AI'}};assert.equal((await route.GET(new Request(url),ctx)).status,403)
auth.user.type='HUMAN';origin=false;assert.equal((await route.POST(post({action:'replicate'}),ctx)).status,403);assert.equal(calls.length,0);origin=true
const result=await route.GET(new Request(url),ctx);assert.equal(result.status,200);assert.equal(result.headers.get('cache-control'),'no-store')
for(const action of ['copy','refresh','decide','replicate','dismiss','decideSaved'])assert.equal((await route.POST(post({action}),ctx)).status,202)
for(const body of [null,[],{action:'unknown'}])assert.equal((await route.POST(post(body),ctx)).status,400)
assert.equal((await route.POST(new Request(url,{method:'POST',headers:{'sec-fetch-site':'cross-site'},body:'{}'}),ctx)).status,403)
assert.deepEqual(calls.map(c=>c.name),['listBrainstorm','copyBrainstorm','refreshBrainstorm','decideBrainstorm','replicateBrainstorm','dismissCalendarCreative','decideSavedBrainstorm'])
console.log('PASS: authenticated human owner, trusted session identity, Origin/cross-site guards, no-store, action routing and invalid request rejection')

assert.equal((await route.GET(new Request(url+'?continueCreativeId=copy-one&sourceId=cre_one'),ctx)).status,200);assert.equal(calls.at(-1).name,'continueBrainstorm');assert.equal(calls.at(-1).body,'copy-one')

assert.equal((await route.GET(new Request(url+'?browseSessionId=invalid'),ctx)).status,400)
assert.equal((await route.GET(new Request(url+'?browseSessionId=11111111-1111-4111-8111-111111111111'),ctx)).status,200)

assert.equal(calls[0].manualLibrary,false)
assert.equal((await route.GET(new Request(url+'?library=1'),ctx)).status,200)
assert.equal(calls.at(-1).manualLibrary,true)
assert.equal((await route.POST(new Request(url+'?library=1',{method:'POST',headers:{origin:'https://kanban.example'},body:JSON.stringify({action:'refresh'})}),ctx)).status,202)
assert.equal(calls.at(-1).manualLibrary,true)
console.log('PASS manual source negotiation on GET and POST preserves old-client list compatibility')

assert.equal((await route.GET(new Request(url+'?library=1&catalog=1&categoryId=tax_chinese&tagIds=tag_noodle'),ctx)).status,200)
assert.equal(calls.at(-1).catalog,true)
assert.deepEqual(calls.at(-1).filters,{sort:'created_desc',usage:'unreplicated',platform:'',curation:[],tagIds:['tag_noodle'],scriptTypeIds:[],categoryId:'tax_chinese'})
assert.equal((await route.GET(new Request(url+'?categoryId=../../invalid'),ctx)).status,400)
console.log('PASS authenticated capability and category filter opt-in; no query parameter sets interview absence')
