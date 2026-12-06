import { registerPlugin } from '@capacitor/core'

// Capacitor owns one bridge proxy per native plugin name.
const proxy = import.meta.hot?.data.duoLocation ?? registerPlugin('DuoLocation')
if (import.meta.hot) import.meta.hot.data.duoLocation = proxy

export const duoLocationNative = proxy as unknown
