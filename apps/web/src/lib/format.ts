export function truncateAddress(address: string): string {
  return address.length <= 12 ? address : `${address.slice(0, 4)}…${address.slice(-4)}`
}

const kickoffFormatter = new Intl.DateTimeFormat('de-DE', {
  weekday: 'short',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
})

/** Kickoff label for a match card header, e.g. "Sa, 15.08., 15:30". */
export function formatKickoff(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return kickoffFormatter.format(date)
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
