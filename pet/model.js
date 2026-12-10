import { usageProfiles, modelPrices } from './usage-config.js'
import { antigravitySettings } from './usage-antigravity.js'
import { ui, uiError, zhUi } from './ui-messages.js'
import { modelFamily } from '../catalog.js'
/** Presentation data only. No model calls, file scans, or work execution. */
export const NAMES = Object.freeze({ deepseek:'DeepSeek',gpt:'GPT',gemini:'Gemini',claude:'Claude',grok:'Grok',glm:'GLM',kimi:'Kimi',qwen:'Qwen',minimax:'MiniMax',llama:'Llama',doubao:'豆包',mistral:'Mistral',hunyuan:'混元',mimo:'MiMo',stella:'星璃' })
export const DEFAULTS = Object.freeze({ enabled:false, showPet:true, display:'auto', scale:1, bubbleScale:1, activity:'normal', reducedMotion:false, sound:false, bubble:'always', bubbleBeforeHidden:'always', showUsage:true, showStats:true, refreshSeconds:60, x:null, y:null, pageRight:null, pageBottom:null, desktopX:null, desktopY:null, accountTarget:null })
export function settings(input={}) {
  const value={...DEFAULTS}
  for(const key of ['enabled','showPet','reducedMotion','sound','showUsage','showStats']) if(typeof input[key]==='boolean') value[key]=input[key]
  for(const [key,options] of Object.entries({display:['auto','desktop','page'],activity:['quiet','normal','lively'],bubble:['always','tasks','hidden'],bubbleBeforeHidden:['always','tasks']})) if(options.includes(input[key])) value[key]=input[key]
  for(const key of ['scale','bubbleScale'])if(Number.isFinite(input[key])&&input[key]>0)value[key]=input[key]
  if(Number.isFinite(input.refreshSeconds))value.refreshSeconds=Math.max(0,input.refreshSeconds)
  for(const key of ['x','y','pageRight','pageBottom','desktopX','desktopY']) if(Number.isFinite(input[key])) value[key]=input[key]
  if(typeof input.accountTarget==='string'&&input.accountTarget.trim()&&input.accountTarget.length<=240)value.accountTarget=input.accountTarget.trim()
  if(value.bubble!=='hidden')value.bubbleBeforeHidden=value.bubble
  value.usageProfiles=usageProfiles(input.usageProfiles)
  value.modelPrices=modelPrices(input.modelPrices)
  value.antigravity=antigravitySettings(input.antigravity)
  return value
}
export {emptyTask,reduceTask} from './task.js'
const numeric=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))?Number(v):null
export function codexQuota(body) {
  const raw=body?.rateLimits??body
  if(!raw||typeof raw!=='object')return {kind:'codex',status:'unavailable',title:'Codex 套餐',titleUi:ui('usage.codex'),lines:['暂未取得套餐余量'],linesUi:[ui('usage.noQuota')],windows:[]}
  const windows=[]
  for(const key of ['primary','secondary']){
    const w=raw[key],used=numeric(w?.usedPercent);if(!w||used===null)continue
    const mins=numeric(w.windowDurationMins)
    const labelUi=mins===null?ui('usage.'+key):mins%1440===0?ui('usage.days',{count:mins/1440}):mins%60===0?ui('usage.hours',{count:mins/60}):ui('usage.minutes',{count:mins})
    const reset=numeric(w.resetsAt)
    windows.push({label:zhUi(labelUi),labelUi,remainingPercent:Math.max(0,Math.min(100,100-used)),resetAt:reset===null?null:reset*1000})
  }
  const linesUi=windows.map(w=>ui('usage.remaining',{label:w.labelUi,percent:Math.round(w.remainingPercent*10)/10}))
  if(raw.credits?.unlimited===true)linesUi.push(ui('usage.unlimited'))
  else if(raw.credits?.balance!=null)linesUi.push(ui('usage.credits',{balance:String(raw.credits.balance)}))
  const status=windows.length||linesUi.length?'ready':'unavailable'
  if(!linesUi.length)linesUi.push(ui('usage.noWindows'))
  return {kind:'codex',status,title:raw.planType?`Codex · ${raw.planType}`:'Codex 套餐',titleUi:raw.planType?null:ui('usage.codex'),lines:linesUi.map(zhUi),linesUi,windows}
}
const AGY_TIER_RE=/-(low|medium|high|xhigh|max)$/i
const AGY_GENERIC=new Set(['pro','preview','latest','exp','experimental','beta','alpha','chat','thinking','model','models','oss'])
function agyEscape(s){return s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}
function agyHasToken(haystack,token){return new RegExp(`(?:^|[^a-z0-9])${agyEscape(token)}(?:[^a-z0-9]|$)`,'i').test(haystack)}
export function matchAntigravityGroup(groups,model){
  const merged=new Map()
  for(const g of Array.isArray(groups)?groups:[]){
    if(!g||typeof g!=='object')continue
    const id=typeof g.id==='string'&&g.id.trim()?g.id.trim():''
    const name=typeof g.name==='string'&&g.name.trim()?g.name.trim():''
    const key=(id||name).toLowerCase()
    if(!key)continue
    const buckets=Array.isArray(g.buckets)?g.buckets:[]
    const models=Array.isArray(g.models)?g.models.map(m=>String(m).trim()).filter(Boolean):[]
    const existing=merged.get(key)
    if(existing){
      existing.buckets.push(...buckets)
      if(!existing.description&&typeof g.description==='string'&&g.description.trim())existing.description=g.description.trim()
      for(const m of models)if(!existing.models.includes(m))existing.models.push(m)
    }else{
      merged.set(key,{id,name,description:typeof g.description==='string'?g.description.trim():'',models:[...new Set(models)],buckets:[...buckets]})
    }
  }
  const list=[...merged.values()]
  if(!list.length)return null
  const norm=typeof model==='string'?model.trim().toLowerCase():''
  if(!norm)return list.find(g=>g.buckets.length)||list[0]
  const base=norm.replace(AGY_TIER_RE,'')
  const pick=cands=>cands.sort((a,b)=>((b.group.buckets.length?1:0)-(a.group.buckets.length?1:0))||(b.score-a.score))[0]?.group??null
  const exact=list.filter(g=>g.models.some(m=>{const d=m.toLowerCase();return d===norm||d===base})).map(group=>({group,score:1}))
  const exactHit=pick(exact);if(exactHit)return exactHit
  const tokens=base.split(/[^a-z0-9]+/).filter(t=>t.length>=2&&/[a-z]/.test(t)&&!AGY_GENERIC.has(t))
  const haystackOf=g=>[g.id,g.name,g.description].filter(Boolean).join(' ').toLowerCase()
  if(tokens.length>1){
    const specifics=[...new Set(tokens.slice(1))],cands=[]
    for(const group of list){const h=haystackOf(group);let score=0;for(const tok of specifics)if(agyHasToken(h,tok))score++;if(score>0)cands.push({group,score})}
    const hit=pick(cands);if(hit)return hit
  }
  if(tokens[0]){
    const cands=list.filter(group=>agyHasToken(haystackOf(group),tokens[0])).map(group=>({group,score:1}))
    const hit=pick(cands);if(hit)return hit
  }
  const family=modelFamily({model:base})
  if(family&&family!=='none'){
    const cands=list.filter(group=>agyHasToken(haystackOf(group),family)).map(group=>({group,score:1}))
    const hit=pick(cands);if(hit)return hit
  }
  return list.length===1?list[0]:null
}
export function antigravityQuota(snapshot,model='') {
  if(!snapshot||typeof snapshot!=='object')return unknownUsage('antigravity','暂未取得 Antigravity 套餐余量',ui('usage.antigravityUnavailable'))
  if(snapshot.status==='error'){
    const code=snapshot.error?.code
    if(code==='cli-missing')return unknownUsage('antigravity','未找到官方 agy CLI，请在 Antigravity 插件设置中安装或配置路径',ui('usage.antigravityCliMissing'))
    if(code==='token-missing')return unknownUsage('antigravity','Antigravity 账号尚未登录或登录已失效，请在插件设置中登录',ui('usage.antigravityLogin'))
    if(code==='verification-required')return unknownUsage('antigravity','Google 要求完成 Antigravity 账号验证后才能查询额度',ui('usage.antigravityVerification'))
    return unknownUsage('antigravity','Antigravity 套餐查询暂不可用',ui('usage.antigravityUnavailable'))
  }
  const group=matchAntigravityGroup(snapshot.groups,model)
  if(!group)return unknownUsage('antigravity','未匹配到当前模型的 Antigravity 额度组',ui('usage.noWindows'))
  const rank=w=>w==='5h'?0:w==='weekly'?1:2
  const rawBuckets=(Array.isArray(group.buckets)?group.buckets:[]).filter(b=>b&&typeof b==='object')
  const buckets=rawBuckets.filter(b=>b.disabled!==true).slice().sort((a,b)=>rank(a.window)-rank(b.window))
  const windows=[]
  for(const b of buckets){
    const pct=numeric(b.remainingFraction)!==null?numeric(b.remainingFraction)*100:numeric(b.remainingPct)
    if(pct===null)continue
    const labelUi=b.window==='5h'?ui('usage.fiveHours'):b.window==='weekly'?ui('usage.weekly'):null
    const label=labelUi?zhUi(labelUi):(typeof b.name==='string'&&b.name.trim()?b.name.trim():zhUi(ui('usage.primary')))
    const parsedReset=typeof b.resetTime==='string'&&b.resetTime.trim()?Date.parse(b.resetTime):NaN
    windows.push({label,labelUi,remainingPercent:Math.max(0,Math.min(100,pct)),resetAt:Number.isFinite(parsedReset)?parsedReset:null})
  }
  const allDisabled=!windows.length&&rawBuckets.length>0&&rawBuckets.every(b=>b.disabled===true)
  const linesUi=windows.map(w=>ui('usage.remaining',{label:w.labelUi??w.label,percent:Math.round(w.remainingPercent*10)/10}))
  const status=windows.length?'ready':'unavailable'
  if(!linesUi.length)linesUi.push(ui(allDisabled?'usage.antigravityGroupDisabled':'usage.noWindows'))
  const plan=typeof snapshot.plan==='string'&&snapshot.plan.trim()?snapshot.plan.trim():''
  const groupName=typeof group.name==='string'&&group.name.trim()?group.name.trim():''
  const title=plan&&groupName?`Antigravity (${plan}) · ${groupName}`:groupName?`Antigravity · ${groupName}`:plan?`Antigravity · ${plan}`:'Antigravity 套餐'
  return {kind:'antigravity',status,title,titleUi:plan||groupName?null:ui('usage.antigravity'),groupName,lines:linesUi.map(zhUi),linesUi,windows}
}
export function apiBalance(body,source='api-key') {
  const rows=Array.isArray(body?.balance_infos)?body.balance_infos:[]
  const balances=rows.filter(r=>typeof r.currency==='string'&&numeric(r.total_balance)!==null).map(r=>({currency:r.currency,total:String(r.total_balance),granted:String(r.granted_balance??''),toppedUp:String(r.topped_up_balance??'')}))
  if(!balances.length)throw uiError('usage.noAmount')
  return {kind:'balance',status:'ready',title:source==='account'?'DeepSeek 账户余额':'DeepSeek API 余额',titleUi:ui(source==='account'?'usage.accountBalance':'usage.apiBalance'),source,balances,windows:[],lines:balances.map(r=>`${r.currency==='CNY'?'¥':r.currency==='USD'?'$':r.currency+' '}${Number(r.total).toLocaleString('zh-CN',{maximumFractionDigits:4})}`)}
}
export function unknownUsage(kind='usage',message='当前接入未提供余额或套餐接口',messageUi) {
  if(arguments.length<2)messageUi=ui('usage.unsupported')
  return {kind,status:'unavailable',title:kind==='codex'?'Codex 套餐':kind==='antigravity'?'Antigravity 套餐':kind==='balance'?'DeepSeek 余额':'用量',titleUi:ui(kind==='codex'?'usage.codex':kind==='antigravity'?'usage.antigravity':kind==='balance'?'usage.balance':'usage.usage'),lines:[message],linesUi:[messageUi??null],windows:[]}
}
