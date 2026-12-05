import { z } from 'zod'
import {
  competitionEmbedSchema,
  competitionMatchdaySchema,
  competitionSchema,
  createLeagueInputSchema,
  custodySchema,
  leagueMoneySchema,
  type CompetitionMatchday,
  type LeagueMoney,
  leagueBindingStatusSchema,
  leaguePreviewSchema,
  scoringRulesetSchema,
  setLeagueCompetitionResultSchema,
  type Competition,
  type CreateLeagueInput,
  type LeagueBindingStatus,
  type LeaguePreview,
  type SetLeagueCompetitionResult,
} from '@prediq/shared'
import { supabase } from './supabase'

// ------------------------------------------------------------------ types

const memberUserSchema = z.object({
  id: z.uuid(),
  wallet_address: z.string().nullable(),
  username: z.string().nullable(),
  avatar_url: z.string().nullable(),
})

const memberSchema = z.object({
  joined_at: z.string(),
  user: memberUserSchema,
})

/** A league enriched with its members, as returned to members/creator via RLS. */
const leagueWithMembersSchema = z.object({
  id: z.uuid(),
  creator_id: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  sport: z.string(),
  competition_id: z.number().int().nullable(),
  season: z.string().nullable(),
  // Embedded via the leagues.competition_id → competitions FK; null when unbound.
  competition: competitionEmbedSchema.nullable(),
  max_members: z.number().int(),
  scoring_ruleset: scoringRulesetSchema,
  invite_code: z.string(),
  status: z.string(),
  // Phase 3 escrow: buy-in in USDC base units + escrow address (paid leagues).
  buy_in_lamports: z.number().int().min(0),
  on_chain_address: z.string().nullable(),
  settled_tx: z.string().nullable(),
  cancelled_tx: z.string().nullable(),
  // Phase 7: ledger custody + matchday range.
  custody: custodySchema,
  asset: z.string().nullable(),
  matchday_from: z.number().int().nullable(),
  matchday_to: z.number().int().nullable(),
  locked_at: z.string().nullable(),
  settled_at: z.string().nullable(),
  is_public: z.boolean(),
  created_at: z.string(),
  members: z.array(memberSchema),
})

export type LeagueMember = z.infer<typeof memberSchema>
export type LeagueWithMembers = z.infer<typeof leagueWithMembersSchema>

const LEAGUE_WITH_MEMBERS_SELECT =
  'id, creator_id, name, description, sport, competition_id, season, max_members, scoring_ruleset, invite_code, status, buy_in_lamports, on_chain_address, settled_tx, cancelled_tx, custody, asset, matchday_from, matchday_to, locked_at, settled_at, is_public, created_at, competition:competitions(competition_id, name, country, logo_url, season_label), members:league_members(joined_at, user:users(id, wallet_address, username, avatar_url))'

// ------------------------------------------------------------------ errors

/** Machine codes raised by the SQL RPCs, mapped to German user-facing copy. */
const RPC_ERROR_COPY: Record<string, string> = {
  invalid_code: 'Diesen Code kennen wir nicht. Tippfehler?',
  not_open: 'Diese Liga nimmt gerade niemanden auf.',
  already_member: 'Du bist schon dabei.',
  league_full: 'Diese Liga ist voll.',
  not_authenticated: 'Bitte zuerst anmelden.',
  insufficient_funds: 'Dein Guthaben reicht für den Einsatz nicht.',
  account_frozen: 'Dein Konto ist gesperrt. Bitte melde dich beim Support.',
  invalid_ruleset: 'Die Punkteregeln sind ungültig.',
  invalid_max_members: 'Die Teilnehmerzahl passt nicht.',
  invalid_range: 'Bitte wähle einen gültigen Zeitraum.',
  range_without_fixtures: 'In diesem Zeitraum gibt es noch keine Spiele.',
  range_required: 'Ligen mit Einsatz brauchen einen Zeitraum.',
  range_started: 'Der Zeitraum hat schon begonnen. Wähle spätere Spieltage.',
  invalid_buy_in: 'Der Einsatz muss zwischen 0,50 und 1000 liegen.',
  paid_disabled: 'Ligen mit Einsatz sind gerade pausiert.',
  league_locked: 'Die Liga läuft schon, das geht jetzt nicht mehr.',
  not_enough_members: 'Für den Start fehlen noch Mitspieler.',
  binding_fixed: 'Bei dieser Liga ist der Wettbewerb fest.',
  league_closed: 'Diese Liga ist abgeschlossen.',
  onchain_league: 'Diese Liga läuft über das alte On-Chain-Verfahren.',
  not_ledger_league: 'Diese Aktion gibt es nur für Ligen mit Guthaben-Einsatz.',
  not_creator: 'Das darf nur der Liga-Admin.',
  cannot_remove_creator: 'Den Liga-Admin kannst du nicht entfernen.',
  league_not_found: 'Liga nicht gefunden.',
  not_member: 'Du bist nicht in dieser Liga.',
  unknown_competition: 'Diesen Wettbewerb kennen wir nicht.',
  has_predictions: 'Der Wettbewerb lässt sich nicht mehr ändern — es wurden schon Tipps abgegeben.',
  sync_failed: 'Der Spielplan konnte nicht angestoßen werden. Versuch es gleich nochmal.',
  invalid_name: 'Der Name braucht 3 bis 64 Zeichen.',
  invalid_description: 'Die Beschreibung ist zu lang.',
  paid_league: 'Diese Liga hat einen Einsatz — bitte über die Zahlung beitreten.',
  not_paid_league: 'Der Liga-Einsatz ist nicht korrekt gesetzt.',
  not_on_chain: 'Diese Liga ist noch nicht bereit für Zahlungen.',
  invalid_tx: 'Die Zahlung konnte nicht bestätigt werden.',
  invalid_state: 'Der Liga-Entwurf ist nicht mehr offen.',
  already_claimed: 'Du hast bereits abgeholt.',
  invalid_address: 'Die Liga-Adresse ist ungültig.',
  already_created: 'Diese Liga wurde bereits angelegt.',
  cosign_failed: 'Die Liga konnte nicht vorbereitet werden. Nochmal versuchen?',
  invalid_request: 'Die Liga-Anfrage ist ungültig. Bitte neu versuchen.',
  wrong_program: 'Die Devnet-Konfiguration stimmt nicht überein.',
  league_id_mismatch: 'Die Liga-Daten sind veraltet. Bitte neu starten.',
  buy_in_mismatch: 'Der Einsatz hat sich geändert. Bitte neu starten.',
  max_members_mismatch: 'Die Mitgliederzahl hat sich geändert. Bitte neu starten.',
  deadline_mismatch: 'Die Beitrittsfrist hat sich geändert. Bitte neu starten.',
  splits_mismatch: 'Die Auszahlungsregeln haben sich geändert. Bitte neu starten.',
  wrong_creator: 'Die Wallet passt nicht zum Liga-Entwurf.',
  wrong_authority: 'Die Settlement-Konfiguration stimmt nicht überein.',
  wrong_fee_payer: 'Die verbundene Wallet ist nicht der Ersteller.',
  undecodable_tx: 'Die Transaktion konnte nicht gelesen werden. Bitte neu starten.',
  unexpected_ix_count: 'Die Transaktion enthält unerwartete Daten. Bitte neu starten.',
  wrong_instruction: 'Die Transaktion ist keine Liga-Erstellung. Bitte neu starten.',
  undecodable_args: 'Die Liga-Parameter konnten nicht gelesen werden. Bitte neu starten.',
  wrong_league_pda: 'Die Liga-Adresse passt nicht zum Entwurf. Bitte neu starten.',
  not_found: 'Liga-Entwurf nicht gefunden. Bitte neu starten.',
  no_deadline: 'Die Liga hat keine gültige Beitrittsfrist.',
  paid_join_failed: 'Dein Beitritt konnte nicht bestätigt werden. Nochmal versuchen?',
  lock_failed: 'Die Liga konnte nicht gestartet werden. Nochmal versuchen?',
  cancel_failed: 'Die Liga konnte nicht abgesagt werden. Nochmal versuchen?',
  settle_failed: 'Die Abrechnung konnte nicht angestoßen werden. Nochmal versuchen?',
}

/** Error carrying a stable RPC code so views can branch (e.g. already_member). */
export class LeagueError extends Error {
  readonly code: string
  constructor(code: string) {
    super(RPC_ERROR_COPY[code] ?? 'Hat nicht geklappt. Nochmal versuchen?')
    this.name = 'LeagueError'
    this.code = code
  }
}

function toLeagueError(message: string | undefined): LeagueError {
  const code = (message ?? '').trim()
  return new LeagueError(code in RPC_ERROR_COPY ? code : 'unknown')
}

function requireClient() {
  if (!supabase) throw new LeagueError('unknown')
  return supabase
}

// ------------------------------------------------------------------ reads

/** Public league preview via SECURITY DEFINER RPC (works without auth). */
export async function fetchLeaguePreview(inviteCode: string): Promise<LeaguePreview> {
  const client = requireClient()
  const { data, error } = await client.rpc('get_league_preview', { p_invite_code: inviteCode })
  if (error) throw toLeagueError(error.message)
  if (data === null) throw new LeagueError('invalid_code')
  return leaguePreviewSchema.parse(data)
}

/**
 * The signed-in user's leagues: memberships + created. RLS also lets everyone
 * read PUBLIC leagues, so an unfiltered select would list every public league
 * as "mine" (and Discover would hide its join button) — filter explicitly.
 */
export async function fetchMyLeagues(): Promise<LeagueWithMembers[]> {
  const client = requireClient()
  const { data: session } = await client.auth.getSession()
  const uid = session.session?.user.id
  if (!uid) return []
  const me = z.uuid().parse(uid)
  // RLS lets everyone read public leagues, so "mine" needs an explicit filter:
  // creator OR member. league_members is embedded twice — `members` lists
  // everyone, `me` is narrowed to the caller — so one request answers it
  // without shipping a growing id list through the URL.
  const { data, error } = await client
    .from('leagues')
    .select(`${LEAGUE_WITH_MEMBERS_SELECT}, me:league_members(user_id)`)
    .eq('me.user_id', me)
    .or(`creator_id.eq.${me},me.not.is.null`)
    .order('created_at', { ascending: false })
  if (error) throw toLeagueError(error.message)
  return z.array(leagueWithMembersSchema).parse(data ?? [])
}

export interface DiscoverFilters {
  search?: string
  competitionId?: number
  type?: 'all' | 'free' | 'paid'
}

/** Public leagues available for discovery and joining. */
export async function fetchDiscoverLeagues(
  filters?: DiscoverFilters,
): Promise<LeagueWithMembers[]> {
  const client = requireClient()
  let query = client
    .from('leagues')
    .select(LEAGUE_WITH_MEMBERS_SELECT)
    .eq('is_public', true)
    .in('status', ['open', 'live'])
    .order('created_at', { ascending: false })

  if (filters?.competitionId) {
    query = query.eq('competition_id', filters.competitionId)
  }
  if (filters?.type === 'free') {
    query = query.eq('buy_in_lamports', 0)
  } else if (filters?.type === 'paid') {
    query = query.gt('buy_in_lamports', 0)
  }
  if (filters?.search && filters.search.trim().length > 0) {
    query = query.ilike('name', `%${filters.search.trim()}%`)
  }

  const { data, error } = await query
  if (error) throw toLeagueError(error.message)
  return z.array(leagueWithMembersSchema).parse(data ?? [])
}

/** A single league with members, or null if not visible / not found. */
export async function fetchLeague(id: string): Promise<LeagueWithMembers | null> {
  const client = requireClient()
  const { data, error } = await client
    .from('leagues')
    .select(LEAGUE_WITH_MEMBERS_SELECT)
    .eq('id', id)
    .maybeSingle()
  if (error) throw toLeagueError(error.message)
  if (!data) return null
  return leagueWithMembersSchema.parse(data)
}

// ------------------------------------------------------------------ writes

export interface CreatedLeague {
  id: string
  invite_code: string
}

/**
 * Create a league through the validated create_league RPC (direct inserts are
 * closed). Paid leagues are ledger leagues: the creator's buy-in moves from
 * their balance into the pool atomically with the creation.
 */
export async function createLeague(input: CreateLeagueInput): Promise<CreatedLeague> {
  const client = requireClient()
  const parsed = createLeagueInputSchema.parse(input)
  const { data, error } = await client.rpc('create_league', {
    p_name: parsed.name,
    p_description: parsed.description,
    p_competition_id: parsed.competition_id,
    p_max_members: parsed.max_members,
    p_scoring_ruleset: parsed.scoring_ruleset,
    p_buy_in: parsed.buy_in_lamports,
    p_matchday_from: parsed.matchday_from,
    p_matchday_to: parsed.matchday_to,
    p_is_public: parsed.is_public,
  })
  if (error || !data) throw toLeagueError(error?.message)
  return z.object({ id: z.uuid(), invite_code: z.string() }).parse(data)
}

/** Creator starts a ledger league before the first kickoff (needs enough members). */
export async function startLeague(leagueId: string): Promise<void> {
  const { error } = await requireClient().rpc('start_league', { p_league_id: leagueId })
  if (error) throw toLeagueError(error.message)
}

/** Creator cancels an open league; every buy-in goes back to the balances. */
export async function cancelLeague(leagueId: string): Promise<void> {
  const { error } = await requireClient().rpc('cancel_league', { p_league_id: leagueId })
  if (error) throw toLeagueError(error.message)
}

/** Pool, lock time and payouts of a league (members, creator, public leagues). */
export async function fetchLeagueMoney(leagueId: string): Promise<LeagueMoney | null> {
  const { data, error } = await requireClient().rpc('get_league_money', { p_league_id: leagueId })
  if (error) throw toLeagueError(error.message)
  return data === null ? null : leagueMoneySchema.parse(data)
}

/** Matchdays of a competition for the wizard's range picker. */
export async function fetchCompetitionMatchdays(
  competitionId: number,
): Promise<CompetitionMatchday[]> {
  const { data, error } = await requireClient().rpc('get_competition_matchdays', {
    p_competition_id: competitionId,
  })
  if (error) throw toLeagueError(error.message)
  return z.array(competitionMatchdaySchema).parse(data ?? [])
}

/** Join a league by invite code. Returns the league id on success. */
export async function joinLeagueByCode(inviteCode: string): Promise<string> {
  const client = requireClient()
  const { data, error } = await client.rpc('join_league_by_code', { p_invite_code: inviteCode })
  if (error) throw toLeagueError(error.message)
  return z.uuid().parse(data)
}

/** Rotate a league's invite code (creator only). Returns the new code. */
export async function rotateInviteCode(leagueId: string): Promise<string> {
  const client = requireClient()
  const { data, error } = await client.rpc('rotate_invite_code', { p_league_id: leagueId })
  if (error) throw toLeagueError(error.message)
  return z.string().parse(data)
}

/**
 * Update a league's presentational settings (name, description) — creator only,
 * via the SECURITY DEFINER RPC. The open UPDATE policy on `leagues` was dropped,
 * so this is the ONLY sanctioned write path for these columns; competition_id /
 * season / invite_code have their own guarded RPCs.
 */
export async function updateLeagueSettings(
  leagueId: string,
  name: string,
  description: string | null,
): Promise<void> {
  const client = requireClient()
  const { error } = await client.rpc('update_league_settings', {
    p_league_id: leagueId,
    p_name: name,
    p_description: description,
  })
  if (error) throw toLeagueError(error.message)
}

/** Remove a member from a league (creator only). */
export async function removeMember(leagueId: string, userId: string): Promise<void> {
  const client = requireClient()
  const { error } = await client.rpc('remove_member', {
    p_league_id: leagueId,
    p_user_id: userId,
  })
  if (error) throw toLeagueError(error.message)
}

// ------------------------------------------------------- competition binding

/** The active competition catalog — the picker's data source + whitelist. */
export async function fetchCompetitions(): Promise<Competition[]> {
  const client = requireClient()
  const { data, error } = await client
    .from('competitions')
    .select('competition_id, name, country, logo_url, season_api, season_label, is_active')
    .eq('is_active', true)
    .order('competition_id', { ascending: true })
  if (error) throw toLeagueError(error.message)
  return z.array(competitionSchema).parse(data ?? [])
}

/** Bind (or rebind) a league to a competition — creator only, via RPC. */
export async function setLeagueCompetition(
  leagueId: string,
  competitionId: number,
): Promise<SetLeagueCompetitionResult> {
  const client = requireClient()
  const { data, error } = await client.rpc('set_league_competition', {
    p_league_id: leagueId,
    p_competition_id: competitionId,
  })
  if (error) throw toLeagueError(error.message)
  return setLeagueCompetitionResultSchema.parse(data)
}

/** Binding + sync status for a league (member-gated RPC). */
export async function fetchLeagueBindingStatus(leagueId: string): Promise<LeagueBindingStatus> {
  const client = requireClient()
  const { data, error } = await client.rpc('league_binding_status', { p_league_id: leagueId })
  if (error) throw toLeagueError(error.message)
  return leagueBindingStatusSchema.parse(data)
}

/**
 * Ask the server to pull this league's fixture schedule. The client can't call
 * sync-fixtures directly (CRON_SECRET); this thin edge function verifies the
 * creator and triggers it server-side. Best-effort — the 12h throttle + cron
 * back it up, so callers may ignore failures without losing the binding.
 */
export async function requestLeagueSync(leagueId: string): Promise<void> {
  const client = requireClient()
  const { error } = await client.functions.invoke('request-league-sync', {
    body: { league_id: leagueId },
  })
  if (error) throw new LeagueError('sync_failed')
}

// ------------------------------------------------------------ paid / escrow

/** Record a confirmed winnings/refund claim (set-once, idempotent on the tx). */
export async function recordClaim(leagueId: string, txSignature: string): Promise<void> {
  const client = requireClient()
  const { error } = await client.rpc('record_claim', {
    p_league_id: leagueId,
    p_tx_signature: txSignature,
  })
  if (error) throw toLeagueError(error.message)
}

/**
 * Ask the backend to co-sign the paid league's create tx. The function verifies
 * the instruction byte for byte against the DB draft league, then adds the
 * settlement-authority's partial signature. Returns the tx (base64) to sign+send.
 */
export async function cosignCreateLeague(leagueId: string, txBase64: string): Promise<string> {
  const client = requireClient()
  const { data, error } = await client.functions.invoke('cosign-create-league', {
    body: { league_id: leagueId, tx: txBase64 },
  })
  if (error || !data?.tx) {
    let code = 'cosign_failed'
    if (data && typeof data === 'object' && 'error' in data) {
      const responseCode = (data as { error?: unknown }).error
      if (typeof responseCode === 'string' && responseCode in RPC_ERROR_COPY) code = responseCode
    }
    const context = error && 'context' in error ? (error as { context?: Response }).context : null
    if (context) {
      try {
        const body = (await context.clone().json()) as { error?: string }
        if (body.error && body.error in RPC_ERROR_COPY) code = body.error
      } catch {
        // Keep the stable generic copy when the function returned no JSON body.
      }
    }
    throw new LeagueError(code)
  }
  return z.string().min(1).parse(data.tx)
}

/**
 * Flip a paid draft league to 'open' and record its escrow address AFTER the
 * co-signed create tx confirms. Also the reconciliation path ("verknüpfen").
 */
export async function confirmLeagueCreated(
  leagueId: string,
  onChainAddress: string,
  txSignature: string,
): Promise<void> {
  const client = requireClient()
  const { error } = await client.rpc('confirm_league_created', {
    p_league_id: leagueId,
    p_on_chain_address: onChainAddress,
    p_tx_signature: txSignature,
  })
  if (error) throw toLeagueError(error.message)
}

/**
 * Verify a buy-in ON-CHAIN (Member PDA existence + amount + owner) and record
 * the DB membership. Replaces a direct confirm_paid_join call for paid leagues —
 * the Member PDA is the hard gate, not the tx signature format.
 */
export async function verifyPaidJoin(leagueId: string, txSignature: string): Promise<void> {
  const client = requireClient()
  const { data, error } = await client.functions.invoke('verify-paid-join', {
    body: { league_id: leagueId, tx_signature: txSignature },
  })
  if (error || !data?.ok) throw new LeagueError('paid_join_failed')
}

/**
 * Trigger an authority-only lifecycle action (lock/cancel). The edge function
 * checks creator ownership, signs with the authority key and mirrors the DB.
 */
export async function leagueLifecycle(leagueId: string, action: 'lock' | 'cancel'): Promise<void> {
  const client = requireClient()
  const { data, error } = await client.functions.invoke('league-lifecycle', {
    body: { league_id: leagueId, action },
  })
  if (error || !data?.ok) throw new LeagueError(action === 'lock' ? 'lock_failed' : 'cancel_failed')
}

/**
 * Creator-triggered settlement (Devnet test tooling). The thin edge function
 * verifies ownership and calls settle-league with the server-held SETTLE_SECRET;
 * all money-guards live there. Returns the settle-league result payload.
 */
export async function requestSettle(leagueId: string): Promise<unknown> {
  const client = requireClient()
  const { data, error } = await client.functions.invoke('request-settle', {
    body: { league_id: leagueId },
  })
  if (error || !data?.ok) throw new LeagueError('settle_failed')
  return data.result
}

/** Invite link shown/copied in the share sheet and success screen. */
export function inviteLink(code: string): string {
  return `${window.location.origin}/join/${code}`
}
