import { Capacitor } from '@capacitor/core'

export const isMobileUiPreview = import.meta.dev && !Capacitor.isNativePlatform()
