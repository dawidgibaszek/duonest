import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import type { DuoMapPin } from './duoMapPin'
import type { MapFrame, MapRoute } from './duoMapRoute'

export const appleMaps = registerPlugin<{
  snapshot(options: { partner: DuoMapPin; width: number; height: number }): Promise<{ image: string }>
  render(options: {
    id: string
    frame: MapFrame
    clip: MapFrame
    sheet?: MapFrame
    cover?: MapFrame
    interactive?: boolean
    pins?: { mine: DuoMapPin | null; partner: DuoMapPin | null }
    positions?: Partial<Record<'mine' | 'partner', Pick<DuoMapPin, 'latitude' | 'longitude'>>>
    inline?: boolean
    route?: MapRoute
  }): Promise<void>
  addListener(event: 'mapFailed', callback: (result: { id: string }) => void): Promise<PluginListenerHandle>
  remove(options: { id: string }): Promise<void>
  focus(options: { id: string; role: 'mine' | 'partner' }): Promise<void>
  navigate(destination: Pick<DuoMapPin, 'latitude' | 'longitude' | 'name'>): Promise<void>
}>('DuoAppleMaps')
