import { createAnimation, type ModalDragEventDetail } from '@ionic/core'

function modalLeave(modal: HTMLIonModalElement) {
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const animation = createAnimation()
    .duration(reducedMotion ? 140 : 220)
    .easing(reducedMotion ? 'ease-out' : 'cubic-bezier(0.32, 0, 0.67, 1)')
  const content = modal.shadowRoot?.querySelector<HTMLElement>('[part~="content"]')
  const backdrop = modal.shadowRoot?.querySelector<HTMLElement>('[part~="backdrop"]')

  if (content) {
    const style = getComputedStyle(content)
    const bounds = content.getBoundingClientRect()
    const bottom = modal.getBoundingClientRect().bottom
    const isSheet = modal.classList.contains('modal-sheet') || bounds.bottom >= bottom - 1
    const panel = createAnimation().addElement(content)

    if (!reducedMotion) {
      const distance = isSheet ? Math.max(0, bottom - bounds.top) : 16
      const start = style.transform
      const end = `translateY(${distance}px)${start === 'none' ? '' : ` ${start}`}`
      panel.fromTo('transform', start, end)
    }
    if (reducedMotion || !isSheet) panel.fromTo('opacity', style.opacity, '0')
    animation.addAnimation(panel)
  }

  if (backdrop) {
    animation.addAnimation(createAnimation().addElement(backdrop).easing('linear').keyframes([
      { offset: 0, opacity: getComputedStyle(backdrop).opacity, easing: 'ease-out' },
      { offset: reducedMotion ? 0.6 : 0.48, opacity: '0' },
      { offset: 1, opacity: '0' }
    ]))
  }

  return animation
}

function speedUpAnimation(element: Element | null | undefined, id: string, duration: number) {
  for (const animation of element?.getAnimations?.() ?? []) {
    const originalDuration = animation.effect?.getTiming().duration
    if (animation.id === id && animation.playState === 'running' && typeof originalDuration === 'number' && originalDuration > duration) {
      animation.updatePlaybackRate(originalDuration / duration)
    }
  }
}

export default defineNuxtPlugin((nuxtApp) => {
  const events = new AbortController()

  document.addEventListener('ionModalWillDismiss', event => {
    const modal = event.target as HTMLIonModalElement | null
    if (modal?.tagName !== 'ION-MODAL' || modal.leaveAnimation || modal.presentingElement ||
        (event as CustomEvent<{ role?: string }>).detail?.role === 'gesture') return

    // Ionic resolves the leave builder after this event.
    modal.leaveAnimation = modalLeave
    modal.addEventListener('ionModalDidDismiss', () => {
      if (modal.leaveAnimation === modalLeave) modal.leaveAnimation = undefined
    }, { once: true, signal: events.signal })
  }, { capture: true, signal: events.signal })

  document.addEventListener('ionDragEnd', event => {
    const modal = event.target as HTMLIonModalElement | null
    if (modal?.tagName !== 'ION-MODAL' || typeof KeyframeEffect === 'undefined' ||
        (event as CustomEvent<ModalDragEventDetail>).detail?.snapBreakpoint !== 0) return

    const root = modal.shadowRoot
    const content = root?.querySelector('[part~="content"]')
    const slide = content?.getAnimations?.().find(animation => animation.id === 'wrapperAnimation' && animation.playState === 'running')
    // Ionic reports the requested breakpoint even when canDismiss has vetoed the drag.
    if (!(slide?.effect instanceof KeyframeEffect) || slide.effect.getKeyframes().at(-1)?.transform !== 'translateY(100%)') return

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const panelDuration = reducedMotion ? 140 : 220
    // Speed up the release Ionic already started so its own dismissal and cleanup still run.
    speedUpAnimation(root?.querySelector('[part~="backdrop"]'), 'backdropAnimation', reducedMotion ? 84 : 106)
    speedUpAnimation(content, 'wrapperAnimation', panelDuration)
    speedUpAnimation(root?.querySelector('.modal-shadow'), 'wrapperAnimation', panelDuration)
    speedUpAnimation(modal.querySelector('.ion-page'), 'contentAnimation', panelDuration)
  }, { capture: true, signal: events.signal })

  nuxtApp.vueApp.onUnmount(() => events.abort())
})
