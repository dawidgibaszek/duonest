export const LAST_FM_CALLBACK_PATH = '/auth/lastfm/callback'
export const LAST_FM_APP_CALLBACK = 'com.belka.duonest://lastfm/callback'

export function readLastFmReturn(state: unknown, token: unknown) {
  if (typeof state !== 'string' || !/^[a-f0-9]{48}$/.test(state)) return null
  if (token == null) return { state }
  if (typeof token !== 'string' || !/^[a-f0-9]{32}$/i.test(token)) return null
  return { state, token }
}

export function lastFmAppReturnUrl(result: NonNullable<ReturnType<typeof readLastFmReturn>>) {
  const callback = new URL(LAST_FM_APP_CALLBACK)
  callback.searchParams.set('state', result.state)
  if (result.token) callback.searchParams.set('token', result.token)
  return callback.href
}
