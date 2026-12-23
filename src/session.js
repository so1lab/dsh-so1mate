import { createHash } from 'node:crypto'
import { localGuide, lookupRelease } from './guide.js'
import { delegate } from './delegation.js'

// DSH's public ToolDefinition uses JSON Schema, independent of the optional
// authoring DSL. Keep this bundle dependency-free and validate again at use.
function tool(name, description, properties, execute) {
  return {
    name, description, timeoutMs: 100_000,
    parameters: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false },
    output: { schema: { type: 'string' }, render: (_, text) => [{ type: 'text', text }] },
    execute,
  }
}

const noChoice = '未收到有效选择。桌面提问已结束，没有可点选的按钮。不得推断同意，请在 DSH 留下说明。'
const dismissed = '用户已主动跳过本次问题，桌面选项已关闭。没有选择，未授权操作。请尊重跳过，结束本轮，不要追问、重复发题或给推荐。'
const reason = {
  started: 'DSH 已开始处理本轮请求',
  ended: 'DSH 本轮已结束，请在 DSH 查看结果',
  failed: 'DSH 本轮未正常结束，请回到 DSH 查看',
  cancelled: 'DSH 本轮已中止',
  approval: '请回到 DSH 核对权限请求',
}

function id(...parts) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32)
}

function plain(s, max) {
  return typeof s === 'string' && s.length <= max && s.trim() === s && s.length > 0 &&
    !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(s)
}

function validQuestion(args) {
  return plain(args?.question, 96) && Array.isArray(args.options) &&
    args.options.length >= 2 && args.options.length <= 4 &&
    args.options.every(item => plain(item, 24)) &&
    new Set(args.options.map(item => item.normalize('NFKC').toLowerCase())).size === args.options.length
}

function publicNote(note) {
  if (!plain(note, 64)) return false
  // Defense in depth only. The sender must intentionally compose a short public
  // note, not quote private output. No redaction or automatic summarization.
  return !/[<>]|(?:api[ _-]?key|access[ _-]?token|password|secret|密码|密钥|验证码|令牌)\s*[:=：]|(?:sk-|gh[pousr]_|github_pat_|bearer\s+)[\w-]{8,}|[a-z]:[\\/]|https?:\/\/|\S+@\S+\.\S+|\d{11,}/iu.test(note.normalize('NFKC'))
}

// Only the selected Agent context ever sees the choice tool or a session
// listener. A separately authorized delegation owns its exact turn.
function attach(agent, bridge, active) {
  const lifetime = new AbortController()
  const disposers = []
  const pendingApprovals = new Map()
  let current = null
  let asking = false
  let tasks = null
  const live = () => !lifetime.signal.aborted && active()
  function clearTimers() {
    for (const timer of pendingApprovals.values()) clearTimeout(timer)
    pendingApprovals.clear()
  }
  function stop() {
    lifetime.abort()
    clearTimers()
    for (const dispose of disposers.splice(0).reverse()) dispose()
  }
  function event(taskId, status, key) {
    return { sessionId: agent.id, taskId, eventId: id(taskId, status, key), status, summary: reason[status] }
  }
  function notify(status, key = '', summary = reason[status]) {
    if (!current || !live()) return
    // Notifications are best effort. Never fail or block the DSH turn.
    void bridge.publish({ ...event(current.taskId, status, key), summary }, lifetime.signal).catch(() => {})
  }
  function start(turn) {
    if (!Number.isSafeInteger(turn) || turn < 0 || current?.turn === turn) return
    clearTimers()
    current = { turn, taskId: id(agent.id, turn), approvalSent: false }
    notify('started')
  }
  function observe(session, record) {
    if (!live() || session !== agent.session) return
    if (tasks?.consume(record)) return
    const data = record.data
    if (record.type === 'turn/start') return start(data.turn)
    if (!current) return
    if (record.type === 'turn/end' && current.turn === data.turn) {
      clearTimers()
      const kind = data.reason?.kind
      if (kind === 'completed' && current.note) notify('report', '', current.note)
      else notify(kind === 'completed' ? 'ended' : kind === 'aborted' ? 'cancelled' : 'failed')
      current = null
    } else if (record.type === 'approval/asked' && !current.approvalSent && !pendingApprovals.has(data.id)) {
      // Suppress approvals settled by policy, or already decided in the UI.
      const task = current
      pendingApprovals.set(data.id, setTimeout(() => {
        pendingApprovals.delete(data.id)
        if (current !== task || task.approvalSent) return
        task.approvalSent = true
        notify('approval', data.id)
      }, 1000))
    } else if (record.type === 'approval/decided') {
      clearTimeout(pendingApprovals.get(data.id))
      pendingApprovals.delete(data.id)
    }
  }
  const report = tool('so1mate_report',
    '仅当用户明确要求在守一桌伴上通知或汇报时调用。本轮正常结束后才转发。限单行 1 至 64 字，每轮一次。署名 DSH，直接向用户汇报，简要区分用户选择、你的建议和已核实的结果。选择只代表偏好，不代表执行。禁止代用户或大肥鱼发言，禁止复制对话、隐私、路径、联系方式、密钥或未经证实的结果。不会批准操作。',
    { note: { type: 'string' } },
    async (args, exec) => {
      if (!live() || exec.agent !== agent || !current || !exec.callId || exec.signal.aborted) return '当前无法排入桌伴简报。'
      if (current.dismissed) return dismissed
      if (current.note) return '本轮已有一条简报，未替换。'
      if (!publicNote(args?.note)) return '简报未加入，请使用 1 至 64 字的公开单行文字，去掉敏感信息和尖括号。'
      current.note = args.note
      return '简报已排队，仅在本轮正常结束时尝试转发。尚未确认送达。'
    })
  const ask = tool('so1mate_ask',
    '在守一桌伴显示一个简短的偏好问题，等待用户点选。仅用于普通选择，不能授权、确认或执行敏感操作。问题限 96 字，选项 2 至 4 项，各限 24 字。不得包含秘密。',
    { question: { type: 'string' }, options: { type: 'array', items: { type: 'string' } } },
    async (args, exec) => {
      if (!live() || exec.agent !== agent || !current || asking || !exec.callId || exec.signal.aborted) return noChoice
      if (current.dismissed) return dismissed
      if (!validQuestion(args)) return '问题和选项需为简短单行文字，提供 2 至 4 个不同的选项。'
      const task = current
      const signal = AbortSignal.any([lifetime.signal, exec.signal, AbortSignal.timeout(90_000)])
      const evt = { ...event(task.taskId, 'needs_choice', exec.callId), summary: args.question, options: args.options }
      asking = true
      try {
        const result = await bridge.publish(evt, signal)
        if (live() && !signal.aborted && current === task && result?.reason === 'dismissed') {
          task.dismissed = true
          task.note = null
          return dismissed
        }
        if (!live() || signal.aborted || current !== task || !result?.ok ||
            !Number.isInteger(result.answer) || result.answer < 0 || result.answer >= args.options.length) return noChoice
        return JSON.stringify({ selection: result.answer + 1, label: args.options[result.answer], selectedBy: 'user', grantsPermission: false })
      } catch {
        return noChoice
      } finally {
        asking = false
      }
    })
  try {
    disposers.push(agent.ctx.tools.register(ask))
    disposers.push(agent.ctx.tools.register(report))
    disposers.push(agent.ctx.on('session/event', observe))
    tasks = delegate(agent, bridge, () => live() && !current && !asking, lifetime.signal)
    if (tasks) disposers.push(tasks.stop)
    // A user may explicitly bind in the middle of their current turn.
    const boundary = agent.ctx.agents.turnBoundaryOf(agent.session)
    if (boundary.openTurnStartSeq != null) start(boundary.lastTurn)
    return stop
  } catch (error) {
    stop()
    throw error
  }
}

export function installLink(ctx, bridge, pinned) {
  const lifetime = new AbortController()
  let binding = null
  let approval = null
  let connecting = false
  const alive = agent => !!agent && !lifetime.signal.aborted && ctx.agents.get(agent.id) === agent
  function bind(agent) {
    if (!alive(agent) || binding || !plain(agent.id, 256)) return false
    const entry = { agent }
    binding = entry
    try {
      bridge.bind(agent.id)
      entry.stop = attach(agent, bridge, () => binding === entry)
      return true
    } catch {
      binding = null
      void bridge.unbind(agent.id)
      ctx.logger?.warn('守一桌伴无法关联本次会话，请检查 DSH 版本和工具注册。')
      return false
    }
  }
  function detach(agent) {
    if (!binding || binding.agent !== agent) return
    const prior = binding
    binding = null
    prior.stop()
    return bridge.unbind(agent.id)
  }
  // Missing/denied approval never grants access. Headless tests and dedicated
  // profiles can pin an exact session without making an approval service mandatory.
  ctx.inject(['approval'], scope => {
    approval = scope.approval
    return () => { approval = null }
  })
  ctx.tools.register(tool('so1mate_setup',
    '守一桌伴安装与配对说明。guide 仅本地检查，check_release 仅在用户明确要求检查版本时经批准查询 GitHub 稳定版元数据。不会下载或运行程序。',
    { mode: { type: 'string', enum: ['guide', 'check_release'] } },
    async (args, exec) => {
      const signal = AbortSignal.any([exec.signal, lifetime.signal])
      if (!alive(exec.agent) || signal.aborted) return '请在当前活动会话中操作。'
      if (args.mode === 'guide') return localGuide(await bridge.status(signal))
      if (args.mode !== 'check_release' || !approval) return '未获本次检查授权，请参考随包 GUIDE.zh.md。'
      const outcome = await approval.request({
        agent: exec.agent, callId: exec.callId, signal, toolName: 'so1mate_setup',
        reason: '允许访问 GitHub 公开接口查询守一桌伴稳定版信息吗？不上传本机档案、对话或密钥。'
      })
      if (outcome !== 'allowed-once' || signal.aborted || !alive(exec.agent)) return '已取消版本检查。'
      return lookupRelease(signal)
    }))
  ctx.tools.register(tool('so1mate_link',
    '守一桌伴。用户明确要求本会话接入或断开时使用 connect 或 disconnect。status 检查连接。支持任务提醒、偏好选择、简报和已授权的桌伴委派。',
    { mode: { type: 'string', enum: ['connect', 'disconnect', 'status'] } },
    async (args, exec) => {
      const agent = exec.agent
      if (!alive(agent) || exec.signal.aborted) return '请在当前活动会话中操作。'
      if (args.mode === 'disconnect') {
        if (binding?.agent !== agent) return '当前会话未关联。'
        await detach(agent)
        return '已断开当前会话。'
      }
      if ((pinned && pinned !== agent.id) || (binding && binding.agent !== agent)) return '当前会话未获关联，不能接管其他会话。'
      const signal = AbortSignal.any([exec.signal, lifetime.signal])
      const seq = ctx.agents.turnBoundaryOf(agent.session).openTurnStartSeq
      const valid = () => !signal.aborted && alive(agent) && !binding &&
        ctx.agents.turnBoundaryOf(agent.session).openTurnStartSeq === seq
      try {
        const state = await bridge.status(signal)
        if (!state?.ok) return localGuide(state)
      } catch { return localGuide() }
      if (binding?.agent === agent) return '当前会话已关联守一桌伴。'
      if (args.mode !== 'connect') return '守一桌伴在线，当前会话尚未关联。'
      if (!approval || connecting || !valid()) return '关联需本人在 DSH 确认，本次未连接。'
      connecting = true
      try {
        const outcome = await approval.request({
          agent, callId: exec.callId, signal, toolName: 'so1mate_link',
          reason: '允许本次会话与本机守一桌伴互传任务提醒、偏好选择和你要求的公开简报吗？桌伴另行授权委派后，空闲时还会提交文字请求或经确认的修订材料，并接收对应的最终文字。不会代批操作。'
        })
        if (outcome === 'allowed-once' && valid()) {
          if (bridge.claim) {
            const claim = await bridge.claim(agent.id, signal)
            if (!claim?.ok) return claim?.reason === '-32010'
              ? '守一桌伴已关联另一个 DSH 会话。请先在原会话断开，再尝试关联。'
              : '守一桌伴未确认关联，请检查连接后重试。'
            if (!valid()) {
              await bridge.unbind(agent.id)
              return '本次请求已过期，未关联。'
            }
          }
          if (bind(agent)) return '已关联当前会话。可以在守一桌伴接收任务提醒、用户要求的简报和回答偏好问题。'
        }
      } catch { /* No approval, no binding. */ }
      finally { connecting = false }
      return '未获得有效的本次关联确认，当前会话未连接。'
    }))
  ctx.on('agent/disposed', ({ agent }) => { void detach(agent) })
  if (pinned) {
    ctx.on('agent/created', ({ agent }) => { if (agent.id === pinned) bind(agent) })
    bind(ctx.agents.get(pinned))
  }
  return async () => {
    lifetime.abort()
    if (binding) await detach(binding.agent)
    return bridge.close()
  }
}
