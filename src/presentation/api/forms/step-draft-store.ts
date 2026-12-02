/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * In-memory step-draft store for multi-step form navigation.
 *
 * Each submitter session (identified by a `sovrium_form_draft` cookie) has
 * one entry per active form. The entry merges every advance-step payload
 * the submitter has sent so subsequent steps can prefill values, the next-
 * step resolver can evaluate `goToWhen` rules, and the final submission
 * can omit values belonging to skipped steps.
 *
 * Storage choice: a process-local `Map`. Form drafts are inherently
 * ephemeral (they evaporate the moment the submitter closes the tab) and
 * the data set per session is small (typically 5–20 fields). Only this file
 * touches the maps, so a database-backed store stays a one-file change.
 *
 * Bounded, because any visitor can open a draft without signing in:
 *   - a draft untouched for {@link DRAFT_LIFETIME_MS} (the draft cookie's
 *     max-age) is forgotten, on read and at every write;
 *   - at most {@link MAX_DRAFT_SESSIONS} drafts and {@link MAX_DRAFT_BYTES} of
 *     answers are held; past either, the draft touched longest ago goes first;
 *   - at most {@link MAX_DRAFT_TOKENS} tokens are held, the oldest going first.
 * A flood therefore costs a visitor her in-flight steps, never the process its
 * memory. Every read and write of any draft or token sweeps first, so an
 * expired draft is forgotten at the next touch of the store, not only at the
 * next write; no timer runs. The sweeps walk from the oldest entry and stop at the first one
 * kept, so each costs what it removes. The store is one process's: behind
 * several processes without sticky sessions, or after a restart, a step lands
 * where its draft is not, and the final submission is refused for the first
 * required answer of an earlier step it then lacks.
 *
 * A draft is also reachable by a DRAFT TOKEN, the carrier the form's own
 * script sends back in a request header, since a browser neither keeps nor
 * sends the draft cookie inside a frame on another site. A token:
 *   - is 32 random bytes (256 bits), base64url, minted here and never derived
 *     from the session id, so the HTTP-only cookie value is never handed to a
 *     script;
 *   - is bound to ONE form: presented on another form it resolves to nothing;
 *   - lives as long as the draft cookie does (30 minutes from its minting),
 *     and is consumed by an accepted submission;
 *   - opens that one draft and nothing else: no account, no other form.
 */

/** How long a draft outlives its last write: the draft cookie's max-age. */
export const DRAFT_LIFETIME_MS = 30 * 60 * 1000
/** The most drafts held at once. */
export const MAX_DRAFT_SESSIONS = 10_000
/** The most answer bytes (as JSON) the drafts hold at once. */
const MAX_DRAFT_BYTES = 32 * 1024 * 1024
/** The most draft tokens held at once. */
export const MAX_DRAFT_TOKENS = 20_000

interface DraftEntry {
  readonly forms: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  readonly touchedAt: number
  readonly bytes: number
}

/** Insertion order is touch order: a write deletes then sets its entry. */
const drafts = new Map<string, DraftEntry>()
let draftBytes = 0

const sizeOf = (forms: DraftEntry['forms']): number => {
  try {
    return JSON.stringify(forms).length
  } catch {
    return MAX_DRAFT_BYTES
  }
}

const dropDraft = (sessionId: string): void => {
  const entry = drafts.get(sessionId)
  if (entry === undefined) return
  draftBytes -= entry.bytes
  drafts.delete(sessionId)
}

/** Forget expired drafts, then the oldest until the store is within its bounds. */
const sweepDrafts = (now: number): void => {
  for (const [sessionId, entry] of drafts) {
    const over = drafts.size > MAX_DRAFT_SESSIONS || draftBytes > MAX_DRAFT_BYTES
    if (!over && entry.touchedAt + DRAFT_LIFETIME_MS > now) return
    dropDraft(sessionId)
  }
}

/** A session's live drafts, forgetting them when expired. */
const liveForms = (sessionId: string, now: number): DraftEntry['forms'] => {
  const entry = drafts.get(sessionId)
  if (entry === undefined) return {}
  if (entry.touchedAt + DRAFT_LIFETIME_MS > now) return entry.forms
  dropDraft(sessionId)
  return {}
}

const writeForms = (sessionId: string, forms: DraftEntry['forms'], now: number): void => {
  dropDraft(sessionId)
  if (Object.keys(forms).length > 0) {
    const bytes = sizeOf(forms)
    drafts.set(sessionId, { forms, touchedAt: now, bytes })
    draftBytes += bytes
  }
  sweepDrafts(now)
}

/**
 * Generate a fresh session id for the draft cookie. Keeps the cookie
 * value short (≈22 base64 chars) and unguessable.
 */
export function generateDraftSessionId(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

/**
 * Read the draft for a given (session, form). Returns an empty record
 * when no advance has been recorded yet, or the draft has expired.
 */
export function readDraft(
  sessionId: string,
  formName: string,
  now: number = Date.now()
): Readonly<Record<string, unknown>> {
  sweepDrafts(now)
  return liveForms(sessionId, now)[formName] ?? {}
}

/**
 * Merge an advance-step payload into the existing draft. Fields the
 * submitter passes in `values` overwrite any prior value for the same
 * key; fields the submitter does NOT pass are left untouched (so a
 * Previous-then-edit-just-one-field flow does not nuke unrelated values).
 */
export function mergeDraft(
  sessionId: string,
  formName: string,
  values: Readonly<Record<string, unknown>>,
  now: number = Date.now()
): void {
  sweepDrafts(now)
  const forms = liveForms(sessionId, now)
  writeForms(sessionId, { ...forms, [formName]: { ...forms[formName], ...values } }, now)
}

/**
 * REPLACE a form's draft with exactly `values`, dropping everything the
 * submitter had entered before.
 *
 * This is the server half of `onSuccess: { type: 'reset' }` on a multi-step
 * form. A reset means the submitter starts the flow over, so every answer
 * they gave must stop prefilling later steps — but `preserveFields` says
 * some answers deliberately survive. Merging cannot express that (it can
 * only add), and clearing alone loses the preserved values, so the two have
 * to happen as one replacement.
 *
 * Passing an empty `values` is therefore a full clear, which is the correct
 * behaviour for a reset with no `preserveFields`.
 */
export function replaceDraft(
  sessionId: string,
  formName: string,
  values: Readonly<Record<string, unknown>>,
  now: number = Date.now()
): void {
  sweepDrafts(now)
  writeForms(sessionId, { ...liveForms(sessionId, now), [formName]: { ...values } }, now)
}

/** How long a draft token opens its draft: the draft cookie's max-age. */
export const DRAFT_TOKEN_LIFETIME_MS = 30 * 60 * 1000

interface DraftTokenEntry {
  readonly sessionId: string
  readonly formName: string
  readonly expiresAt: number
}

const draftTokens = new Map<string, DraftTokenEntry>()
/** The live token of each (session, form), so every step answer hands back the same one. */
const tokenOfDraft = new Map<string, string>()

const draftKey = (sessionId: string, formName: string): string => `${sessionId}\u0000${formName}`

/** Drop a token and its (session, form) pointer. */
const dropToken = (token: string, entry: DraftTokenEntry): void => {
  draftTokens.delete(token)
  const key = draftKey(entry.sessionId, entry.formName)
  if (tokenOfDraft.get(key) === token) tokenOfDraft.delete(key)
}

/**
 * Drop every token past its lifetime, then the oldest while more than
 * {@link MAX_DRAFT_TOKENS} are held. Tokens are held in minting order, so the
 * walk stops at the first one kept.
 */
const sweepTokens = (now: number): void => {
  for (const [token, entry] of draftTokens) {
    if (draftTokens.size <= MAX_DRAFT_TOKENS && entry.expiresAt > now) return
    dropToken(token, entry)
  }
}

/** A fresh token: 32 bytes from the platform CSPRNG, base64url. */
const mintToken = (): string => {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return Buffer.from(bytes).toString('base64url')
}

/**
 * The token of a (session, form) draft: its live one, or a fresh one with the
 * draft cookie's lifetime.
 */
export function draftTokenFor(
  sessionId: string,
  formName: string,
  now: number = Date.now()
): string {
  sweepTokens(now)
  const live = tokenOfDraft.get(draftKey(sessionId, formName))
  const entry = live === undefined ? undefined : draftTokens.get(live)
  if (live !== undefined && entry !== undefined && entry.expiresAt > now) return live
  const token = mintToken()
  draftTokens.set(token, { sessionId, formName, expiresAt: now + DRAFT_TOKEN_LIFETIME_MS })
  tokenOfDraft.set(draftKey(sessionId, formName), token)
  sweepTokens(now)
  return token
}

/**
 * The draft session a token opens on `formName`, or `undefined` for a token
 * unknown, expired, consumed or minted for another form.
 */
export function sessionOfDraftToken(
  token: string | undefined,
  formName: string,
  now: number = Date.now()
): string | undefined {
  sweepTokens(now)
  if (token === undefined || token.length === 0) return undefined
  const entry = draftTokens.get(token)
  if (entry === undefined || entry.formName !== formName) return undefined
  return entry.expiresAt > now ? entry.sessionId : undefined
}

/**
 * Forget the draft of `formName` under `sessionId`, and the token handed out
 * for it: what an accepted submission does, whichever carrier named the draft.
 */
export function consumeDraft(sessionId: string, formName: string, now: number = Date.now()): void {
  const token = tokenOfDraft.get(draftKey(sessionId, formName))
  const tokenEntry = token === undefined ? undefined : draftTokens.get(token)
  if (token !== undefined && tokenEntry !== undefined) dropToken(token, tokenEntry)
  const forms = liveForms(sessionId, now)
  if (forms[formName] === undefined) return
  const { [formName]: _consumed, ...rest } = forms
  writeForms(sessionId, rest, now)
}

/**
 * Consume a token after an accepted submission: the token stops opening
 * anything, and the form's draft it opened is cleared.
 */
export function consumeDraftToken(token: string | undefined, formName: string): void {
  const sessionId = sessionOfDraftToken(token, formName)
  if (sessionId !== undefined) consumeDraft(sessionId, formName)
}

// `resetDraftStore` (a test-only escape hatch to empty the whole Map) is
// intentionally NOT exported today — specs start a fresh server per test, so
// it has no caller. Add it the moment one lands.
