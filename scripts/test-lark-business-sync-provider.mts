import assert from 'node:assert/strict'
import {BusinessBase} from '../src/lib/lark-business-sync/provider.ts'
import {LarkProvider} from '../src/lib/lark-documents/provider.ts'
const requests:{url:string;body:any}[]=[]
const provider=new LarkProvider(async(url,init)=>{
  const u=new URL(String(url));requests.push({url:u.pathname+u.search,body:init?.body?JSON.parse(String(init.body)):null})
  const offset=u.searchParams.get('offset')
  let data:any
  if(u.pathname.endsWith('/fields'))data={fields:[{id:'f',name:'用户ID',type:'text'}]}
  else if(u.pathname.endsWith('batch_create'))data={record_id_list:['rec-new']}
  else if(u.pathname.endsWith('batch_update'))data={}
  else data=offset==='0'?{data:[['a']],fields:['用户ID'],record_id_list:['rec-a'],has_more:true,next_offset:1}:{data:[['b']],fields:['用户ID'],record_id_list:['rec-b'],has_more:false}
  return new Response(JSON.stringify({code:0,data}),{status:200})
})
const api=new BusinessBase('fake-personal-token',provider)
assert.equal((await api.fields('tblTest'))[0].name,'用户ID')
assert.deepEqual(await api.records('tblTest',['用户ID']),[{id:'rec-a',fields:{'用户ID':'a'}},{id:'rec-b',fields:{'用户ID':'b'}}])
await api.create('tblTest',[{'用户ID':'c'}]);assert.deepEqual(requests.at(-1)?.body,{create_records:[{'用户ID':'c'}]})
await api.update('tblTest',{'rec-a':{'用户ID':'a'}});assert.deepEqual(requests.at(-1)?.body,{update_records:{'rec-a':{'用户ID':'a'}}})
await assert.rejects(api.fields('../unsafe'),/INVALID_TABLE/)
const partial=new BusinessBase('fake',new LarkProvider(async()=>new Response(JSON.stringify({code:0,data:{record_id_list:[]}}))))
await assert.rejects(partial.create('tblTest',[{'用户ID':'a'}]),/OUTCOME_UNCERTAIN/)
const incomplete=new BusinessBase('fake',new LarkProvider(async()=>new Response(JSON.stringify({code:0,data:{data:[],fields:[],record_id_list:[],has_more:true,next_offset:0}}))))
await assert.rejects(incomplete.records('tblTest',['用户ID']),/PAGINATION_STALLED/)
const denied=new BusinessBase('fake',new LarkProvider(async()=>new Response(JSON.stringify({code:99991663,msg:'secret must not escape'}),{status:401})))
await assert.rejects(denied.fields('tblTest'),e=>String(e).includes('99991663')&&!String(e).includes('secret'))
console.log('Lark business sync provider: pagination, payloads, fixed destination, partial responses and safe errors passed')
