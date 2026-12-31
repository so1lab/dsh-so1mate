// Only the installed desktop profile participates. No model, command payload or user text
// travels over this channel. The normal player, never the plugin, creates a launch grant.
import { createHash, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { roleChannel, toolMode } from './chat.mjs'
import { isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'

const plugin = 'dsh-so1mate'
const token = () => randomUUID().replaceAll('-', '')
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const userRoot = process.env.LOCALAPPDATA
const assets = ['So1Mate.exe','UnityPlayer.dll','So1MateCore.exe','So1MateManager.exe','So1Mate_Data/Managed/Assembly-CSharp.dll']

function json(path, limit = 8192) {
  try {
    const stat = lstatSync(path)
    if (stat.isFile() && stat.size <= limit) return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
  } catch {}
}
function alive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' }
}
function save(path, data) {
  const tmp = path + '.' + token() + '.tmp'
  writeFileSync(tmp, JSON.stringify(data), { flag: 'wx' })
  renameSync(tmp, path)
}
function remove(path) {
  try { unlinkSync(path) } catch (e) { if (e.code !== 'ENOENT') throw e }
}
function enabled(profile) {
  const bundles = json(join(profile.dir, 'package.json'), 1048576)?.dsh?.profile?.bundles
  return Array.isArray(bundles) && bundles.includes(plugin)
}
function installation(profile) {
  const dir = join(profile.dir, 'node_modules', plugin)
  const info = json(join(dir, 'package.json'))
  if (info?.name !== plugin || info?.so1mate?.protocol !== 1 || !enabled(profile)) return
  const stat = lstatSync(dir, { bigint: true })
  return hash([dir.toUpperCase(), info.version, stat.ino, stat.birthtimeNs].join('|'))
}
function checkedPlayer({app, build}) {
  if (typeof app !== 'string' || !/^[a-z]:[\\/]/i.test(app) ||
      !/^[a-f0-9]{64}$/.test(build) || lstatSync(app).isSymbolicLink() ||
      readFileSync(join(app, 'So1Mate.lite'), 'utf8') !== 'so1mate-dsh-lite-v1') return
  for (const marker of ['So1Mate.preview','So1Mate.distribution','So1Mate.qa','DshRuntime','So1Mate_Data/StreamingAssets/So1Mate.distribution']) {
    if (existsSync(join(app, marker))) return
  }
  const path = join(app, 'So1Mate.link')
  const meta = json(path)
  if (meta?.version !== 1 || hash(readFileSync(path)) !== build) return
  for (const name of assets) {
    const file = join(app, name)
    if (!lstatSync(file).isFile() || hash(readFileSync(file)) !== meta.files?.[name]) return
  }
  return join(app, 'So1Mate.exe')
}
// active.json is only a veto, never a source of launch permission. The expected
// path and digest must come from a pinned installer's receipt or a user's grant.
function matchesActive(apps, expected) {
  try {
    const active = json(join(apps,'active.json'), 1048576)
    return lstatSync(apps).isDirectory() && validBuild(active) && active.build === expected.build &&
      typeof expected.app === 'string' && expected.app.toUpperCase() === join(apps,active.version).toUpperCase()
  } catch { return false }
}
function validBuild(receipt) {
  return !!receipt && typeof receipt.version === 'string' && /^\d{1,10}\.\d{1,10}\.\d{1,10}$/.test(receipt.version) &&
    typeof receipt.build === 'string' && /^[a-f0-9]{64}$/.test(receipt.build)
}
function setupReceipt(text, apps) {
  const line = text.replace(/^\uFEFF/, '').replace(/\r?\n$/, '')
  if (!line || /[\r\n]/.test(line)) throw new Error('receipt')
  const receipt = JSON.parse(line)
  if (!validBuild(receipt)) throw new Error('receipt')
  const target = {app:join(apps,receipt.version),build:receipt.build}
  if (!matchesActive(apps,target) || !checkedPlayer(target)) throw new Error('player')
  return target
}
function playerEnvironment() {
  // Avoid passing host settings, tokens, debug options or a test profile to the player.
  const vars = ['SystemRoot','WINDIR','SystemDrive','USERPROFILE','LOCALAPPDATA','APPDATA','ProgramData',
    'ProgramFiles','ProgramFiles(x86)','COMSPEC','PATHEXT','TEMP','TMP','USERNAME','USERDOMAIN',
    'NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE','PUBLIC','HOMEDRIVE','HOMEPATH']
  const env = Object.fromEntries(vars.filter(k => process.env[k]).map(k => [k,process.env[k]]))
  env.PATH = [join(env.SystemRoot,'System32'),env.SystemRoot].join(';')
  env.SO1MATE_DISABLE_METRICS = '1'
  return env
}

export function desktopLink(ctx, open) {
  const profile = ctx.get('profileContext')
  if (process.platform !== 'win32' || profile?.name !== 'desktop' || !userRoot || !isAbsolute(userRoot)) return
  const dir = join(userRoot, 'So1Lab', 'DshCompanion', 'v1')
  const endpoint = join(dir,'endpoint.json'), grant = join(dir,'grant.json')
  const player = join(dir,'player.json'), launching = join(dir,'launching.json')
  const session = token()
  const clients = new Set()
  // D8 pins a single build. Protocol 1 pins the updater, independently of the player.
  const setup = json(fileURLToPath(new URL('../package.json', import.meta.url)))?.so1mate?.setup
  const managed = setup?.protocol === 1
  const apps = join(dir,'..','apps')
  const welcome = join(dir,'welcome.json')
  let wizard, generation = 0
  let install, server, chat, started, disposed = false, online, fault
  const owner = () => {
    const current = json(endpoint)
    return !disposed && started && current?.session === session && current.pid === process.pid &&
      current.install === install && current.version === 1
  }
  const ownGrant = () => {
    const g = json(grant)
    if (g?.version === 1 && g.install === install && /^[0-9a-f]{32}$/.test(g.id)) return g
  }
  const allowed = () => {
    const g = ownGrant()
    if (g && (!managed || matchesActive(apps,g))) return g
  }
  function validLease(lease) {
    const g = allowed(), p = json(player)
    return online === lease.socket && !online.destroyed && owner() && enabled(profile) &&
      g?.chat === true && g.id === lease.id && toolMode(g.toolMode) === lease.mode &&
      p?.pid === lease.pid && p.build === g.build &&
      p.version === 1 && alive(lease.pid)
  }
  function status() {
    if (!owner()) return fault || '桌面连接尚未就绪。'
    if (wizard) return managed ? '请在「守一桌伴 · DSH 轻量版」窗口确认或取消操作。'
      : '请在「安装守一桌伴」窗口中继续。可在此窗口取消。'
    if (managed && !existsSync(join(apps,'active.json')) && alive(json(player)?.pid))
      return '请先退出当前轻量版桌宠，再输入 /so1mate setup 打开新版安装向导。'
    if (!allowed()) return (setup && !alive(json(player)?.pid))
      ? (fault || '输入 /so1mate setup 安装或打开桌宠，在「管理 → AI 与连接」确认对话。')
      : '请打开轻量版，在「管理 → AI 与连接」核对并授权。'
    if (online && !online.destroyed) {
      const label = {chat:'仅对话',web:'允许联网查询',native:'允许联网查询和会话清单'}[chat?.mode]
      return label ? '守一桌伴已连接，角色对话已获授权。使用 DSH 默认模型，' + label + '。'
        : '守一桌伴已连接，仅限启动与连接。'
    }
    if (alive(json(player)?.pid)) return '桌宠已在运行，等待连接。'
    return fault || '已授权。使用 /so1mate start 打开轻量版。'
  }
  // Only a successful, user-confirmed wizard may request a local first launch.
  // The player still owns the grant, including permission to start again next time.
  function launch(first) {
    const g = first || allowed()
    if (!owner() || !g || wizard || !enabled(profile)) return status()
    if (alive(json(player)?.pid)) return status()
    if (alive(json(launching)?.pid)) return '桌宠正在启动，无需重复打开。'
    try {
      const exe = checkedPlayer(g)
      if (!exe) throw new Error('package')
      if (!owner() || (first ? !!allowed() : allowed()?.id !== g.id) || !enabled(profile) ||
          (managed && !matchesActive(apps,g)) ||
          alive(json(player)?.pid) || alive(json(launching)?.pid)) return status()
      const child = spawn(exe, first ? ['--manage'] : [], { cwd:g.app, env:playerEnvironment(), shell:false, detached:true, stdio:'ignore' })
      child.on('error', () => { fault = '轻量版启动失败，请手动打开。' })
      if (!child.pid) throw new Error('spawn')
      save(launching, {pid:child.pid})
      child.unref()
      fault = null
      return first ? '正在打开桌宠与管理页。' : '正在启动已授权的轻量版。'
    } catch {
      return fault = '运行包缺失或已变化，请手动打开正确的轻量版，撤销旧授权并重新确认。'
    }
  }
  function offerSetup(automatic, action='setup') {
    if (!setup || !owner() || !enabled(profile) || wizard) return status()
    if (alive(json(player)?.pid) || alive(json(launching)?.pid))
      return managed && !automatic ? '请先退出轻量版桌宠，再重试此命令。' : status()
    if (!managed && allowed()) return launch()
    if (process.arch !== 'x64') return fault = '此版本需要 Windows x64 桌面版 DSH。'
    // D8 recorded a fixed version. Offer the managed installer exactly once even
    // if a previous plugin left its welcome or grant. Never auto-open after cancel.
    if (automatic && (managed
      ? json(welcome)?.protocol === setup.protocol || existsSync(join(apps,'active.json'))
      : existsSync(welcome) || existsSync(grant))) return status()
    try {
      const path = fileURLToPath(new URL('../bin/So1MateSetup.exe', import.meta.url))
      if (!lstatSync(path).isFile() || hash(readFileSync(path)) !== setup.sha256 ||
          (!managed && (setup.protocol != null || !validBuild(setup)))) throw new Error('setup')
      const current = ++generation
      const previous = JSON.stringify(json(grant))
      const approved = managed && allowed()
      const args = managed ? ['--channel','lite','--action',action] : []
      const child = wizard = spawn(path, args, {cwd:dir,env:playerEnvironment(),shell:false,
        stdio:managed ? ['ignore','pipe','ignore'] : 'ignore'})
      let output = '', failed = false
      if (managed) {
        child.stdout.on('data', bytes => {
          if (output.length + bytes.length > 4096) failed = true
          else if (!failed) output += bytes.toString('utf8')
        })
        child.stdout.on('error', () => { failed = true })
      }
      const done = code => {
        if (current !== generation || wizard !== child) return
        wizard = null
        try {
          if (!owner() || !enabled(profile) || installation(profile) !== install ||
              previous !== JSON.stringify(json(grant))) return
          if (code === 2) return
          if (code !== 0 || failed) throw new Error('setup')
          const target = managed ? setupReceipt(output,apps) : {app:join(apps,setup.version),build:setup.build}
          // Opening the same verified player preserves existing consent. A grant
          // that was stale when the wizard opened cannot become valid by switching.
          if (approved && approved.build === target.build && approved.app.toUpperCase() === target.app.toUpperCase() &&
              allowed()?.id === approved.id) return launch()
          if (managed && ownGrant()) remove(grant)
          launch(target)
        } catch { fault = '安装或校验未完成，输入 /so1mate setup 重试。' }
      }
      child.once('error', () => done(1))
      child.once('close', done)
      if (!child.pid) return '安装窗口未能打开，请检查插件安装。'
      save(welcome, managed ? {protocol:setup.protocol} : {version:setup.version})
      fault = null
      return status()
    } catch { return fault = '安装程序缺失或校验失败，请重新安装官方插件。' }
  }
  function stopSetup() {
    ++generation
    try { wizard?.kill() } catch {}
    wizard = null
  }
  // Last availability check for this endpoint only. No prompts, profile data or keys.
  let checked
  function report(state) {
    try {
      if (!owner()) return
      const ep = json(endpoint)
      if (ep?.session !== session) return
      const web = {...ep.web,...state}
      if (JSON.stringify(web) !== JSON.stringify(ep.web)) save(endpoint,{...ep,web})
    } catch {} // Diagnostics never change authorization or the result of a turn.
  }
  async function checkWeb(key) {
    if (checked === key) return
    checked = key
    try {
      const provider = ctx.agentDefaultModel.currentSelection()?.provider
      const web = ctx.get('web')
      const [search,fetch] = await Promise.all([web?.searchReady(provider),web?.fetchReady(provider)])
      if (checked === key && chat?.mode && chat.mode !== 'chat')
        report({search:!!search,fetch:!!fetch,failure:null})
    } catch { if (checked === key) report({search:false,fetch:false,failure:'availability'}) }
  }
  function accept(socket) {
    if (!owner() || clients.size >= 3 || !allowed()) return socket.destroy()
    clients.add(socket)
    let buf = ''
    socket.setTimeout(4000, () => socket.destroy())
    socket.on('error', () => socket.destroy())
    socket.on('close', () => {
      clients.delete(socket)
      if (online === socket) { online = null; chat?.reset() }
    })
    socket.on('data', bytes => {
      buf += bytes.toString('ascii')
      if (buf.length > 512) return socket.destroy()
      if (!buf.endsWith('\n')) return
      try {
        const req = JSON.parse(buf), g = allowed(), p = json(player)
        buf = ''
        if (!owner() || !enabled(profile) || !g || req?.version !== 1 || req.session !== session ||
            req.id !== g.id || !/^[0-9a-f]{32}$/.test(req.echo) || req.pid !== p?.pid ||
            p.version !== 1 || p.build !== g.build || !alive(p.pid)) return socket.destroy()
        if (online && online !== socket) online.destroy()
        if (online !== socket && json(launching)?.pid === p.pid) remove(launching)
        online = socket
        const key = chat?.pulse(socket,g,p.pid,req)
        if (key && g.toolMode && g.toolMode !== 'chat') void checkWeb(key)
        socket.write(JSON.stringify({version:1,session,echo:req.echo,chat:key,toolMode:key && toolMode(g.toolMode)}) + '\n')
      } catch { socket.destroy() }
    })
  }
  function publish() {
    if (disposed) return
    try {
      install = installation(profile)
      if (!install) throw new Error('install')
      mkdirSync(dir, {recursive:true})
      const current = json(endpoint)
      if (alive(current?.pid) && current.pid !== process.pid) {
        fault = '另一 DSH 实例已提供桌面连接。'
        return
      }
      if (current) remove(endpoint)
      const cwd = join(dir,'role')
      mkdirSync(cwd, {recursive:true})
      chat = roleChannel(session, (signal,mode,live) => open(cwd,signal,mode,live, state => {
        if (live() && mode !== 'chat') report(state)
      }), validLease)
      writeFileSync(endpoint, JSON.stringify({version:1,pid:process.pid,install,session,chatVersion:1,toolsVersion:1}), {flag:'wx'})
      started = true
      if (setup && !allowed()) offerSetup(true)
      else launch() // One attempt per activation. No respawn on disconnect.
    } catch { fault = '桌面连接不可用，请检查插件安装与本机目录。' }
  }
  function start() {
    if (disposed) return
    server = createServer(accept)
    server.on('error', () => { fault = '无法启动本机连接。' })
    server.listen('\\\\.\\pipe\\So1Mate.DshCompanion.' + session, publish)
    server.unref()
  }
  ctx.inject(['commands'], scope => {
    scope.commands.register({
      name:'so1mate', description:'守一桌伴的连接与聊天授权状态、启动与撤权', recordInput:false,
      input:{hint:managed ? 'setup | update | rollback | status | start | revoke' :
        setup ? 'setup | status | start | revoke' : 'status | start | revoke'},
      handler:async ({rawInput}) => {
        const cmd = rawInput.trim()
        let text
        if (cmd === 'setup' && setup) text = offerSetup(false)
        else if (managed && (cmd === 'update' || cmd === 'rollback')) text = offerSetup(false,cmd)
        else if (cmd === 'start') text = launch()
        else if (cmd === 'revoke' && owner()) {
          try {
            stopSetup()
            if (ownGrant()) remove(grant)
            chat?.reset()
            for (const socket of clients) socket.destroy()
            text = '此插件的启动、连接和对话授权已撤销。桌宠仍可本地使用。'
          } catch { text = '撤销失败，请在桌宠的「AI 与连接」中重试。' }
        } else text = status()
        return {kind:'success',text}
      }
    })
  })
  const ready = ctx.get('appReady')
  const cancelReady = ready ? ready.onReady(start) : start()
  ctx.effect(() => () => {
    disposed = true
    stopSetup()
    cancelReady?.()
    chat?.close()
    for (const socket of clients) socket.destroy()
    server?.close()
    try {
      if (json(endpoint)?.session === session) remove(endpoint)
      // A host shutdown keeps the installed bundle selected. A disable or removal does not.
      if (install && !enabled(profile) && ownGrant()) remove(grant)
    } catch {}
  })
}
