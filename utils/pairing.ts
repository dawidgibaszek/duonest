import { isCurrentPairingCode, normalizePairingCode } from '../functions/src/pairingCode'

export function pairingInput(raw: string): string {
  const code = normalizePairingCode(raw).replace(/^DN-/, '')
  return isCurrentPairingCode(code) ? code : ''
}
