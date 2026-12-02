/** Plain document projection: metadata is kept outside the visible/model body. */
export function brandInformationText(info:any):string{
 if(typeof info?.content==='string')return info.content
 const lines=[['品牌',info?.name],['品牌介绍',info?.description],['行业',info?.industry],['目标市场',info?.market],['目标用户群体',info?.targetAudience||'待确认'],['整体价位',info?.pricePositioning||'待确认']].filter(([,v])=>v).map(([k,v])=>`**${k}：** ${v}`)
 return lines.join('\n\n')
}
