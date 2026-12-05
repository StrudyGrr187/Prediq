export function truncateAddress(address: string): string {
  return address.length <= 12 ? address : `${address.slice(0, 4)}…${address.slice(-4)}`
}

interface NamedUser {
  id: string
  username: string | null
  wallet_address: string | null
}

/** Public name: username, else the short wallet, else a stable "Spieler ab12". */
export function displayName(user: NamedUser): string {
  if (user.username) return user.username
  if (user.wallet_address) return truncateAddress(user.wallet_address)
  return `Spieler ${user.id.replace(/-/g, '').slice(0, 4)}`
}

/** Seed for generated avatars — the wallet if linked, else the account id. */
export function avatarSeed(user: { id: string; wallet_address: string | null }): string {
  return user.wallet_address ?? user.id
}

const dateTimeFormatter = new Intl.DateTimeFormat('de-DE', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})

/** "03.12.2026, 08:15" */
export function formatDateTime(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : dateTimeFormatter.format(date)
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

/** Compact relative time for monitoring ("vor 3 Min.", "in 2 Std."). */
export function formatAgo(iso: string | null, now = Date.now()): string {
  if (!iso) return '—'
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return '—'
  const diff = Math.round((now - then) / 1000)
  const abs = Math.abs(diff)
  const label =
    abs < 60
      ? `${abs} Sek.`
      : abs < 3600
        ? `${Math.round(abs / 60)} Min.`
        : abs < 86_400
          ? `${Math.round(abs / 3600)} Std.`
          : `${Math.round(abs / 86_400)} Tg.`
  return diff >= 0 ? `vor ${label}` : `in ${label}`
}
