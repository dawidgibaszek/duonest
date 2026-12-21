export function httpUrl(value: unknown, maxLength = 2048): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  if (text.length > maxLength || !/^https?:\/\/[^/]/i.test(text) || /[\u0000-\u001f\u007f\\]/.test(text)) return undefined

  try {
    const url = new URL(text)
    if (!url.hostname || url.username || url.password || url.href.length > maxLength) return undefined
    return url.href
  } catch {
    return undefined
  }
}
