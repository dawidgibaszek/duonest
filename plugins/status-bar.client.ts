/**
 * Keeps the area under the notch / status bar in the colour of the screen
 * behind it using the welcome hero and app canvas theme colors.
 *
 * - `theme-color` drives the status bar on Android and in iOS PWAs / Safari ≤ 18.
 * - html/body background covers iOS 26+ Safari, which samples the page
 *   background instead of `theme-color`, and the safe-area strip itself.
 */
const START_ROUTES = new Set(['/', '/welcome'])

export default defineNuxtPlugin(() => {
  const router = useRouter()

  const apply = (path: string) => {
    const styles = getComputedStyle(document.documentElement)
    const color = START_ROUTES.has(path)
      ? styles.getPropertyValue('--dn-accent').trim() || '#fdeaf4'
      : styles.getPropertyValue('--dn-canvas').trim() || '#fff9fc'

    let metas = Array.from(document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'))
    if (!metas.length) {
      const meta = document.createElement('meta')
      meta.name = 'theme-color'
      document.head.appendChild(meta)
      metas = [meta]
    }
    for (const meta of metas) {
      if (meta.content !== color) meta.content = color
    }

    document.documentElement.style.backgroundColor = color
    document.body.style.backgroundColor = color
  }

  apply(router.currentRoute.value.path)
  router.afterEach((to) => apply(to.path))
})
