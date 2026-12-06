import type { HistoryCoordinate } from '~/composables/useDuoLocationHistory'

export type MapRouteStop = { lat: number; lng: number; label: string }
export type MapRoute = {
  paths: HistoryCoordinate[][]
  landmarks: Array<MapRouteStop & { badge: 'A' | 'B' | 'Ⅱ' }>
}

export function mapRoute(paths: HistoryCoordinate[][], stops: MapRouteStop[]): MapRoute {
  const segments = paths.filter(path => path.length)
  const first = segments[0]?.[0]
  const last = segments.at(-1)?.at(-1)
  return {
    paths: segments,
    landmarks: [
      ...(first ? [{ lat: first[0], lng: first[1], label: 'Początek podróży', badge: 'A' as const }] : []),
      ...(last ? [{ lat: last[0], lng: last[1], label: 'Koniec podróży', badge: 'B' as const }] : []),
      ...stops.map(stop => ({ ...stop, badge: 'Ⅱ' as const }))
    ]
  }
}

export type MapFrame = { x: number; y: number; width: number; height: number }

export function inlineMapClip(element: HTMLElement): MapFrame {
  let left = 0
  let top = 0
  let right = innerWidth
  let bottom = innerHeight
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(parent)
    if (overflowX === 'visible' && overflowY === 'visible') continue
    const rect = parent.getBoundingClientRect()
    if (overflowX !== 'visible') {
      left = Math.max(left, rect.left + parent.clientLeft)
      right = Math.min(right, rect.left + parent.clientLeft + parent.clientWidth)
    }
    if (overflowY !== 'visible') {
      top = Math.max(top, rect.top + parent.clientTop)
      bottom = Math.min(bottom, rect.top + parent.clientTop + parent.clientHeight)
    }
  }
  return { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) }
}
