import { t } from '@colyseus/schema'
import { MinigamePlayer, MinigameRoom } from './room.mjs'

const TemplatePlayer = MinigamePlayer.extend({
  confirmed: t.boolean().default(false)
}, 'TemplatePlayer')

export class TemplateRoom extends MinigameRoom {
  createPlayer() {
    return new TemplatePlayer()
  }

  onCreate(options) {
    super.onCreate(options)
    this.onMessage('confirm', client => {
      if (this.state.phase !== 'playing') return
      const player = this.state.players.get(client.sessionId)
      if (!player || [...this.state.players.values()].some(player => !player.connected)) return

      player.confirmed = true
      if ([...this.state.players.values()].every(player => player.confirmed)) {
        this.state.phase = 'finished'
      }
    })
  }
}
