import { createEndpoint, createRouter, defineRoom, defineServer, matchMaker } from '@colyseus/core'
import { WebSocketTransport } from '@colyseus/ws-transport'
import { initializeApp } from 'firebase-admin/app'
import { MemoryRoom } from './memory.mjs'
import { TemplateRoom } from './template.mjs'

initializeApp({ projectId: process.env.GOOGLE_CLOUD_PROJECT || 'duonest-38dc2' })
matchMaker.controller.standardHttpStatus = true

const server = defineServer({
  transport: new WebSocketTransport({ maxPayload: 4096 }),
  rooms: {
    template: defineRoom(TemplateRoom).filterBy(['mode', 'matchKey']),
    memory: defineRoom(MemoryRoom).filterBy(['mode', 'matchKey'])
  },
  routes: createRouter({
    memoryLobby: createEndpoint('/memory/lobby/:matchKey', { method: 'GET' }, async ctx => {
      ctx.setHeader('Cache-Control', 'no-store')
      const token = ctx.request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
      const user = await MemoryRoom.onAuth(token, { mode: 'duo', matchKey: ctx.params.matchKey })
      if (!user) throw ctx.error(401, { message: 'Unauthorized' })
      return MemoryRoom.lobby(user.matchKey, user.uid)
    })
  })
})
const host = process.env.FIREBASE_AUTH_EMULATOR_HOST ? '127.0.0.1' : '0.0.0.0'
await server.listen(Number(process.env.PORT || 2567), host)
