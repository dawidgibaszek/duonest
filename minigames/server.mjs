import { createEndpoint, createRouter, defineRoom, defineServer, matchMaker } from '@colyseus/core'
import { WebSocketTransport } from '@colyseus/ws-transport'
import { initializeApp } from 'firebase-admin/app'
import { MemoryRoom } from './memory.mjs'
import { SudokuRoom } from './sudoku.mjs'
import { TemplateRoom } from './template.mjs'

initializeApp({ projectId: process.env.GOOGLE_CLOUD_PROJECT || 'duonest-38dc2' })
matchMaker.controller.standardHttpStatus = true

function duoLobby(path, RoomClass) {
  return createEndpoint(path, { method: 'GET' }, async ctx => {
    ctx.setHeader('Cache-Control', 'no-store')
    const token = ctx.request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
    const user = await RoomClass.onAuth(token, { mode: 'duo', matchKey: ctx.params.matchKey })
    if (!user) throw ctx.error(401, { message: 'Unauthorized' })
    return RoomClass.lobby(user.matchKey, user.uid)
  })
}

const server = defineServer({
  transport: new WebSocketTransport({ maxPayload: 4096 }),
  rooms: {
    template: defineRoom(TemplateRoom).filterBy(['mode', 'matchKey']),
    memory: defineRoom(MemoryRoom).filterBy(['mode', 'matchKey']),
    sudoku: defineRoom(SudokuRoom).filterBy(['mode', 'matchKey'])
  },
  routes: createRouter({
    memoryLobby: duoLobby('/memory/lobby/:matchKey', MemoryRoom),
    sudokuLobby: duoLobby('/sudoku/lobby/:matchKey', SudokuRoom)
  })
})
const host = process.env.FIREBASE_AUTH_EMULATOR_HOST ? '127.0.0.1' : '0.0.0.0'
await server.listen(Number(process.env.PORT || 2567), host)
