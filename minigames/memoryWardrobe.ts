import catalog from '../assets/wardrobe/catalog.json'

export const MEMORY_FALLBACK_CLOTHES = catalog
  .filter(item => item.slot === 'clothes')
  .map(item => ({ ...item, assetId: item.id, id: `memory:clothes:${item.id}` }))
