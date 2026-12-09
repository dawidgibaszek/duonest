export interface AccountDeletionResult {
  deleted: boolean
  pending?: boolean
  receipt?: string
  expectedBy?: string
}

export const ACCOUNT_DELETION_RECEIPT_KEY = 'duonest_account_deletion_status'

export function isAccountDeletionReceipt(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value)
}

export function accountDeletionStatusUrl(receipt: string) {
  return `https://duonestapp.pl/usun-konto#status=${encodeURIComponent(receipt)}`
}

export function accountDeletionDate(value?: string) {
  const date = typeof value === 'string' ? Date.parse(value) : NaN
  return Number.isFinite(date) ? new Intl.DateTimeFormat('pl-PL', { dateStyle: 'medium', timeStyle: 'short' }).format(date) : ''
}
