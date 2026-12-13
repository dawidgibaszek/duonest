export function onVisibleOrOnline(refresh: () => void) {
  function resume() {
    if (!document.hidden) refresh()
  }

  document.addEventListener('visibilitychange', resume)
  window.addEventListener('online', resume)
  return () => {
    document.removeEventListener('visibilitychange', resume)
    window.removeEventListener('online', resume)
  }
}
