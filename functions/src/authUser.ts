import type { Auth } from 'firebase-admin/auth'

export async function findAuthUser(auth: Auth, uid: string) {
  try {
    return await auth.getUser(uid)
  } catch (error) {
    if ((error as { code?: string })?.code === 'auth/user-not-found') return null
    throw error
  }
}
