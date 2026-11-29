/** Trusted service transport; the host supplies the real actor, never model-provided identity. */
export async function discoveryCall(action:'submit'|'status'|'policy'|'cancel',body:Record<string,unknown>){
 const base=(process.env.AMC_CONTENT_SERVICE_URL||'').replace(/\/+$/,''),token=process.env.AMC_CONTENT_SERVICE_TOKEN
 if(!base||!token)throw Error('content_discovery_not_configured')
 const r=await fetch(base+'/v1/creative-discovery/'+action,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(body),signal:AbortSignal.timeout(20000),redirect:'error',cache:'no-store'})
 if(!r.ok){await r.body?.cancel();throw Object.assign(Error(r.status===404?'content_discovery_not_deployed':r.status===429?'discovery_daily_limit':'content_discovery_unavailable'),{statusCode:r.status})}
 return r.json()
}
