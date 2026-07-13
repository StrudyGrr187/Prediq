export function truncateAddress(address: string): string {
  return address.length <= 12 ? address : `${address.slice(0, 4)}…${address.slice(-4)}`
}

/** German relative "member since" label from an ISO timestamp. */
export function memberSince(iso: string): string {
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return 'dabei'
  const days = Math.floor((Date.now() - then) / 86_400_000)
  if (days <= 0) return 'seit heute dabei'
  if (days === 1) return 'seit gestern dabei'
  if (days < 30) return `seit ${days} Tagen dabei`
  const months = Math.floor(days / 30)
  if (months === 1) return 'seit einem Monat dabei'
  if (months < 12) return `seit ${months} Monaten dabei`
  const years = Math.floor(days / 365)
  return years === 1 ? 'seit einem Jahr dabei' : `seit ${years} Jahren dabei`
}
