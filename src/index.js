import { createBridge } from './bridge.js'
import { installLink } from './session.js'

export const name = 'dsh-so1mate'
export const inject = ['agents', 'tools']

export function apply(ctx, config = {}) {
  return installLink(ctx, createBridge(config), config.sessionId ?? process.env.SO1MATE_DSH_SESSION)
}
