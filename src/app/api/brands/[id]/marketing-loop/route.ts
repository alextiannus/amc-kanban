import {nativeHttp} from '@/lib/ai-native/http'
import {resolveMarketingChannel,activateMarketingChannel} from '@/lib/marketing-loop/channel'
export const dynamic='force-dynamic'
export async function GET(r:Request,c:{params:Promise<{id:string}>}){const {id}=await c.params;return nativeHttp(r,userId=>resolveMarketingChannel(userId,id,new URL(r.url).searchParams.get('noticeId')||undefined))}
export async function POST(r:Request,c:{params:Promise<{id:string}>}){const {id}=await c.params;return nativeHttp(r,async userId=>{const body=await r.json();if(body.action!=='activate'||Object.keys(body).some(k=>!['action','conversationId'].includes(k)))throw Object.assign(Error('invalid_channel_action'),{statusCode:422});await activateMarketingChannel(userId,id,body.conversationId);return resolveMarketingChannel(userId,id)})}
