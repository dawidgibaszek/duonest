import { keyboardScrollDelta, keyboardViewport } from '~/utils/keyboardViewport'

const typingInput = new Set(['text', 'search', 'email', 'tel', 'url', 'password', 'number'])

function focusedField() {
  let active = document.activeElement
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement
  if (!(active instanceof HTMLElement) || active.inputMode === 'none') return null
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
    if (active.disabled || active.readOnly) return null
    if (active instanceof HTMLInputElement && !typingInput.has(active.type)) return null
    return active
  }
  return active.isContentEditable ? active : null
}

// Follow slots as well as shadow hosts to include the real scroll surface inside ion-content.
function parentOf(node: Element): Element | null {
  if (node.assignedSlot) return node.assignedSlot
  if (node.parentElement) return node.parentElement
  const root = node.getRootNode()
  return root instanceof ShadowRoot ? root.host : null
}

function fieldLayout(field: HTMLElement) {
  let control = field
  const scrollers: HTMLElement[] = []
  for (let node = parentOf(field); node; node = parentOf(node)) {
    if (!(node instanceof HTMLElement)) continue
    if (node.matches('ion-input, ion-textarea, ion-searchbar')) control = node
    if (node.matches('ion-modal, ion-app')) return { surface: node, control, scrollers }
    if (['auto', 'scroll'].includes(getComputedStyle(node).overflowY)) scrollers.push(node)
  }
  return null
}

function reveal(control: HTMLElement, scroll: HTMLElement, top: number, bottom: number) {
  const box = scroll.getBoundingClientRect()
  const content = scroll.getRootNode()
  // Fullscreen ion-content can extend underneath the page header and footer.
  if (content instanceof ShadowRoot && content.host.matches('ion-content')) {
    const bounds = content.host.getBoundingClientRect()
    top = Math.max(top, bounds.top)
    bottom = Math.min(bottom, bounds.bottom)
  }
  const delta = keyboardScrollDelta(control.getBoundingClientRect(), Math.max(top, box.top), Math.min(bottom, box.bottom))
  if (Math.abs(delta) >= 1) scroll.scrollTop += delta
}

export default defineNuxtPlugin((nuxtApp) => {
  const events = new AbortController()
  const options = { signal: events.signal, capture: true }
  const viewport = window.visualViewport
  let restingHeight = window.innerHeight
  let restingWidth = window.innerWidth
  let nativeHeight: number | null = null
  let frame = 0
  let settleTimer = 0
  let surface: HTMLElement | null = null
  let observed: HTMLElement[] = []
  const observer = new ResizeObserver(() => schedule())

  function observe(elements: HTMLElement[]) {
    if (observed.length === elements.length && observed.every((el, i) => el === elements[i])) return
    observer.disconnect()
    observed = elements
    for (const el of observed) observer.observe(el)
  }

  function reset() {
    observe([])
    surface?.removeAttribute('data-dn-keyboard')
    surface?.style.removeProperty('--dn-keyboard-top')
    surface?.style.removeProperty('--dn-keyboard-height')
    surface = null
  }

  function update() {
    frame = 0
    const field = focusedField()
    const height = window.innerHeight
    const width = window.innerWidth
    if (width !== restingWidth || (!field && nativeHeight === null) || height > restingHeight) {
      restingWidth = width
      restingHeight = height
    }
    const visible = keyboardViewport({ restingHeight, layoutHeight: height, keyboardHeight: nativeHeight, visual: viewport })
    if (!field || !visible) return reset()
    const layout = fieldLayout(field)
    if (!layout) return reset()
    if (surface !== layout.surface) {
      reset()
      surface = layout.surface
    }
    const size = visible.height < 360 ? 'compact' : 'open'
    if (surface.dataset.dnKeyboard !== size) surface.dataset.dnKeyboard = size
    surface.style.setProperty('--dn-keyboard-top', visible.top + 'px')
    surface.style.setProperty('--dn-keyboard-height', visible.height + 'px')
    observe([layout.control, ...layout.scrollers])
    for (const scroll of layout.scrollers) reveal(layout.control, scroll, visible.top, visible.top + visible.height)
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(update)
  }

  // WebKit can pan the viewport after focus; sheet animations can also finish
  // after the keyboard event. Always re-read the current focus at that point.
  function settle() {
    schedule()
    window.clearTimeout(settleTimer)
    settleTimer = window.setTimeout(schedule, 350)
  }

  function show(event: Event) {
    const { keyboardHeight, detail } = event as CustomEvent<{ keyboardHeight?: number }> & { keyboardHeight?: number }
    nativeHeight = Math.max(0, keyboardHeight ?? detail?.keyboardHeight ?? nativeHeight ?? 0)
    settle()
  }

  function hide() {
    nativeHeight = null
    settle()
  }

  document.addEventListener('ionModalWillDismiss', event => {
    const field = focusedField()
    if (field && fieldLayout(field)?.surface === event.target) field.blur()
    settle()
  }, options)
  for (const name of ['focusin', 'focusout', 'ionModalDidPresent', 'ionBreakpointDidChange']) {
    document.addEventListener(name, settle, options)
  }
  document.addEventListener('input', schedule, options)
  window.addEventListener('keyboardWillShow', show, options)
  window.addEventListener('keyboardDidShow', show, options)
  window.addEventListener('keyboardWillHide', hide, options)
  window.addEventListener('keyboardDidHide', hide, options)
  window.addEventListener('resize', settle, options)
  viewport?.addEventListener('resize', settle, options)
  viewport?.addEventListener('scroll', schedule, options)

  nuxtApp.vueApp.onUnmount(() => {
    events.abort()
    cancelAnimationFrame(frame)
    window.clearTimeout(settleTimer)
    reset()
  })
})
