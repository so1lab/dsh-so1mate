// Separate from the lifecycle pulse. Each Core connection owns exactly one
// short-lived role Agent. Neither grants nor connection tokens enter its prompt.
import { createServer } from 'node:net'
import { randomUUID } from 'node:crypto'

const MAX = 256 * 1024
const validId = id => typeof id === 'string' && /^[0-9a-f]{32}$/.test(id)
const decode = new TextDecoder('utf-8', { fatal:true })

// D5 did not send a mode. An unknown or malformed value grants nothing.
export function toolMode(value = 'chat') {
  if (value === 'chat' || value === 'web' || value === 'native') return value
}

export function roleChannel(session, open, current) {
  const clients = new Map()
  let lease
  const server = createServer(socket => {
    socket.on('error', () => socket.destroy())
    if (!lease || clients.size >= 3) return socket.destroy()
    const expected = lease
    clients.set(socket, stop)
    const controller = new AbortController()
    let role, authenticated = false, busy = false, ended = false
    let pending, buffer = Buffer.alloc(0)
    const live = () => !ended && !socket.destroyed && lease === expected && current(expected)
    function stop() {
      if (ended) return
      ended = true
      clients.delete(socket)
      controller.abort()
      role?.close().catch(() => {})
    }
    function fail(code, id) {
      if (ended) return
      stop()
      socket.end(JSON.stringify({type:'error',code,id:validId(id) ? id : ''}) + '\n')
      socket.destroySoon()
    }
    socket.on('end', stop)
    socket.on('close', stop)
    socket.setTimeout(4000, () => socket.destroy())
    async function receive(frame) {
      const { type, id } = frame
      if (!live()) return fail('denied', id)
      if (busy) return fail('busy', id)
      if (!authenticated) {
        if (type !== 'hello' || frame.version !== 1 || frame.session !== session ||
            frame.token !== expected.token || toolMode(frame.toolMode) !== expected.mode) return fail('denied')
        authenticated = true
        socket.setTimeout(0)
        socket.write('{"type":"ready"}\n')
        return
      }
      if (!validId(id)) return fail('denied')
      if (type === 'accept') {
        if (pending !== id || !role?.accept(id)) return fail('denied', id)
        pending = undefined
        socket.write(JSON.stringify({type:'accepted',id}) + '\n')
        return
      }
      if (type !== 'turn' || typeof frame.context !== 'string' || !frame.context ||
          typeof frame.text !== 'string' || !frame.text.trim()) return fail('denied', id)
      if (pending || expected.seen.has(id)) return fail('busy', id)
      expected.seen.add(id)
      busy = true
      try {
        role ??= await open(controller.signal, expected.mode, live)
        if (!live()) {
          await role.close()
          return fail('denied', id)
        }
        const answer = await role.submit(frame, controller.signal)
        if (!live()) return fail('denied', id)
        const line = JSON.stringify(answer) + '\n'
        if (Buffer.byteLength(line) > MAX) return fail('failed', id)
        pending = id
        socket.write(line)
      } catch (e) {
        fail(e?.code === 'no_model' ? 'no_model' : e?.name === 'TimeoutError' ? 'timeout' : 'failed', id)
      } finally { busy = false }
    }
    socket.on('data', bytes => {
      if (ended) return
      buffer = Buffer.concat([buffer, bytes])
      for (;;) {
        const pos = buffer.indexOf(10)
        if (pos < 0) {
          if (buffer.length >= MAX) fail('denied')
          return
        }
        if (pos >= MAX) return fail('denied')
        let frame
        try { frame = JSON.parse(decode.decode(buffer.subarray(0, pos))) }
        catch { return fail('denied') }
        if (!frame || typeof frame !== 'object') return fail('denied')
        buffer = buffer.subarray(pos+1)
        receive(frame).catch(() => fail('failed', frame.id))
        if (ended) return
      }
    })
  })
  function reset() {
    lease = undefined
    // Revoke immediately, before another tool step can run on a closing pipe.
    for (const [socket, stop] of clients) { stop(); socket.destroy() }
  }
  server.on('error', reset)
  server.listen('\\\\.\\pipe\\So1Mate.DshChat.' + session)
  server.unref()
  return {
    pulse(socket, grant, pid, request) {
      const mode = toolMode(grant.toolMode)
      if (!server.listening || grant.chat !== true || request.chat !== true ||
          !mode || mode !== toolMode(request.toolMode)) { reset(); return }
      if (lease?.socket !== socket || lease.id !== grant.id || lease.pid !== pid || lease.mode !== mode) {
        reset()
        lease = {socket,id:grant.id,pid,mode,token:randomUUID().replaceAll('-',''),seen:new Set()}
      }
      return lease.token
    },
    get mode() { if (lease && current(lease)) return lease.mode },
    reset,
    close() { reset(); server.close() }
  }
}
