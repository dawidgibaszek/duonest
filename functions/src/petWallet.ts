export interface PetWallet {
  coins: number
  diamonds: number
}

function balance(amount: number | undefined) {
  return amount !== undefined && Number.isSafeInteger(amount) && amount >= 0 ? amount : 0
}

export function readPetWallet(stored?: Partial<PetWallet> | null): PetWallet {
  return { coins: balance(stored?.coins), diamonds: balance(stored?.diamonds) }
}
