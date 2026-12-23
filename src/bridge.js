import { createConnection } from 'node:net'
import { readFile, stat } from 'node:fs/promises'
import { join, isAbsolute } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

const hash = id => createHash('sha256').update(id).digest('hex').slice(0,32)
const err = message => Object.assign(new Error(message), { reason: message })
const ttl = 16 * 1024

// Never accept a pipe, filesystem path or pairing secret from the model.
async function credentials(file) {
  if (!file || !isAbsolute(file) || file.startsWith('\\\\')) throw err('unpaired')
  const f = await stat(file)
  if (!f.isFile() || f.size > 2048) throw err('invalid_pairing')
  const p = JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,''))
  if (p?.pluginId!=='so1lab.dsh'||p.apiVersion!==1||
      typeof p.pipe!=='string'||!/^MoriPet\.Extensions\.v1\.[0-9A-F]{20}$/.test(p.pipe)||
      typeof p.token!=='string'||!/^[A-Za-z0-9+/]{43}=$/.test(p.token)) throw err('invalid_pairing')
  return {pipe:p.pipe, token:p.token, pluginId:p.pluginId}
}
async function rpc(p, method, args, signal) {
  signal?.throwIfAborted()
  const id=randomUUID()
  const bytes=Buffer.from(JSON.stringify({jsonrpc:'2.0',id,method,params:{...args,pluginId:p.pluginId,token:p.token}})+'\n')
  if (bytes.length>=ttl) throw err('too_large')
  return new Promise((resolve,reject)=>{
    const socket=createConnection('\\\\.\\pipe\\'+p.pipe)
    let input='',done=false
    const interrupt=()=>finish(err('aborted'))
    const timer=setTimeout(()=>finish(err('timeout')),3100)
    function finish(error,result) {
      if (done) return
      done=true
      clearTimeout(timer)
      signal?.removeEventListener('abort',interrupt)
      socket.destroy()
      if(error)reject(error)
      else resolve(result)
    }
    signal?.addEventListener('abort',interrupt,{once:true})
    socket.setEncoding('utf8')
    socket.on('error',()=>finish(err('offline')))
    socket.on('close',()=>finish(err('offline')))
    socket.once('connect',()=>socket.write(bytes))
    socket.on('data',chunk=>{
      input+=chunk
      if (Buffer.byteLength(input)>ttl) return finish(err('oversize'))
      if (!input.includes('\n')) return
      try {
        const res=JSON.parse(input)
        if (res.id!==id||res.jsonrpc!=='2.0') throw err('bad_frame')
        if (res.error) return finish(err(String(res.error.code)))
        if(!res.result||typeof res.result!=='object') throw err('bad_result')
        finish(null,res.result)
      }catch{finish(err('bad_frame'))}
    })
  })
}

export function createBridge(config={}) {
  const file=config.pairingFile||process.env.SO1MATE_DSH_PAIRING||
    (process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA,'So1Mate','Bridges','dsh.json'))
  let lastOrder=0,timer,bound,claimed,heartbeat=false,taskPair
  const life=new AbortController()
  const pairing=()=>credentials(file)
  async function checked(signal) {
    const p=await pairing()
    const info=await rpc(p,'host.info',{},signal)
    if(info.apiVersion!==1||!info.features?.includes('agent-notice-v1'))throw err('upgrade_host')
    if(info.agentNoticeVersion!==1)throw err('upgrade_core')
    if(!info.automatic||!['agent.notify','agent.choice','agent.report'].every(k=>info.permissions?.includes(k)))throw err('disabled')
    return {...p, tasks:info.features.includes('agent-task-v1') && info.permissions.includes('agent.delegate')}
  }
  async function status(signal) {
    try{await checked(signal);return {ok:true}}
    catch(e){return {ok:false,reason:e?.reason||'unpaired'}}
  }
  async function claim(sessionId,signal) {
    if((bound&&bound!==sessionId)||(claimed&&claimed!==sessionId))return {ok:false,reason:'-32010'}
    try {
      const p=await checked(signal)
      const lease=await rpc(p,'agent.link',{sessionId:hash(sessionId)},signal)
      if(!lease.online)return {ok:false,reason:'offline'}
      claimed=sessionId
      return {ok:true}
    }catch(e){return {ok:false,reason:e?.reason||'offline'}}
  }
  function bind(sessionId) {
    if (life.signal.aborted||bound===sessionId) return
    clearInterval(timer)
    bound=sessionId
    taskPair=null
    const beat=async()=>{
      if(heartbeat||bound!==sessionId)return
      heartbeat=true
      try{
        const p=await checked(life.signal)
        if(bound===sessionId){
          const link=await rpc(p,'agent.link',{sessionId:hash(sessionId)},life.signal)
          if(bound===sessionId)taskPair=link.online&&p.tasks?p:null
        }
      }catch{if(bound===sessionId)taskPair=null}
      finally{heartbeat=false}
    }
    void beat()
    timer=setInterval(beat,6000)
    timer.unref()
  }
  async function unbind(sessionId) {
    if(bound!==sessionId&&claimed!==sessionId)return
    clearInterval(timer)
    bound=null;claimed=null;taskPair=null
    try{await rpc(await pairing(),'agent.link',{sessionId:hash(sessionId),disconnect:true},AbortSignal.timeout(1500))}
    catch{/* Host expires the lease even if the application is no longer reachable. */}
  }
  async function publish(e, signal) {
    if(!bound||e?.sessionId!==bound||!e.taskId||!e.eventId)return {ok:false,reason:'not_bound'}
    const choice=e.status==='needs_choice'
    const guard=AbortSignal.any([life.signal,AbortSignal.timeout(choice?90000:13000),...(signal?[signal]:[])])
    const scope={sessionId:hash(e.sessionId),taskId:hash(e.taskId)}
    const payload={...scope,eventId:hash(e.sessionId+'|'+e.eventId),status:e.status,order:lastOrder=Math.max(Date.now(),lastOrder+1)}
    if(choice)Object.assign(payload,{question:e.summary,options:e.options})
    if(e.status==='report')payload.note=e.summary
    let receipt,pair,failures=0
    try {
      while(!guard.aborted&&bound===e.sessionId){
        try {
          const p=pair?await pairing():await checked(guard)
          // Never deliver a request or an answer across a pairing rotation.
          if(pair && (p.token!==pair.token||p.pipe!==pair.pipe))return {ok:false,reason:'pairing_changed'}
          if(!pair)await rpc(p,'agent.link',{sessionId:scope.sessionId},guard)
          pair=p
          const res=receipt?await rpc(p,'agent.notice.get',receipt,guard):await rpc(p,'agent.notice.submit',payload,guard)
          if(!/^[0-9a-f]{32}$/.test(res.id)||receipt&&receipt.operationId!==res.id)throw err('bad_receipt')
          receipt={...scope,operationId:res.id}
          failures=0
          if(!choice)return {ok:!['interrupted','rejected','expired','cancelled'].includes(res.state),state:res.state}
          if(res.state==='answered'&&Number.isInteger(res.answer)&&res.answer>=0&&res.answer<e.options.length)
            return {ok:true,answer:res.answer}
          if(!['queued','asking'].includes(res.state))return {ok:false,reason:res.state}
          await delay(350,null,{signal:guard})
        } catch(error) {
          if(!['offline','timeout','-32005','-32009','upgrade_core'].includes(error.reason)||++failures>5)throw error
          await delay(Math.min(failures*400,2000),null,{signal:guard})
        }
      }
    } catch(error) {
      return {ok:false,reason:error?.reason||'unavailable'}
    } finally {
      if(choice&&receipt&&(guard.aborted||bound!==e.sessionId))
        try{await rpc(pair,'agent.notice.cancel',receipt,AbortSignal.timeout(1200))}catch{}
    }
    return {ok:false,reason:'interrupted'}
  }
  // A task is a one-shot delivery, never a retryable prompt. Only a terminal
  // receipt can be retried, always under the original pairing and identity.
  async function pull(sessionId,ready,signal) {
    const pair=taskPair
    if(!pair||bound!==sessionId)return null
    const guard=AbortSignal.any([life.signal,signal])
    async function samePair(){
      const p=await pairing()
      return !guard.aborted&&bound===sessionId&&p.token===pair.token&&p.pipe===pair.pipe
    }
    if(!await samePair())return null
    const scope={sessionId:hash(sessionId)}
    const res=await rpc(pair,'agent.task.pull',{...scope,ready,revisionVersion:1},guard)
    if(!ready||res.idle===true||typeof res.taskId!=='string'||!/^[0-9a-f]{32}$/.test(res.taskId)||!await samePair())return null
    const taskId=res.taskId
    return {
      taskId,prompt:res.prompt,timeoutMs:res.timeoutMs,
      ...(Object.hasOwn(res,'revision') ? {revision:res.revision} : {}),
      async finish(status,text,truncated) {
        const payload={...scope,taskId,status}
        if(status==='completed'){
          payload.text=text
          if(truncated===true)payload.truncated=true
        }
        for(let attempt=1;attempt<=3;attempt++){
          try {
            if(!await samePair())return false
            const reply=await rpc(pair,'agent.task.result',payload,guard)
            return reply.accepted===true
          }catch(e){
            if(guard.aborted||!['offline','timeout','-32005'].includes(e.reason)||attempt===3)return false
            await delay(300*attempt,null,{signal:guard})
          }
        }
      }
    }
  }
  return {status,publish,claim,bind,unbind,pull,close(){life.abort();clearInterval(timer);if(bound||claimed)return unbind(bound||claimed)}}
}
