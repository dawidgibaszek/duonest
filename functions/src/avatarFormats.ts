export const AVATAR_MAX_FILE_MB = 5
export const MAX_AVATAR_BYTES = AVATAR_MAX_FILE_MB * 1024 * 1024
export const MAX_AVATAR_PIXELS = 25_000_000
export const AVATAR_EDGE = 1024

const avatarExtensions = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jfif: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  avif: 'image/avif',
  heic: 'image/heic',
  heif: 'image/heif',
  gif: 'image/gif',
  tif: 'image/tiff',
  tiff: 'image/tiff'
} as const

export type AvatarMimeType = typeof avatarExtensions[keyof typeof avatarExtensions]
export const AVATAR_MIME_TYPES = [...new Set(Object.values(avatarExtensions))]
export const AVATAR_ACCEPT = [...Object.keys(avatarExtensions).map(extension => '.' + extension), ...AVATAR_MIME_TYPES].join(',')

export function avatarMimeTypeFromName(name: string): AvatarMimeType | undefined {
  const extension = /\.([a-z0-9]+)$/i.exec(name.trim())?.[1]?.toLowerCase()
  if (!extension || !Object.hasOwn(avatarExtensions, extension)) return
  return avatarExtensions[extension as keyof typeof avatarExtensions]
}

export function isAvatarMimeType(value: string | undefined): value is AvatarMimeType {
  return AVATAR_MIME_TYPES.some(type => type === value)
}
