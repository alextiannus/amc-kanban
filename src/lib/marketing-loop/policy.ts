export function brandLocalMonth(timeZone='Asia/Singapore',now=new Date()){
 return new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit'}).format(now).replace('/','-')
}
export function reminderWindow(timeZone:string,now=new Date(),start=9,end=18){const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone,hour:'2-digit',hourCycle:'h23'}).format(now));return hour>=start&&hour<end}
export function reminderDue(channel:any,issue:any,now=new Date()){
 if(!channel.reminders||channel.snooze_until&&new Date(channel.snooze_until)>now||channel.last_notice_at&&now.getTime()-new Date(channel.last_notice_at).getTime()<86400000)return false
 return !issue||issue.state==='open'&&issue.attempts<2&&(!issue.notified_at||now.getTime()-new Date(issue.notified_at).getTime()>=72*3600000)
}
export function planningQuestions(current:any,month:string){
 const result:Array<{topic:string;question:string}>=[]
 if(current.unresolved.length)result.push({topic:'conflicts',question:'当前品牌理解有相互冲突的表述。为避免策划用错信息，请在这里明确哪一条为准；也可以说明暂不采用。'})
 if(!current.current.length)result.push({topic:'brand_materials',question:'为了把策划贴近品牌，请核对当前主推产品、顾客与门店特点，告诉我最近有哪些变化；有新品照片、菜单或活动资料，也可以直接在这段对话补充上传。'})
 const plan=current.plans.find((p:any)=>p.month>=month&&p.status==='needs_recheck')
 if(plan)result.push({topic:'direction:'+plan.month,question:`品牌理解已有更新。请重新明确${plan.month}的营销重点、希望顾客采取的行动和不能改变的条件，我再按新方向匹配创意。`})
 else if(!current.plans.some((p:any)=>p.month>=month&&p.status==='decided'))result.push({topic:'direction:'+month,question:'未来一到三个月，你最希望优先推广什么、带来什么顾客行动？可以明确选择新品、到店活动或日常口碑等重点，也可以先让我给出建议；未确定的安排我会继续标为建议。'})
 return result.slice(0,3)
}
