import assert from 'node:assert/strict'
import {exchange} from '../src/lib/lark-business-sync/provider.ts'
const original=globalThis.fetch
try{
 let response:any={access_token:'fixture-access',refresh_token:'fixture-refresh',expires_in:7200,token_type:'Bearer'}
 let httpStatus=200
 globalThis.fetch=async(url,init)=>{
  assert.equal(String(url),'https://accounts.larksuite.com/oauth/v3/token')
  const headers=new Headers(init?.headers)
  assert.equal(headers.has('Authorization'),false,'OAuth token client credentials use only the form')
  assert.equal(headers.get('content-type'),'application/x-www-form-urlencoded')
  const form=new URLSearchParams(String(init?.body));assert.equal(form.get('client_id'),'fixture-app');assert.equal(form.get('client_secret'),'fixture-secret')
  return new Response(JSON.stringify(response),{status:httpStatus})
 }
 assert.equal((await exchange('fixture-app','fixture-secret',{grant_type:'urn:ietf:params:oauth:grant-type:device_code',device_code:'fixture-code'})).access_token,'fixture-access')
 response={access_token:'fixture-access',refresh_token:'fixture-refresh',expires_in:'7200'}
 assert.equal((await exchange('fixture-app','fixture-secret',{grant_type:'refresh_token',refresh_token:'old-refresh'})).expires_in,7200)
 response={access_token:'fixture-access',expires_in:7200,token_type:'Bearer'}
 assert.equal((await exchange('fixture-app','fixture-secret',{grant_type:'refresh_token',refresh_token:'old-refresh'})).refresh_token,'old-refresh')
 response={error:'authorization_pending'};httpStatus=400
 assert.equal(await exchange('fixture-app','fixture-secret',{grant_type:'device'}),null)
 response={error:'invalid_client',error_description:'fixture-secret must not escape'}
 await assert.rejects(exchange('fixture-app','fixture-secret',{grant_type:'device'}),e=>String(e).includes('LARK_OAUTH_INVALID_CLIENT')&&!String(e).includes('fixture-secret'))
 response={access_token:'fixture-access',refresh_token:'fixture-refresh',expires_in:7200,token_type:'DPoP'};httpStatus=200
 await assert.rejects(exchange('fixture-app','fixture-secret',{grant_type:'device'}),/LARK_DPOP_KEY_REQUIRED/)
 response={access_token:'fixture-access',refresh_token:'fixture-refresh',expires_in:-1,token_type:'Bearer'}
 await assert.rejects(exchange('fixture-app','fixture-secret',{grant_type:'device'}),/LARK_INVALID_TOKEN_RESPONSE/)
 globalThis.fetch=async()=>new Response('not JSON',{status:502})
 await assert.rejects(exchange('fixture-app','fixture-secret',{grant_type:'device'}),/LARK_OAUTH_NON_JSON_502/)
 globalThis.fetch=async()=>{throw Error('fixture-secret')}
 await assert.rejects(exchange('fixture-app','fixture-secret',{grant_type:'device'}),e=>String(e).includes('LARK_OAUTH_NETWORK_UNCERTAIN')&&!String(e).includes('fixture-secret'))
 console.log('Lark OAuth: official form authentication, Bearer defaults, refresh rotation, safe errors and DPoP boundary passed')
}finally{globalThis.fetch=original}
