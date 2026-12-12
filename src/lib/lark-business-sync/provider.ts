import {LarkProvider} from '../lark-documents/provider'
import {BASE_TOKEN,type Row} from './contract'
export class BusinessBase {
  constructor(private token:string,private provider=new LarkProvider()){}
  private path(table:string,suffix:string){if(!/^tbl[a-zA-Z0-9]+$/.test(table))throw Error('INVALID_TABLE');return `/base/v3/bases/${BASE_TOKEN}/tables/${table}${suffix}`}
  async fields(table:string){
    const result=await this.provider.json(this.path(table,'/fields?limit=300&offset=0'),{},this.token)
    const fields=result.data?.fields
    if(!Array.isArray(fields)||result.data?.has_more)throw Error('LARK_SCHEMA_INCOMPLETE')
    return fields as {id:string;name:string;type:string;options?:{name:string}[]}[]
  }
  async records(table:string,names:string[]){
    const rows:{id:string;fields:Row}[]=[]
    for(let offset=0;offset<100000;){
      const query=new URLSearchParams({limit:'2000',offset:String(offset)})
      names.forEach(n=>query.append('field_id',n))
      const result=await this.provider.json(this.path(table,'/records?'+query),{},this.token),d=result.data
      if(!d||!Array.isArray(d.data)||!Array.isArray(d.record_id_list)||!Array.isArray(d.fields)||typeof d.has_more!=='boolean'||d.record_id_list.length!==d.data.length)throw Error('LARK_RECORDS_INCOMPLETE')
      d.data.forEach((values:unknown[],i:number)=>{if(!Array.isArray(values)||values.length!==d.fields.length)throw Error('LARK_RECORD_INVALID');rows.push({id:d.record_id_list[i],fields:Object.fromEntries(d.fields.map((f:string,j:number)=>[f,d.field_type_list?.[j]==='datetime'&&values[j]!=null?new Date(values[j] as string|number).toISOString():values[j]]))})})
      if(!d.has_more)return rows
      const next=d.next_offset??offset+d.data.length
      if(next<=offset)throw Error('LARK_PAGINATION_STALLED');offset=next
    }
    throw Error('LARK_RECORD_LIMIT')
  }
  async create(table:string,rows:Row[]){
    const result=await this.provider.json(this.path(table,'/records/batch_create'),{method:'POST',body:JSON.stringify({create_records:rows})},this.token)
    if(!Array.isArray(result.data?.record_id_list)||result.data.record_id_list.length!==rows.length)throw Error('LARK_CREATE_OUTCOME_UNCERTAIN')
  }
  async update(table:string,rows:Record<string,Row>){
    await this.provider.json(this.path(table,'/records/batch_update'),{method:'POST',body:JSON.stringify({update_records:rows})},this.token)
  }
}
export async function deviceRequest(appId:string,secret:string){
  const r=await fetch('https://accounts.larksuite.com/oauth/v1/device_authorization',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Authorization:'Basic '+Buffer.from(appId+':'+secret).toString('base64')},body:new URLSearchParams({client_id:appId,scope:(await import('./contract')).SCOPES}),signal:AbortSignal.timeout(15000),redirect:'error'})
  const d=await r.json();if(!r.ok||!d.device_code||!d.verification_uri_complete)throw Error('LARK_DEVICE_AUTHORIZATION_FAILED')
  const url=new URL(d.verification_uri_complete)
  if(url.protocol!=='https:'||!url.hostname.endsWith('.larksuite.com'))throw Error('LARK_INVALID_AUTHORIZATION_URL')
  return {deviceCode:d.device_code as string,url:url.href,expiresIn:Number(d.expires_in)||240}
}
export async function exchange(appId:string,secret:string,grant:Record<string,string>){
  // The device endpoint uses Basic, but the OAuth v3 token endpoint authenticates
  // the client in the form, matching larksuite/cli. Never send both methods.
  let r:Response
  try{r=await fetch('https://accounts.larksuite.com/oauth/v3/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:appId,client_secret:secret,...grant}),signal:AbortSignal.timeout(15000),redirect:'error'})}
  catch{throw Error('LARK_OAUTH_NETWORK_UNCERTAIN')}
  let d:any
  try{d=await r.json()}catch{throw Error('LARK_OAUTH_NON_JSON_'+r.status)}
  if(!d||typeof d!=='object')throw Error('LARK_INVALID_TOKEN_RESPONSE')
  if(d.error==='authorization_pending'||d.error==='slow_down')return null
  if(!r.ok||d.error){
    const known=['invalid_client','invalid_grant','expired_token','access_denied','invalid_scope','unsupported_grant_type','invalid_request']
    throw Error(known.includes(d.error)?'LARK_OAUTH_'+d.error.toUpperCase():'LARK_OAUTH_REQUEST_FAILED')
  }
  const kind=typeof d.token_type==='string'?d.token_type.toLowerCase():''
  if(kind==='dpop')throw Error('LARK_DPOP_KEY_REQUIRED')
  const expires=Number(d.expires_in)
  if(typeof d.access_token!=='string'||!d.access_token||!['','bearer'].includes(kind)||!Number.isFinite(expires)||expires<=0)throw Error('LARK_INVALID_TOKEN_RESPONSE')
  // RFC refresh responses can omit an unchanged refresh token. A token without
  // DPoP binding follows the official CLI's Bearer default; never reuse a DPoP key.
  const refresh=d.refresh_token||(grant.grant_type==='refresh_token'?grant.refresh_token:undefined)
  return {...d,token_type:'Bearer',expires_in:expires,...(refresh?{refresh_token:refresh}:{})}
}
