import { desktopPlatform } from './companion/launch-spec.mjs'
import { ui, uiError, projectUiState, uiLanguage } from './ui-messages.js'
/** Optional companion. Persona editing and prompt assembly do not depend on it. */
import { readFile,writeFile,rename,rm,lstat,mkdir } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { dirname,join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { STATS_KEYS } from './stats.js'
import { PetController } from './controller.js'
import { antigravityQuota } from './model.js'
import { createUsageReader } from './usage.js'
import { antigravitySettings,buildAgyEnv,clearAntigravityQuotaCache,inspectAntigravityStatus,isAntigravityProvider,kujiraAntigravityHome,logoutKujiraAntigravity,readAntigravityCliQuota,resolveAgyBinary } from './usage-antigravity.js'
import { NativePet } from './native.js'
import { artFor } from './art.js'
import { createFolderBrowser } from './folders.js'
const HERE=dirname(fileURLToPath(import.meta.url))
async function regularFile(path){
  try{const s=await lstat(path);if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1)throw Error('配置文件不能使用链接或特殊文件：'+path);return true}
  catch(e){if(e?.code==='ENOENT')return false;throw e}
}
async function atomicJSON(path,value){
  const exists=await regularFile(path)
  const text=JSON.stringify(value,null,2)+'\n'
  if(exists&&await readFile(path,'utf8')===text)return
  const tmp=path+'.'+randomUUID()+'.tmp'
  try{await writeFile(tmp,text,{flag:'wx',mode:0o600});await rename(tmp,path)}
  finally{await rm(tmp,{force:true})}
}
export async function applyNativeAction(controller,message){
  try{
    if(message.action==='close')await controller.configure({enabled:false})
    else if(message.action==='toggle-pet')await controller.configure({showPet:!controller.config.showPet})
    else if(message.action==='toggle-bubble')await controller.configure({bubble:controller.config.bubble==='hidden'?controller.config.bubbleBeforeHidden:'hidden'})
    else if(message.action==='refresh')await controller.refresh()
    else if(message.action==='position')await controller.configure({desktopX:message.x,desktopY:message.y})
    else return
    if(controller.nativeError){controller.nativeError='';controller.nativeErrorUi=null;controller.publish()}
  }catch(error){
    controller.nativeError=error?.code==='kujira-config-save'?error.message:'桌宠操作未能完成，请查看 DSH 日志。'
    controller.nativeErrorUi=error?.code==='kujira-config-save'?error.ui:ui('error.nativeAction')
    controller.publish()
  }
}
export function applyPet(ctx,{catalog,home,folders={worldDir:join(home,'world'),personasDir:join(home,'personas')},ensureFolder,ensureSeeded,diary,sleep}){
  ctx.inject(['sessions','agents','sessionQuery','connection','webServer'],scope=>{
    const path=join(home,'kujira-pet.json'),assets=new Map(),streams=new Set(),oauthSessions=new Map()
    const usageReader=createUsageReader(scope,{home})
    const folderBrowser=createFolderBrowser({...folders,catalog,ensureFolder,ensureSeeded})
    let closed=false,controller=null,native=null,rendererChoice='',menuTheme=null,desktopLocale='zh',offState=()=>{},offEvent=()=>{},offAssistant=()=>{},offStatus=()=>{},offSession=()=>{},offCatalog=()=>{}
    const closeOAuthSession=id=>{
      const session=oauthSessions.get(id)
      if(!session)return
      clearTimeout(session.timer)
      try{session.child?.kill?.()}catch{}
      session.child=null
    }
    const startAntigravityLogin=async(config,payload)=>{
      const ag=antigravitySettings({...config?.antigravity,...(payload?.cliPath!==undefined?{cliPath:payload.cliPath}:{})})
      const cliPath=resolveAgyBinary(ag.cliPath)
      if(!cliPath)throw new Error('agy-cli-missing')
      const kujiraDir=kujiraAntigravityHome(home)
      if(!kujiraDir)throw new Error('kujira-home-missing')
      await mkdir(kujiraDir,{recursive:true,mode:0o700})
      const sessionId=randomUUID()
      const session={id:sessionId,status:'pending',error:'',authUrl:'',server:null,child:null,timer:null}
      oauthSessions.set(sessionId,session)
      const child=spawn(cliPath,['login'],{
        stdio:['ignore','pipe','pipe'],
        env:buildAgyEnv({homeDir:kujiraDir}),
        windowsHide:true,
        shell:process.platform==='win32'&&/\.(?:cmd|bat)$/i.test(cliPath),
      })
      session.child=child
      let output=''
      const onData=chunk=>{
        output+=String(chunk)
        const m=/https:\/\/accounts\.google\.com\/[^\s"'<>]+/.exec(output)
        if(m?.[0]&&!session.authUrl)session.authUrl=m[0].replace(/[).,;\\]+$/,'')
      }
      child.stdout?.on('data',onData)
      child.stderr?.on('data',onData)
      session.timer=setTimeout(()=>{
        if(session.status==='pending'){session.status='error';session.error='login-timeout'}
        closeOAuthSession(sessionId)
      },5*60*1000)
      child.on('error',()=>{
        if(session.status==='pending'){session.status='error';session.error='agy-launch-failed'}
        closeOAuthSession(sessionId)
      })
      child.on('close',code=>{
        clearTimeout(session.timer)
        session.child=null
        if(session.status!=='pending')return
        if(code!==0){session.status='error';session.error='agy-login-failed';return}
        clearAntigravityQuotaCache()
        session.status='ready'
        if(!closed&&controller&&isAntigravityProvider(controller.route?.provider))void controller.refresh({force:true})
      })
      return {sessionId}
    }
    const ready=(async()=>{
      let config={}
      try{config=JSON.parse(await readFile(path,'utf8'))}catch(e){if(e.code!=='ENOENT')scope.logger?.warn?.('Kujira 桌宠设置暂时无法读取，保持关闭')}
      if(closed)return null
      controller=new PetController({config,resolvePersona:route=>catalog.resolve(route),queryUsage:usageReader,readSession:async(id,afterSeq)=>{
        const query=scope.get('sessionQuery')
        const observation=await query.observeSession(id)
        try{return {header:observation.header,events:afterSeq===observation.cursor?[]:observation.events.slice(afterSeq===undefined||afterSeq>observation.cursor?observation.inheritedEventCount:afterSeq+1),inheritedEventCount:observation.inheritedEventCount,cursor:observation.cursor,projections:observation.projections,running:scope.get('agents')?.get(id)?.status==='running'}}
        finally{observation[Symbol.dispose]()}
      },readStats:(id,session)=>{
        const selected=session??scope.sessions.get(id)
        return selected?scope.get('sessionProjections')?.snapshot(selected,STATS_KEYS).values:undefined
      },persist:async value=>{
        await mkdir(home,{recursive:true});await atomicJSON(path,value)
      }})
      function nativeStatus(renderer,error,errorUi){if(closed)return;if(controller.renderer!==renderer||controller.nativeError!==error){controller.renderer=renderer;controller.nativeError=error;controller.nativeErrorUi=errorUi??null;controller.publish()}}
      // A retired native child can exit after the page renderer is selected.
      // Its status belongs to desktop mode, not the currently selected surface.
      native=new NativePet(HERE,(renderer,error,errorUi)=>{if(rendererChoice==='desktop')nativeStatus(renderer,error,errorUi)},message=>{void applyNativeAction(controller,message)})
      function render(state){
        const target=!state.config.enabled?'none':state.config.display==='page'?'page':desktopPlatform(process.platform)?'desktop':state.config.display==='desktop'?'unsupported':'page'
        if(target!==rendererChoice){rendererChoice=target
          if(target!=='desktop')native.hide()
          if(target==='desktop')void native.show({...projectUiState(state,desktopLocale),menuTheme})
          else nativeStatus(target==='page'?'page':'none',target==='unsupported'?'当前系统没有原生桌宠，选择页面内显示即可':'',target==='unsupported'?ui('error.unsupportedDesktop'):null)
        }else if(target==='desktop')native.send({...projectUiState(state,desktopLocale),menuTheme})
      }
      offState=controller.subscribe(state=>{
        render(state)
        const bytes=new TextEncoder().encode(`data: ${JSON.stringify(controller.snapshot())}\n\n`)
        for(const stream of streams)try{stream.enqueue(bytes)}catch{streams.delete(stream)}
      })
      offCatalog=catalog.subscribe(()=>{if(!closed)void controller.refreshPersona()})
      offEvent=ctx.on('session/event',(session,event)=>controller.event(session,event),{global:true})
      offSession=ctx.on('session/disposed',session=>controller.forgetSession(session),{global:true})
      offStatus=ctx.on('agent/status',event=>controller.status(event),{global:true})
      offAssistant=ctx.on('agent/assistant-stream',event=>controller.assistantFrame(event),{global:true})
      try{scope.inject(['antigravity'],()=>{if(!closed&&isAntigravityProvider(controller?.route?.provider))void controller.refresh()})}catch{}
      render(controller.snapshot());return controller
    })().catch(()=>{scope.logger?.warn?.('Kujira 桌宠未启动，人设功能继续可用');return null})
    const endPointError=(endpoint,e)=>endpoint.startsWith('diary-')?(e?.message??'未能完成日记设置，请重试'):endpoint==='config'&&e?.code==='kujira-config-save'?e.message:endpoint==='open-folder'?'无法打开文件夹：'+(e?.message??'请检查文件管理器与访问权限'):endpoint==='folders'?'读取文件夹大小失败：'+(e?.message??'请检查目录权限'):'未能完成这次设置，请重试'
    const endpointErrorUi=(endpoint,e)=>{
      if(endpoint.startsWith('diary-'))return e?.ui??(e?.message?null:ui('error.diary'))
      if(endpoint==='config'&&e?.code==='kujira-config-save')return e.ui
      if(endpoint==='open-folder'||endpoint==='folders')return ui(endpoint==='open-folder'?'error.openFolder':'error.readFolders',{detail:e?.ui??e?.message??ui(endpoint==='open-folder'?'error.folderPermission':'error.directoryPermission')})
      return ui('error.settings')
    }
    const dispatch=async(endpoint,payload)=>{
      try{
        if(endpoint.startsWith('diary-')){
          if(closed||!diary)throw uiError('error.diaryUnavailable')
          let value
          switch(endpoint){
            case 'diary-settings':value={...await diary.getSettings(),sleepStatus:sleep?.snapshot()};break
            case 'diary-config':value={...await diary.configure(payload??{}),sleepStatus:sleep?.snapshot()};break
            case 'diary-front':value=await sleep?.select(payload??{});break
            case 'diary-open-folder':value=await diary.openFolder();break
            default:throw uiError('error.diaryOperation')
          }
          return {ok:true,value}
        }
        const c=await ready;if(!c||closed)return {ok:false,error:{code:'kujira-pet',message:'桌宠设置暂不可用',ui:ui('error.petUnavailable'),details:{issues:[]}}}
        let value
        switch(endpoint){
          case 'state':value=c.snapshot();break
          case 'usage-info':case 'account-query':{
            if(endpoint==='usage-info'&&Object.hasOwn(payload??{},'routes')){
              if(!Array.isArray(payload.routes)||payload.routes.some(route=>!route||typeof route.provider!=='string'||typeof route.model!=='string'||!route.provider||!route.model||route.provider.length>512||route.model.length>512))throw new Error('invalid-route')
              value=usageReader.describeMany(payload.routes,c.config);break
            }
            const route={...c.route};if(payload?.provider&&payload?.model){if(typeof payload.provider!=='string'||typeof payload.model!=='string'||payload.provider.length>512||payload.model.length>512)throw new Error('invalid-route');route.provider=payload.provider;route.model=payload.model}
            value=endpoint==='usage-info'?usageReader.describe(route,c.config):await usageReader(route,AbortSignal.timeout(isAntigravityProvider(route.provider)?45000:10000),c.config,{force:true});break
          }
          case 'antigravity-status':{
            const hostSvc=scope.get('antigravity')??scope.get('remote.antigravity')
            const ag=antigravitySettings({...c.config.antigravity,...(payload?.cliPath!==undefined?{cliPath:payload.cliPath}:{})})
            value=await inspectAntigravityStatus({hostPluginAvailable:typeof hostSvc?.readQuota==='function',config:ag,kujiraHome:home});break
          }
          case 'antigravity-login':{
            value=await startAntigravityLogin(c.config,payload);break
          }
          case 'antigravity-login-status':{
            const session=oauthSessions.get(String(payload?.sessionId??''))
            value=session?{status:session.status,error:session.error,authUrl:session.authUrl}:{status:'error',error:'session-not-found'};break
          }
          case 'antigravity-logout':{
            value=await logoutKujiraAntigravity({config:c.config.antigravity,kujiraHome:home})
            if(isAntigravityProvider(c.route?.provider))void c.refresh({force:true})
            break
          }
          case 'antigravity-test':{
            const ag=antigravitySettings(payload?.antigravity??c.config.antigravity)
            const snapshot=await readAntigravityCliQuota({config:ag,kujiraHome:home,force:true,signal:AbortSignal.timeout(45000)})
            const targetModel=typeof payload?.model==='string'&&payload.model.trim()?payload.model.trim():(isAntigravityProvider(c.route?.provider)?c.route.model:'')
            value=antigravityQuota(snapshot,targetModel);break
          }
          case 'ui-locale':
            desktopLocale=uiLanguage(payload?.locale);if(rendererChoice==='desktop')native.send({...projectUiState(c.snapshot(),desktopLocale),menuTheme});value=c.snapshot();break
          case 'menu-theme':
            if(['background','foreground','border','hover','hoverForeground'].every(key=>/^#[0-9a-f]{6}$/i.test(payload?.[key]??''))){menuTheme=Object.fromEntries(['background','foreground','border','hover','hoverForeground'].map(key=>[key,payload[key]]));if(payload.geometry&&typeof payload.geometry==='object')menuTheme.geometry=Object.fromEntries(['surfaceShadow','surfaceRadius','surfacePadding','surfaceBorderWidth','surfaceMinWidth','itemRadius','itemPadding','itemMinHeight','fontFamily','fontSize','fontWeight','lineHeight'].map(key=>[key,payload.geometry[key]]));if(rendererChoice==='desktop')native.send({...projectUiState(c.snapshot(),desktopLocale),menuTheme})}
            value=c.snapshot();break
          case 'config':value=await c.configure(payload??{});break
          case 'select':value=await c.select(payload??{},{waitForPresentation:false});break
          case 'refresh':value=await c.refresh({force:true});break
          case 'folders':value=await folderBrowser.list();break
          case 'open-folder':value=await folderBrowser.open(payload?.id);break
          default:throw uiError('error.operation')
        }
        return {ok:true,value}
      }catch(e){return {ok:false,error:{code:e?.code==='kujira-config-save'?'kujira-config-save':'kujira-pet',message:endPointError(endpoint,e),ui:endpointErrorUi(endpoint,e),details:{issues:[]}}}}
    }
    for(const endpoint of ['state','usage-info','account-query','antigravity-status','antigravity-login','antigravity-login-status','antigravity-logout','antigravity-test','config','select','refresh','folders','open-folder','menu-theme','ui-locale','diary-settings','diary-config','diary-open-folder','diary-front'])scope.connection.fetch.register({path:'/api/kujira-pet/'+endpoint,methods:['POST'],requestBody:'buffered',fetch:async request=>{
      let envelope;try{envelope=await request.json()}catch{return new Response('Expected JSON',{status:400})}
      if(envelope.type!=='client-request'||envelope.method!=='kujira-pet/'+endpoint||typeof envelope.rpcId!=='string')return new Response('Invalid request',{status:400})
      return Response.json({type:'server-response',rpcId:envelope.rpcId,result:await dispatch(endpoint,envelope.payload)})
    }})
    scope.connection.fetch.register({path:'/api/kujira-pet/events',methods:['GET'],requestBody:'buffered',fetch:async request=>{
      const c=await ready;if(!c)return new Response('unavailable',{status:503})
      let stream
      const body=new ReadableStream({start(s){stream=s;streams.add(s);s.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(c.snapshot())}\n\n`))},cancel(){streams.delete(stream)}})
      request.signal.addEventListener('abort',()=>{streams.delete(stream);try{stream.close()}catch{}},{once:true})
      return new Response(body,{headers:{'content-type':'text/event-stream','cache-control':'no-store'}})
    }})
    for(const file of ['animation.js','sprite-canvas.js','ui-messages.js','account-credentials.js','account-options.js'])scope.connection.fetch.register({path:'/api/kujira-pet/'+file,methods:['GET'],requestBody:'buffered',fetch:async()=>{
      if(!assets.has(file))assets.set(file,await readFile(join(HERE,file)))
      return new Response(assets.get(file),{headers:{'content-type':'text/javascript; charset=utf-8'}})
    }})
    scope.connection.fetch.register({path:'/api/kujira-pet/art',methods:['GET'],requestBody:'buffered',fetch:async request=>{
      const id=new URL(request.url).searchParams.get('id'),manifest=artFor(id)
      if(!manifest)return new Response('not found',{status:404})
      const urls=Object.fromEntries(Object.keys(manifest.sheets).map(sheet=>[sheet,'/api/kujira-pet/sprite?id='+encodeURIComponent(id)+'&sheet='+encodeURIComponent(sheet)+'&v='+manifest.revision+'-palette256']))
      return Response.json({manifest,urls})
    }})
    scope.connection.fetch.register({path:'/api/kujira-pet/sprite',methods:['GET'],requestBody:'buffered',fetch:async request=>{
      const query=new URL(request.url).searchParams,manifest=artFor(query.get('id')),file=manifest?.sheets[query.get('sheet')]
      if(typeof file!=='string')return new Response('not found',{status:404})
      try{
        if(!assets.has(file))assets.set(file,await readFile(join(HERE,'assets',file)))
        return new Response(assets.get(file),{headers:{'content-type':'image/png','cache-control':'private, max-age=86400'}})
      }catch{return new Response('not found',{status:404})}
    }})
    scope.effect(()=>()=>{closed=true;for(const id of [...oauthSessions.keys()])closeOAuthSession(id);oauthSessions.clear();offEvent();offAssistant();offStatus();offSession();offState();offCatalog();controller?.dispose();const stopped=native?.dispose();for(const s of streams)try{s.close()}catch{};streams.clear();assets.clear();return stopped})
  })
}

