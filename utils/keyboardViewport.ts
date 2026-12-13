type WindowBounds = {
  restingHeight: number
  layoutHeight: number
  keyboardHeight: number | null
  visual: Pick<VisualViewport, 'height' | 'offsetTop' | 'scale'> | null
}

export function keyboardViewport({ restingHeight, layoutHeight, keyboardHeight, visual }: WindowBounds) {
  // Pinch zoom also shrinks the visual viewport, without opening a keyboard.
  const viewport = visual && Math.abs(visual.scale - 1) < 0.01 ? visual : null
  const top = Math.max(0, viewport?.offsetTop ?? 0)
  // The WebView and the visual viewport may already exclude the same keyboard.
  // Apply the native height to the pre-keyboard layout only, never to the resized one.
  const nativeLimit = keyboardHeight && keyboardHeight < restingHeight
    ? restingHeight - keyboardHeight
    : layoutHeight
  const height = Math.min(layoutHeight - top, viewport?.height ?? layoutHeight, nativeLimit)
  // Ignore small changes caused by browser toolbars unless Capacitor reported a keyboard.
  if (height <= 0 || (keyboardHeight === null && restingHeight - height <= 80)) return null
  return { top, height }
}

export function keyboardScrollDelta(rect: Pick<DOMRect, 'top' | 'bottom' | 'height'>, top: number, bottom: number) {
  if (bottom <= top) return 0
  // On small screens the input may only just fit between the header and footer.
  const gap = Math.min(12, Math.max(0, (bottom - top - rect.height) / 2))
  if (rect.top < top + gap || rect.height > bottom - top) return rect.top - top - gap
  return Math.max(0, rect.bottom - bottom + gap)
}
