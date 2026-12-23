import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { installLink } from '../src/session.js'

function fake(pin, approval = 'allowed-once') {
  const events = [], sessions = new Map(), prompts = []
  const agents = {
    get: key => sessions.get(key),
    turnBoundaryOf: session => ({ openTurnStartSeq: session.turn, lastTurn: session.turn })
  }
  function scope() {
    const hooks = new Map(), tools = new Map()
    return {
      tools: {
        register(tool) {
          assert.ok(!tools.has(tool.name))
          tools.set(tool.name, tool)
          return () => tools.delete(tool.name)
        },
        get: name => tools.get(name)
      },
      agents,
      on(name, fn) { hooks.set(name, fn); return () => hooks.delete(name) },
      emit(name, ...args) { hooks.get(name)?.(...args) },
      inject(deps, setup) {
        assert.deepEqual(deps, ['approval'])
        if (approval) setup({ approval: { async request(req) { prompts.push(req); return approval } } })
      }
    }
  }
  const ctx = scope()
  function spawn(id) {
    const agent = { id, ctx: scope(), session: { turn: null } }
    sessions.set(id, agent)
    ctx.emit('agent/created', { agent })
    return agent
  }
  function send(agent, type, data) {
    if (type === 'turn/start') agent.session.turn = data.turn
    agent.ctx.emit('session/event', agent.session, { type, data })
    if (type === 'turn/end') agent.session.turn = null
  }
  const bridge = {
    async status() { return { ok: true } },
    bind(agent) { bridge.bound = agent },
    async unbind(agent) { if (bridge.bound === agent) bridge.bound = null },
    async publish(event, signal) {
      assert.equal(bridge.bound, event.sessionId)
      events.push(event)
      if (event.status === 'needs_choice') return bridge.choice(signal)
      return { ok: true }
    },
    async choice() { return { ok: true, answer: 1 } },
    close() { bridge.stopped = true }
  }
  const old = spawn('old')
  const close = installLink(ctx, bridge, pin)
  function call(agent, id = 'foo') {
    return { agent, callId: id, signal: new AbortController().signal }
  }
  function link(agent, mode) { return ctx.tools.get('so1mate_link').execute({ mode }, call(agent)) }
  return { send, spawn, call, old, prompts, ctx, bridge, events, link, close }
}

const question = { question: '要详细版还是简短版？', options: ['详细版', '简短版'] }

test('skip closes this turn and blocks repeated prompts or a delayed note', async () => {
  const t = fake('old')
  t.bridge.choice = async () => ({ ok: false, reason: 'dismissed' })
  t.send(t.old, 'turn/start', { turn: 1 })
  const ask = t.old.ctx.tools.get('so1mate_ask')
  const report = t.old.ctx.tools.get('so1mate_report')
  assert.match(await ask.execute(question, t.call(t.old)), /跳过/)
  assert.match(await ask.execute(question, t.call(t.old, 'second')), /跳过/)
  assert.match(await report.execute({note: '看看建议'}, t.call(t.old, 'note')), /跳过/)
  t.send(t.old, 'turn/end', {turn: 1, reason: {kind: 'completed'}})
  assert.deepEqual(t.events.map(e => e.status), ['started','needs_choice','ended'])
  await t.close()
})

test('accept one explicit note but publish only once on a normal turn end', async () => {
  const t = fake('old')
  const outsider = t.spawn('outsider')
  assert.equal(outsider.ctx.tools.get('so1mate_report'), undefined)
  const report = t.old.ctx.tools.get('so1mate_report')
  t.send(t.old, 'turn/start', { turn: 1 })
  assert.match(await report.execute({ note: '跨会话消息' }, t.call(outsider)), /无法排入/)
  for (const note of ['', 'a'.repeat(65), 'A\nB', '\u200b', '中文<>', '<b>内容', '密钥：123456', 'sk-' + 'a'.repeat(12)]) {
    assert.match(await report.execute({ note }, t.call(t.old)), /未加入/)
  }
  const note = '选好了三本有趣的书，一起看看吧。'
  assert.match(await report.execute({ note }, t.call(t.old)), /尚未确认送达/)
  assert.match(await report.execute({ note: '覆盖' }, t.call(t.old)), /未替换/)
  t.send(t.old, 'assistant/message', { text: 'private!' })
  assert.deepEqual(t.events.map(e => e.status), ['started'])
  t.send(t.old, 'turn/end', { turn: 1, reason: { kind: 'completed' } })
  t.send(t.old, 'turn/start', { turn: 2 })
  t.send(t.old, 'turn/end', { turn: 2, reason: { kind: 'completed' } })
  assert.equal(t.events[1].summary, note)
  assert.deepEqual(t.events.map(e => e.status), ['started', 'report', 'started', 'ended'])
  assert.ok(!JSON.stringify(t.events).includes('private!'))
  await t.close()
})

test('no report survives errors, cancellation, skipped turns or unbind', async () => {
  const t = fake('old')
  const report = t.old.ctx.tools.get('so1mate_report')
  for (const [turn, kind] of ['aborted', 'max-tokens', 'error', 'blocked', 'disconnect'].entries()) {
    t.send(t.old, 'turn/start', { turn })
    await report.execute({ note: '不要转发' }, t.call(t.old))
    if (kind === 'disconnect') await t.link(t.old, 'disconnect')
    t.send(t.old, 'turn/end', { turn, reason: { kind } })
  }
  assert.deepEqual(t.events.map(e => e.status), [
    'started', 'cancelled', 'started', 'failed', 'started', 'failed', 'started', 'failed', 'started'
  ])
  assert.ok(!JSON.stringify(t.events).includes('不要转发'))
  await t.close()
})

test('interactive claims reject conflicts and discard late successful connections', async () => {
  const t = fake()
  t.send(t.old, 'turn/start', { turn: 1 })
  t.bridge.claim = async () => ({ ok: false, reason: '-32010' })
  assert.match(await t.link(t.old, 'connect'), /另一个 DSH 会话/)
  assert.equal(t.bridge.bound, undefined)
  assert.equal(t.old.ctx.tools.get('so1mate_ask'), undefined)
  t.bridge.claim = async session => {
    t.bridge.bound = session
    t.send(t.old, 'turn/start', { turn: 2 })
    return { ok: true }
  }
  assert.match(await t.link(t.old, 'connect'), /已过期/)
  assert.equal(t.bridge.bound, null)
  assert.equal(t.events.length, 0)
  t.bridge.claim = async () => ({ ok: true })
  assert.match(await t.link(t.old, 'connect'), /已关联/)
  assert.equal(t.bridge.bound, t.old.id)
  assert.equal(t.events.length, 1)
  await t.close()
})

test('guide stays local and check_release requires a one-time DSH approval', async () => {
  const t = fake(null, 'rejected')
  const setup = t.ctx.tools.get('so1mate_setup')
  assert.match(await setup.execute({ mode: 'guide' }, t.call(t.old)), /已配对/)
  assert.equal(t.prompts.length, 0)
  assert.match(await setup.execute({ mode: 'check_release' }, t.call(t.old)), /取消/)
  assert.equal(t.prompts.length, 1)
  assert.equal(t.prompts[0].toolName, 'so1mate_setup')
  assert.equal(t.events.length, 0)
  await t.close()
})

test('only a pinned session generates turn events and gets the choice tool', async () => {
  const t = fake('target')
  const target = t.spawn('target')
  t.send(t.old, 'turn/start', { turn: 1 })
  assert.ok(!t.old.ctx.tools.get('so1mate_ask'))
  t.send(target, 'turn/start', { turn: 1 })
  t.send(target, 'assistant/message', { text: 'private!' })
  target.ctx.emit('session/event', t.old.session, { type: 'turn/end', data: { turn: 1 } })
  const ask = target.ctx.tools.get('so1mate_ask')
  assert.match(await ask.execute(question, t.call(t.old)), /未收到有效选择/)
  const value = await ask.execute(question, t.call(target))
  assert.deepEqual(JSON.parse(value), { selection: 2, label: '简短版', selectedBy: 'user', grantsPermission: false })
  t.send(target, 'turn/end', { turn: 1, reason: { kind: 'completed' } })
  t.send(target, 'turn/end', { turn: 1, reason: { kind: 'completed' } })
  assert.deepEqual(t.events.map(e => e.status), ['started', 'needs_choice', 'ended'])
  assert.ok(!JSON.stringify(t.events).includes('private!'))
  assert.equal(new Set(t.events.map(e => e.taskId)).size, 1)
  assert.equal(new Set(t.events.map(e => e.eventId)).size, 3)
  assert.equal(t.prompts.length, 0)
  await t.close()
  assert.equal(target.ctx.tools.get('so1mate_ask'), undefined)
  assert.equal(t.bridge.bound, null)
  assert.ok(t.bridge.stopped)
})

test('link requires live user approval and does not implicitly rebind on agent resume', async () => {
  for (const value of [null, 'unavailable', 'rejected', 'cancelled']) {
    const t = fake(null, value)
    await t.link(t.old, 'connect')
    assert.equal(t.old.ctx.tools.get('so1mate_ask'), undefined)
    t.close()
  }
  const t = fake()
  t.send(t.old, 'turn/start', { turn: 5 })
  await t.link(t.old, 'connect')
  assert.equal(t.prompts.length, 1)
  assert.equal(t.events[0].status, 'started')
  const other = t.spawn('second')
  assert.match(await t.link(other, 'connect'), /不能接管/)
  await t.link(other, 'disconnect')
  assert.ok(t.old.ctx.tools.get('so1mate_ask'))
  t.ctx.emit('agent/disposed', { agent: t.old })
  assert.equal(t.old.ctx.tools.get('so1mate_ask'), undefined)
  const resumed = t.spawn('old')
  assert.equal(resumed.ctx.tools.get('so1mate_ask'), undefined)
  t.close()
})

test('differentiate failed and aborted turns, do not leak errors or raw approvals', async () => {
  const t = fake('old')
  for (const [n, kind] of ['error', 'aborted', 'blocked', 'max-tokens'].entries()) {
    const turn = 1 + n
    t.send(t.old, 'turn/start', { turn })
    t.send(t.old, 'approval/asked', { id: 'short', reason: 'private!' })
    t.send(t.old, 'approval/decided', { id: 'short' })
    if (!n) {
      t.send(t.old, 'approval/asked', { id: 'long', reason: 'private!' })
      t.send(t.old, 'approval/asked', { id: 'another', reason: 'private!' })
      await delay(1030)
    }
    t.send(t.old, 'turn/end', { turn, reason: { kind, message: 'private!' } })
  }
  assert.deepEqual(t.events.map(e => e.status), ['started', 'approval', 'failed', 'started', 'cancelled', 'started', 'failed', 'started', 'failed'])
  assert.equal(new Set(t.events.map(e => e.taskId)).size, 4)
  assert.ok(!JSON.stringify(t.events).includes('private!'))
  t.close()
})

test('reject malformed options and stale callbacks; disconnect cancels the active question', async () => {
  const t = fake('old')
  t.send(t.old, 'turn/start', { turn: 1 })
  const ask = t.old.ctx.tools.get('so1mate_ask')
  for (const options of [['A', 'a'], ['A'], ['A', 'B', 'C', 'D', 'E'], ['X'.repeat(25), 'A'], ['A', 'B\nC']]) {
    await ask.execute({ ...question, options }, t.call(t.old))
  }
  assert.equal(t.events.length, 1)
  t.bridge.choice = async () => ({ ok: true, answer: 99 })
  assert.match(await ask.execute(question, t.call(t.old)), /未收到有效选择/)
  let fired = false
  t.bridge.choice = signal => new Promise(resolve => signal.addEventListener('abort', () => {
    fired = true
    resolve({ ok: true, answer: 0 })
  }))
  const pending = ask.execute(question, t.call(t.old, 'abc'))
  assert.match(await ask.execute(question, t.call(t.old, 'def')), /未收到有效选择/)
  await t.link(t.old, 'disconnect')
  assert.match(await pending, /未收到有效选择/)
  assert.ok(fired)
  t.close()
})
