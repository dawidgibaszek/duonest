const prefix = 'duonest_shopping_outbox:'

export function shoppingOutboxStorageKey(scopeKey: string) {
  return prefix + encodeURIComponent(scopeKey)
}

type PurgeScope = { onlyPartnershipId: string } | { keepPartnershipId: string; keepProfileId: string }

export function purgeShoppingOutboxes(
  uid: string,
  scope?: PurgeScope,
  storage?: Pick<Storage, 'length' | 'key' | 'removeItem'>
) {
  if (!uid) return
  try {
    const target = storage ?? globalThis.localStorage
    for (let index = target.length - 1; index >= 0; index--) {
      const key = target.key(index)
      if (!key?.startsWith(prefix)) continue
      let parts: unknown
      try {
        parts = JSON.parse(decodeURIComponent(key.slice(prefix.length)))
      } catch {
        continue
      }
      if (!Array.isArray(parts) || parts.length !== 3 || parts[0] !== uid) continue
      if (!parts.every(part => typeof part === 'string' && part.length > 0)) continue
      const [, pid, profileId] = parts
      if (scope && 'onlyPartnershipId' in scope && pid !== scope.onlyPartnershipId) continue
      if (scope && 'keepPartnershipId' in scope && pid === scope.keepPartnershipId && profileId === scope.keepProfileId) continue
      target.removeItem(key)
    }
  } catch {
    // Unavailable storage must not interrupt authentication or disconnect.
  }
}
