import { CapacitorHttp, registerPlugin } from '@capacitor/core'
import type { DuoMapPin } from './duoMapPin'
import type { MapFrame, MapRoute } from './duoMapRoute'

export const androidMapAvatars = registerPlugin<{
  isConfigured(): Promise<{ configured: boolean }>
  setMarkers(options: { id: string; points: Array<Omit<DuoMapPin, 'avatar'> & { icon?: string }> }): Promise<void>
  setRoute(options: { id: string; route: MapRoute }): Promise<void>
  placeRoute(options: { id: string; frame: MapFrame; clip: MapFrame; interactive: boolean }): Promise<void>
  removeRoute(options: { id: string }): Promise<void>
  waitForTiles(options: { id: string }): Promise<void>
}>('DuoGoogleMapPreview')

export async function androidMapAvatar(point: DuoMapPin, withLabel = false) {
  const canvas = document.createElement('canvas')
  canvas.width = withLabel ? 224 : 96
  canvas.height = withLabel ? 130 : 96
  const ctx = canvas.getContext('2d')!
  const center = canvas.width / 2
  if (withLabel) {
    ctx.font = '600 23px sans-serif'
    const width = Math.min(214, Math.max(54, ctx.measureText(point.name).width + 24))
    ctx.fillStyle = '#fffaf2'
    ctx.beginPath()
    ctx.roundRect(center - width / 2, 91, width, 34, 17)
    ctx.fill()
    ctx.fillStyle = '#1c1b19'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(point.name, center, 109, width - 18)
  }
  ctx.fillStyle = 'white'
  ctx.shadowColor = 'rgba(36, 27, 32, .24)'
  ctx.shadowBlur = 7
  ctx.shadowOffsetY = 3
  ctx.beginPath()
  ctx.arc(center, 48, 43, 0, Math.PI * 2)
  ctx.fill()
  ctx.shadowColor = 'transparent'
  ctx.beginPath()
  ctx.arc(center, 48, 37, 0, Math.PI * 2)
  ctx.clip()
  ctx.fillStyle = point.color || '#1c1b19'
  ctx.fillRect(0, 0, 96, 96)
  ctx.fillStyle = 'white'
  ctx.font = 'bold 44px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(Array.from(point.name.trim())[0]?.toLocaleUpperCase('pl-PL') || '?', center, 49)
  if (point.avatar) {
    try {
      const photo = new Image()
      if (point.avatar.startsWith('https://')) {
        const response = await CapacitorHttp.get({ url: point.avatar, responseType: 'arraybuffer', connectTimeout: 4000, readTimeout: 5000 })
        if (response.status !== 200) throw new Error('Avatar unavailable')
        photo.src = 'data:image/*;base64,' + response.data
      } else if (point.avatar.startsWith('data:image/')) {
        photo.src = point.avatar
      } else {
        photo.crossOrigin = 'anonymous'
        photo.src = point.avatar
      }
      await photo.decode()
      const side = Math.min(photo.naturalWidth, photo.naturalHeight)
      ctx.drawImage(photo, (photo.naturalWidth - side) / 2, (photo.naturalHeight - side) / 2, side, side, center - 37, 11, 74, 74)
    } catch { /* Keep the profile initial if the photo cannot be loaded. */ }
  }
  return canvas.toDataURL('image/png')
}
