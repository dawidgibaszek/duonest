import { AVATAR_MAX_FILE_MB, MAX_AVATAR_BYTES, avatarMimeTypeFromName } from '~/functions/src/avatarFormats'

export { AVATAR_ACCEPT, AVATAR_MAX_FILE_MB } from '~/functions/src/avatarFormats'

function avatarValidationError(message: string) {
  return Object.assign(new Error(message), { code: 'avatar/validation' })
}

function validateAvatarFile(file: File) {
  if (!file || typeof file.name !== 'string') {
    throw avatarValidationError('Nie wybrano pliku.')
  }

  const mimeType = avatarMimeTypeFromName(file.name)
  if (!mimeType) {
    throw avatarValidationError('Wybierz zdjęcie w obsługiwanym formacie.')
  }

  if (file.size <= 0) {
    throw avatarValidationError('Wybrany plik jest pusty.')
  }

  if (file.size > MAX_AVATAR_BYTES) {
    throw avatarValidationError(`Plik jest za duży. Maksymalny rozmiar to ${AVATAR_MAX_FILE_MB} MB.`)
  }

  return mimeType
}

export async function requestProfileAvatar(
  account: { getIdToken(): Promise<string> },
  profileId: string | null,
  method: 'GET' | 'POST' | 'DELETE',
  file?: File,
  signal?: AbortSignal
): Promise<Response> {
  const mimeType = file ? validateAvatarFile(file) : undefined
  const token = await account.getIdToken()
  const headers = new Headers({ Authorization: `Bearer ${token}` })
  if (mimeType) headers.set('Content-Type', mimeType)
  const path = profileId ? '/api/avatar/' + encodeURIComponent(profileId) : '/api/avatar'
  return fetch(path, { method, headers, body: file, signal, cache: 'no-store' })
}
