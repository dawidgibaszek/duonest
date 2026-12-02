const messages = {
  invalid_link: 'Wklej poprawny link do przepisu.',
  link_too_long: 'Link jest zbyt długi.',
  blocked_page: 'Ta strona blokuje import. Wklej link z innej strony.',
  missing_page: 'Nie znaleziono strony. Sprawdź link.',
  video_unavailable: 'Sprawdź, czy film jest publiczny i zawiera opis przepisu.',
  invalid_video_link: 'Wklej publiczny link do filmu lub posta z TikToka.',
  timeout: 'Pobieranie trwało zbyt długo. Spróbuj ponownie.',
  failed: 'Nie udało się odczytać przepisu. Wklej inny link lub dodaj go ręcznie.'
} as const

export type RecipeImportErrorCode = keyof typeof messages

export function recipeImportErrorMessage(code: unknown, legacyError?: unknown) {
  if (typeof code === 'string' && Object.hasOwn(messages, code)) return messages[code as RecipeImportErrorCode]
  // Older versions of the importer returned the page status as text.
  if (typeof legacyError === 'string' && /^Strona zwróciła błąd HTTP (401|403)$/.test(legacyError)) return messages.blocked_page
  if (typeof legacyError === 'string' && /^Strona zwróciła błąd HTTP (404|410)$/.test(legacyError)) return messages.missing_page
  return messages.failed
}

export function recipeImportFailure(errorCode: RecipeImportErrorCode) {
  return { success: false as const, errorCode, error: recipeImportErrorMessage(errorCode) }
}
