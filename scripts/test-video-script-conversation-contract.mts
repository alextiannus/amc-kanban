import assert from 'node:assert/strict'
import {conversationInput,conversationFrom,type ConversationIntent} from '../src/lib/ai-native/contract'
import {allowedTaskTools} from '../src/lib/ai-native/task-tools'
const posted={topic:'video_script',goal:'这条视频想讲哪个卖点？请不要改稿。',history:[{role:'user',content:'当前稿，第一镜进门。'}]}
const input=conversationInput(posted)
assert.equal(input.topic,'video_script','a selling point must not route video chat into brand planning')
assert.deepEqual(input.history,posted.history)
assert.throws(()=>conversationInput({...posted,profileSection:'interview'}),/invalid_video_script_conversation/)
assert.throws(()=>conversationInput({...posted,autoSavePlanning:true}),/invalid_video_script_conversation/)
assert.throws(()=>conversationInput({...posted,history:[{role:'user',content:'a'.repeat(12001)}]}),/invalid_conversation_history/)
const intent={kind:'conversation',brandId:'b',goal:posted.goal,requestKey:'test-request-key',artifactPath:'work/expected.json',userId:'u',...input} as const satisfies ConversationIntent
const reply={kind:'conversation',brandId:'b',content:'先拍一秒产品特写，再给进门镜头。',contextDigest:'a'.repeat(64)}
const toolList=['amc.context','my_write_workspace','assistant.skills.read','amc.business.write','amc.interview.save','amc.marketing_loop.write','amc.operations','amc.strategy_document','amc.video_review','amc.assets']
assert.deepEqual(allowedTaskTools(toolList,intent,[]),toolList.slice(0,3))
assert.deepEqual(conversationFrom(JSON.stringify({...reply,uiAction:{page:'calendar',mode:'open'},planningDraft:{},suggestedReplies:['bad']}),intent),reply)
assert.throws(()=>conversationFrom(JSON.stringify({...reply,brandId:'other'}),intent),/reply_brand_id_mismatch/)
assert.equal(conversationInput({goal:'品牌策划'}).topic,'brand_planning')
console.log('PASS video discussion topic routing, supplied draft, length, capability isolation and artifact filtering')
