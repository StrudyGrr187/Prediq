import { z } from 'zod'
import {
  createLeagueInputSchema,
  leaguePreviewSchema,
  scoringRulesetSchema,
  type CreateLeagueInput,
  type LeaguePreview,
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
  season: z.string().nullable(),
  max_members: z.number().int(),
  scoring_ruleset: scoringRulesetSchema,
  invite_code: z.string(),
  status: z.string(),
  created_at: z.string(),
  members: z.array(memberSchema),
})

export type LeagueMember = z.infer<typeof memberSchema>
export type LeagueWithMembers = z.infer<typeof leagueWithMembersSchema>

const LEAGUE_WITH_MEMBERS_SELECT =
  'id, creator_id, name, description, sport, season, max_members, scoring_ruleset, invite_code, status, created_at, members:league_members(joined_at, user:users(id, wallet_address, username, avatar_url))'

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

/** Remove a member from a league (creator only). */
export async function removeMember(leagueId: string, userId: string): Promise<void> {
  const client = requireClient()
  const { error } = await client.rpc('remove_member', {
    p_league_id: leagueId,
    p_user_id: userId,
  })
  if (error) throw toLeagueError(error.message)
}

/** Invite link shown/copied in the share sheet and success screen. */
export function inviteLink(code: string): string {
  return `${window.location.origin}/join/${code}`
}
