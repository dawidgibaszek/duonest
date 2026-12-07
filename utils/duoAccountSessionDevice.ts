export type AccountSessionDeviceKind = 'phone' | 'tablet' | 'computer' | 'unknown'

type DeviceBrowser = Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints' | 'vendor'> & {
  userAgentData?: { platform: string; brands?: readonly { brand: string }[] }
}

function desktopOS(value: string) {
  if (/Windows|^Win(?:32|64)$/i.test(value)) return 'Windows'
  if (/Macintosh|macOS|^MacIntel$/i.test(value)) return 'macOS'
  if (/CrOS|Chrome\s?OS/i.test(value)) return 'ChromeOS'
  if (/Linux/i.test(value)) return 'Linux'
  return null
}

export function describeAccountSessionDevice(browser: DeviceBrowser, appPlatform: string): {
  name: string
  kind: AccountSessionDeviceKind
} {
  const { userAgent: ua, platform, maxTouchPoints, vendor, userAgentData } = browser
  const isAppleMobile = /iPhone|iPad|iPod/i.test(ua)
  const isAndroid = /Android/i.test(ua)
  const fromAppleBrowser = /Apple/i.test(vendor)
  const isIPad = /iPad/i.test(ua) || (/Macintosh/i.test(ua) && maxTouchPoints > 1)

  if (appPlatform === 'ios') return isIPad ? { name: 'iPad', kind: 'tablet' } : { name: 'iPhone', kind: 'phone' }
  if (appPlatform === 'android') return describeAndroid(ua)

  // iPad Safari can use the desktop Mac identifier.
  if (isIPad && /Macintosh/i.test(ua) && fromAppleBrowser) return { name: 'iPad', kind: 'tablet' }

  const mobileUA = isAppleMobile || isAndroid
  const platformOS = desktopOS(platform)
  const os = desktopOS(userAgentData?.platform ?? '') ??
    (platformOS === 'Linux' && isAndroid ? null : platformOS) ??
    (mobileUA ? null : desktopOS(ua))

  if (os) {
    // In device emulation the UA can describe Safari even in a desktop Chrome window.
    const advertisedBrand = userAgentData?.brands?.find(({ brand }) => /Microsoft Edge|Google Chrome|Chromium/i.test(brand))?.brand
    const name = mobileUA ? advertisedBrand || 'Przeglądarka'
      : /Edg\//i.test(ua) ? 'Edge'
        : /Firefox\//i.test(ua) ? 'Firefox'
          : /Chrome\//i.test(ua) ? 'Chrome'
            : /Safari\//i.test(ua) ? 'Safari' : 'Przeglądarka'
    return { name: `${name} · ${os}`, kind: 'computer' }
  }

  if (isAppleMobile && fromAppleBrowser) {
    return isIPad ? { name: 'iPad', kind: 'tablet' } : { name: 'iPhone', kind: 'phone' }
  }
  if (isAndroid) return describeAndroid(ua)
  return { name: 'Przeglądarka', kind: 'unknown' }
}

function describeAndroid(ua: string) {
  const kind = /Mobile/i.test(ua) ? 'phone' : 'tablet'
  const model = /Android [^;()]+;\s*([^;()]+?)\s+Build\//i.exec(ua)?.[1]?.trim()
  return { name: model || (kind === 'phone' ? 'Telefon z Androidem' : 'Tablet z Androidem'), kind } as const
}
