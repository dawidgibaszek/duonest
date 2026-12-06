import { createEndpoint, createRouter, defineRoom, defineServer, matchMaker } from '@colyseus/core'
import { WebSocketTransport } from '@colyseus/ws-transport'
import { initializeApp } from 'firebase-admin/app'
import { MemoryRoom } from './memory.mjs'
import { SudokuRoom } from './sudoku.mjs'
import { TemplateRoom } from './template.mjs'
import { MinigameRoom } from './room.mjs'
import { PettingRoom, readPettingScores } from './petting.mjs'
import { readGameResult, recoverDueGameResults } from './gameResults.mjs'

initializeApp({ projectId: process.env.GOOGLE_CLOUD_PROJECT || 'duonest-38dc2' })
matchMaker.controller.standardHttpStatus = true

function duoRoute(path, RoomClass, handle) {
  return createEndpoint(path, { method: 'GET' }, async ctx => {
    ctx.setHeader('Cache-Control', 'no-store')
    const token = ctx.request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
    const user = await RoomClass.onAuth(token, { mode: 'duo', matchKey: ctx.params.matchKey })
    if (!user) throw ctx.error(401, { message: 'Unauthorized' })
    return handle(ctx, user)
  })
}

function duoLobby(path, RoomClass) {
  return duoRoute(path, RoomClass, (_, user) => RoomClass.lobby(user.matchKey, user.uid))
}

function duoResult(game, RoomClass) {
  return duoRoute(`/${game}/result/:matchKey/:roomId`, RoomClass, (ctx, user) => {
    if (!/^[\w-]{1,64}$/.test(ctx.params.roomId)) throw ctx.error(400, { message: 'Invalid room' })
    return readGameResult({ partnershipId: user.matchKey, receiptId: `${game}_${ctx.params.roomId}` }, user.uid)
  })
}

const server = defineServer({
  transport: new WebSocketTransport({ maxPayload: 4096 }),
  rooms: {
    template: defineRoom(TemplateRoom).filterBy(['mode', 'matchKey']),
    memory: defineRoom(MemoryRoom).filterBy(['mode', 'matchKey']),
    sudoku: defineRoom(SudokuRoom).filterBy(['mode', 'matchKey']),
    petting: defineRoom(PettingRoom).filterBy(['mode', 'matchKey'])
  },
  routes: createRouter({
    memoryLobby: duoLobby('/memory/lobby/:matchKey', MemoryRoom),
    sudokuLobby: duoLobby('/sudoku/lobby/:matchKey', SudokuRoom),
    pettingLobby: duoLobby('/petting/lobby/:matchKey', PettingRoom),
    memoryResult: duoResult('memory', MemoryRoom),
    sudokuResult: duoResult('sudoku', SudokuRoom),
    pettingScores: duoRoute('/petting/scores/:matchKey', MinigameRoom, async (ctx, user) => {
      try {
        const rulesVersion = Number(new URL(ctx.request.url).searchParams.get('rulesVersion'))
        return await readPettingScores(user.uid, user.matchKey, rulesVersion)
      } catch (error) {
        if (error?.status === 403) throw ctx.error(403, { message: 'Partnership unavailable' })
        throw error
      }
    })
  })
})
const host = process.env.FIREBASE_AUTH_EMULATOR_HOST ? '127.0.0.1' : '0.0.0.0'
await server.listen(Number(process.env.PORT || 2567), host)

let recoveryRunning = false
async function recover() {
  if (recoveryRunning) return
  recoveryRunning = true
  try {
    await recoverDueGameResults()
  } catch (error) {
    console.error('Could not recover minigame results:', error)
  } finally {
    recoveryRunning = false
  }
}
void recover()
setInterval(recover, 15_000).unref()
