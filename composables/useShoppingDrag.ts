import { onBeforeUnmount, shallowRef } from 'vue'

type ShoppingGrip = { kind: 'category' | 'item'; id: string; label: string }
export type ShoppingDrop = { category: string; item?: string; after: boolean }
type Gesture = ShoppingGrip & { pointer: number; x: number; y: number; active: boolean; drop?: ShoppingDrop }

export function useShoppingDrag(onDrop: (source: ShoppingGrip, drop: ShoppingDrop) => void) {
  const drag = shallowRef<Gesture>()
  let list: HTMLElement | null = null
  let scroller: HTMLElement | undefined
  let frame = 0
  let startX = 0
  let startY = 0

  function targetAt(gesture: Gesture): ShoppingDrop | undefined {
    const node = document.elementFromPoint(gesture.x, gesture.y)
    const section = node?.closest<HTMLElement>('[data-shopping-category]')
    if (!section || !list?.contains(section)) return
    const category = section.dataset.shoppingCategory!
    if (gesture.kind === 'category') {
      if (category === gesture.id) return
      const { top, height } = section.getBoundingClientRect()
      return { category, after: gesture.y >= top + height / 2 }
    }
    const row = node?.closest<HTMLElement>('[data-shopping-item]:not([inert])')
    if (!row) return { category, after: false }
    if (row.dataset.shoppingItem === gesture.id) return
    const { top, height } = row.getBoundingClientRect()
    return { category, item: row.dataset.shoppingItem, after: gesture.y >= top + height / 2 }
  }

  function scrollDuringDrag() {
    const gesture = drag.value
    if (!gesture?.active) return
    if (scroller) {
      const bounds = scroller.getBoundingClientRect()
      const triggerTop = bounds.top + 88
      const triggerBottom = bounds.bottom - 88
      const distance = gesture.y < triggerTop ? gesture.y - triggerTop : Math.max(gesture.y - triggerBottom, 0)
      if (distance) {
        const before = scroller.scrollTop
        scroller.scrollTop += Math.sign(distance) * Math.min(20, Math.ceil(Math.abs(distance) / 4))
        if (before !== scroller.scrollTop) drag.value = { ...gesture, drop: targetAt(gesture) }
      }
    }
    frame = requestAnimationFrame(scrollDuringDrag)
  }

  function start(event: PointerEvent, source: ShoppingGrip) {
    if (!event.isPrimary || event.button !== 0 || drag.value) return
    const handle = event.currentTarget as HTMLElement
    list = handle.closest<HTMLElement>('[data-shopping-list]')
    if (!list) return
    const content = handle.closest('ion-content') as (HTMLElement & { getScrollElement(): Promise<HTMLElement> }) | null
    event.preventDefault()
    handle.focus({ preventScroll: true })
    handle.setPointerCapture(event.pointerId)
    startX = event.clientX
    startY = event.clientY
    drag.value = { ...source, pointer: event.pointerId, x: startX, y: startY, active: false }
    void content?.getScrollElement().then(element => {
      if (drag.value?.pointer === event.pointerId) scroller = element
    })
  }

  function move(event: PointerEvent) {
    const gesture = drag.value
    if (!gesture || gesture.pointer !== event.pointerId) return
    const { clientX: x, clientY: y } = event
    if (!gesture.active && Math.hypot(x - startX, y - startY) < 6) return
    const next = { ...gesture, x, y, active: true }
    drag.value = { ...next, drop: targetAt(next) }
    if (!gesture.active) frame = requestAnimationFrame(scrollDuringDrag)
  }

  function cancel(event?: PointerEvent) {
    if (event && drag.value?.pointer !== event.pointerId) return
    cancelAnimationFrame(frame)
    drag.value = undefined
    list = null
    scroller = undefined
  }

  function end(event: PointerEvent) {
    const gesture = drag.value
    if (!gesture || gesture.pointer !== event.pointerId) return
    const drop = gesture.active ? targetAt({ ...gesture, x: event.clientX, y: event.clientY }) : undefined
    cancel()
    if (drop) onDrop(gesture, drop)
  }

  onBeforeUnmount(() => cancel())
  return { drag, start, move, cancel, end }
}
