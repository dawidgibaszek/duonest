const fullNumber = new Intl.NumberFormat('pl-PL')
const shortNumber = new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 1, useGrouping: false })
const currencyScales = [
  { divisor: 1_000_000_000_000, suffix: 'T' },
  { divisor: 1_000_000_000, suffix: 'B' },
  { divisor: 1_000_000, suffix: 'M' },
  { divisor: 1_000, suffix: 'k' }
]

export function formatPetCurrencyFull(amount: number) {
  return fullNumber.format(amount)
}

export function formatPetCurrency(amount: number, { exact = false } = {}) {
  const scale = currencyScales.find(({ divisor }) => amount >= divisor)
  if (!scale) return formatPetCurrencyFull(amount)

  const step = scale.divisor / 10
  if (exact && amount % step !== 0) return formatPetCurrencyFull(amount)

  const tenths = Math.floor(amount / step)
  return shortNumber.format(tenths / 10) + scale.suffix
}
