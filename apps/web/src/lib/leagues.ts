import { z } from 'zod'
import {
  competitionEmbedSchema,
  competitionSchema,
  createLeagueInputSchema,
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
  wallet_address: z.string(),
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
  created_at: z.string(),
  members: z.array(memberSchema),
})

export type LeagueMember = z.infer<typeof memberSchema>
export type LeagueWithMembers = z.infer<typeof leagueWithMembersSchema>

const LEAGUE_WITH_MEMBERS_SELECT =
  'id, creator_id, name, description, sport, competition_id, season, max_members, scoring_ruleset, invite_code, status, buy_in_lamports, on_chain_address, settled_tx, cancelled_tx, created_at, competition:competitions(competition_id, name, country, logo_url, season_label), members:league_members(joined_at, user:users(id, wallet_address, username, avatar_url))'

// ------------------------------------------------------------------ errors

/** Machine codes raised by the SQL RPCs, mapped to German user-facing copy. */
const RPC_ERROR_COPY: Record<string, string> = {
  invalid_code: 'Diesen Code kennen wir nicht. Tippfehler?',
  not_open: 'Diese Liga nimmt gerade niemanden auf.',
  already_member: 'Du bist schon dabei.',
  league_full: 'Diese Liga ist voll.',
  not_authenticated: 'Bitte zuerst dein Wallet verbinden.',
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
  not_paid_league: 'Diese Liga hat keinen Einsatz.',
  not_on_chain: 'Diese Liga ist noch nicht bereit für Zahlungen.',
  invalid_tx: 'Die Zahlung konnte nicht bestätigt werden.',
  invalid_state: 'Das geht in diesem Zustand der Liga nicht.',
  already_claimed: 'Du hast bereits abgeholt.',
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

/** All leagues the signed-in user can see (their memberships + created). */
export async function fetchMyLeagues(): Promise<LeagueWithMembers[]> {
  const client = requireClient()
  const { data, error } = await client
    .from('leagues')
    .select(LEAGUE_WITH_MEMBERS_SELECT)
    .order('created_at', { ascending: false })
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
 * Insert a league (creator = auth user). The creator's membership is added
 * atomically by the `leagues_add_creator_member` trigger — no second write.
 */
export async function createLeague(
  input: CreateLeagueInput,
  creatorId: string,
): Promise<CreatedLeague> {
  const client = requireClient()
  const parsed = createLeagueInputSchema.parse(input)

  const { data, error } = await client
    .from('leagues')
    .insert({
      creator_id: creatorId,
      name: parsed.name,
      description: parsed.description,
      sport: parsed.sport,
      competition_id: parsed.competition_id,
      season: parsed.season,
      max_members: parsed.max_members,
      scoring_ruleset: parsed.scoring_ruleset,
      buy_in_lamports: 0,
      status: 'open',
    })
    .select('id, invite_code')
    .single()
  if (error || !data) throw toLeagueError(error?.message)

  return z.object({ id: z.uuid(), invite_code: z.string() }).parse(data)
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

/**
 * Record a paid membership AFTER the on-chain buy-in tx is confirmed. The chain
 * is the source of truth (Member PDA); this mirrors the join for RLS + the
 * leaderboard. Never called before `connection.confirmTransaction` resolves.
 */
export async function confirmPaidJoin(leagueId: string, txSignature: string): Promise<string> {
  const client = requireClient()
  const { data, error } = await client.rpc('confirm_paid_join', {
    p_league_id: leagueId,
    p_tx_signature: txSignature,
  })
  if (error) throw toLeagueError(error.message)
  return z.uuid().parse(data)
}

/** Record a confirmed winnings/refund claim (set-once, idempotent on the tx). */
export async function recordClaim(leagueId: string, txSignature: string): Promise<void> {
  const client = requireClient()
  const { error } = await client.rpc('record_claim', {
    p_league_id: leagueId,
    p_tx_signature: txSignature,
  })
  if (error) throw toLeagueError(error.message)
}

/** Invite link shown/copied in the share sheet and success screen. */
export function inviteLink(code: string): string {
  return `${window.location.origin}/join/${code}`
}
