/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The frozen contract between the desktop app and its builder process.
 *
 * The builder (`sovrium assist --apps <file> --app <id>`) is a child of the
 * desktop app's native side. They speak one JSON object per line on the
 * builder's stdin (desktop → builder) and stdout (builder → desktop), framed
 * like the engine's desktop channel: `v` is 1, `k` is the per-spawn key the
 * desktop sends in `hello` (64 lower-case hexadecimal characters), and every
 * frame in either direction carries it. A frame without the key, with another
 * `v`, or that does not decode here is never acted on.
 *
 * The native side validates every builder frame against these schemas, removes
 * `k` and hands the rest to that window's panel as the event
 * {@link BUILDER_PANEL_EVENT}; the panel answers through the commands of
 * {@link BUILDER_PANEL_COMMANDS}, each of which becomes one stdin frame.
 *
 * What the panel draws is plain text: no frame carries HTML. No frame carries
 * a provider key outward, and no frame the panel sees carries a consent token.
 *
 * The shared vectors (`builder-channel-vectors.json`, beside this file) are
 * read by the engine's unit test and by the native side's contract test: both
 * sides must classify every vector the same way. Change a frame or a vector
 * only with a new product decision.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'

// ---------------------------------------------------------------------------
// Constants both sides read
// ---------------------------------------------------------------------------

/** The one version of the channel. */
export const BUILDER_CHANNEL_VERSION = 1

/** The longest line either side accepts, in bytes of UTF-8, the newline excluded. */
export const BUILDER_LINE_LIMIT_BYTES = 262_144

/** The largest logo `ready` carries, in bytes before base64. */
export const BUILDER_LOGO_MAX_BYTES = 98_304

/** How long a consent token stays usable after the click that minted it. */
export const BUILDER_CONSENT_TTL_MS = 300_000

/** How many times a malformed model call is answered and tried again before the person is asked. */
export const BUILDER_MALFORMED_RETRY_LIMIT = 3

/** The most answer choices a question offers. */
export const BUILDER_QUESTION_MAX_CHOICES = 6

/** The panel event the native side emits for each builder frame. */
export const BUILDER_PANEL_EVENT = 'builder:event'

/** The panel's commands to the native side, each one stdin frame. */
export const BUILDER_PANEL_COMMANDS = [
  'builder_send',
  'builder_stop',
  'builder_finish',
  'builder_consent',
  'builder_decline',
  'builder_undo',
  'builder_restore',
  'builder_read',
  'builder_rename',
] as const

// ---------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------

const KEY_PATTERN = /^[0-9a-f]{64}$/
const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const LOOPBACK_URL_PATTERN = /^http:\/\/(?:127\.0\.0\.1|\[::1\]):[0-9]{1,5}$/
/**
 * An own-key server's address: any `https` address, or `http` on this computer,
 * with its port: a loopback literal, `localhost` or a name under it (a trailing
 * dot allowed), or a wildcard. The builder calls a name or a wildcard at the
 * loopback address the person's own server holds, never by its name. A host
 * with an empty label (two dots in a row, a leading dot) is no address, in
 * either scheme: one trailing dot is the only one allowed.
 */
const REMOTE_URL_PATTERN =
  /^(?:https:\/\/(?![^/?#\s]*\.\.)(?!(?:[^/?#\s@]*@)?\.)[^\s]+|http:\/\/(?:127\.0\.0\.1|\[::1\]|(?:[a-z0-9-]+\.)*localhost\.?|0\.0\.0\.0|\[::\]):[0-9]{1,5}(?:\/[^\s]*)?)$/
const ISO_INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/
const PAGE_PATH_PATTERN = /^\/[^\s]*$/
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/

/** Whether a folder is absolute, on POSIX or Windows, without asking the host. */
const isAbsolutePath = (path: string): boolean =>
  path.startsWith('/') || path.startsWith('\\\\') || /^[A-Za-z]:[\\/]/.test(path)

const ChannelVersionSchema = Schema.Literal(BUILDER_CHANNEL_VERSION).annotate({
  description: 'The channel version, always 1',
})

const ChannelKeySchema = Schema.String.annotate({
  description:
    'The per-spawn key the desktop sent in `hello`: 64 lower-case hexadecimal characters',
}).check(Schema.isPattern(KEY_PATTERN))

const IdSchema = (what: string) =>
  Schema.String.annotate({ description: `${what}: a lower-case UUID` }).check(
    Schema.isPattern(ID_PATTERN)
  )

/** Text the person reads, never HTML. */
const PlainTextSchema = (what: string, maxLength: number) =>
  Schema.String.annotate({ description: `${what}, plain text, never HTML` }).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(maxLength)
  )

const InstantSchema = (what: string) =>
  Schema.String.annotate({ description: `${what}, an ISO 8601 instant in UTC` }).check(
    Schema.isPattern(ISO_INSTANT_PATTERN)
  )

const PlanHashSchema = Schema.String.annotate({
  description:
    'The digest of the plan the person decides on, over the file before the change, the candidate and the counted loss',
}).check(Schema.isPattern(KEY_PATTERN))

const CountSchema = Schema.Int.annotate({ description: 'A count, zero or more' }).check(
  Schema.isGreaterThanOrEqualTo(0)
)

/** The interface languages at launch. */
export const BuilderLocaleSchema = Schema.Literals(['en', 'fr']).annotate({
  description: 'The language of the interface, which the assistant answers in',
})

// ---------------------------------------------------------------------------
// Desktop → builder (stdin)
// ---------------------------------------------------------------------------

const inbound = <T extends string, F extends Schema.Struct.Fields>(type: T, fields: F) =>
  Schema.Struct({
    v: ChannelVersionSchema,
    k: ChannelKeySchema,
    type: Schema.Literal(type),
    ...fields,
  })

/** The first frame: the key, the language and where the transcript goes. */
export const BuilderHelloFrameSchema = inbound('hello', {
  locale: BuilderLocaleSchema,
  transcriptDir: Schema.String.annotate({
    description:
      "An absolute folder of the desktop app's own, outside the app's folder, where the builder keeps this app's transcript",
  }).check(
    Schema.makeFilter((path: string) =>
      isAbsolutePath(path) ? undefined : 'The transcript folder is an absolute path'
    )
  ),
})

/** A local model the person runs, reached on a loopback address. */
export const BuilderLocalProviderSchema = Schema.Struct({
  kind: Schema.Literal('ollama'),
  baseUrl: Schema.String.annotate({
    description:
      'The local model server, on a loopback literal: http://127.0.0.1:<port> or http://[::1]:<port>',
  }).check(Schema.isPattern(LOOPBACK_URL_PATTERN)),
  model: Schema.String.annotate({
    description: 'The model name, as the local server lists it',
  }).check(Schema.isMinLength(1), Schema.isMaxLength(128)),
})

/** The providers whose address is the provider list's own: the frame names no address. */
export const BUILDER_FIRST_PARTY_KEY_KINDS = ['anthropic', 'openai', 'mistral', 'google'] as const

const ModelNameSchema = Schema.String.annotate({ description: "The provider's model name" }).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(128)
)

const ApiKeySchema = Schema.String.annotate({
  description:
    "The key, held in the builder's memory only: never logged, written or sent to the panel",
}).check(Schema.isMinLength(1), Schema.isMaxLength(1024))

/**
 * The person's own key with a provider whose address the builder knows: the
 * provider list's own. A frame that names an address for one of these is
 * refused, so a key cannot be pointed at another server.
 */
export const BuilderFirstPartyKeyProviderSchema = Schema.Struct({
  kind: Schema.Literals(BUILDER_FIRST_PARTY_KEY_KINDS),
  model: ModelNameSchema,
  apiKey: ApiKeySchema,
  baseUrl: Schema.optionalKey(
    Schema.Never.annotate({
      description:
        "Never present: the address of a first-party provider is the provider list's own",
    })
  ),
})

/** The person's own key with a server that speaks the OpenAI wire, at the address they gave. */
export const BuilderCompatibleKeyProviderSchema = Schema.Struct({
  kind: Schema.Literal('openai-compatible'),
  model: ModelNameSchema,
  apiKey: ApiKeySchema,
  baseUrl: Schema.String.annotate({
    description:
      'The address of the server, required: https, or http on this computer with its port (127.0.0.1, [::1], localhost or a name under it, 0.0.0.0, [::]). A key is filed under its address, and a new address needs the key typed again',
  }).check(Schema.isPattern(REMOTE_URL_PATTERN)),
})

/**
 * Exactly one provider, the person's choice; a later frame replaces it for the
 * next request. Each one is answered by exactly one frame, written before the
 * answer to any frame that arrived after it: `ready` naming it (with, for a
 * local model, what answered its version check), or `error`
 * (`provider-unreachable`, `endpoint-untrusted`) when a local model fails its
 * check. A request that arrived after it goes to it, or is answered the same
 * error.
 *
 * `null` says no AI may be used: the kept choice cannot be handed over yet. It
 * clears the provider before any later frame is taken, and is answered by a
 * `ready` naming none; a request running then stops at once, as on a stop,
 * and every request after it is answered `no-provider` until another provider
 * arrives. Nothing is sent to the AI chosen before.
 */
export const BuilderProviderFrameSchema = inbound('provider', {
  provider: Schema.NullOr(
    Schema.Union([
      BuilderLocalProviderSchema,
      BuilderFirstPartyKeyProviderSchema,
      BuilderCompatibleKeyProviderSchema,
    ])
  ).annotate({
    description:
      "The person's choice of AI, or null when no AI may be used: the provider held before is dropped",
  }),
})

/**
 * Check the provider of the last `provider` frame before the desktop keeps it:
 * one request that costs no model tokens (the provider's list of models, or a
 * local server's version, owner and installed models). Answered by `checked`.
 * `sovrium assist --check` answers it with no app and exits.
 */
export const BuilderCheckFrameSchema = inbound('check', {
  id: IdSchema('The id the answer carries back'),
})

/** A message from the person, or a chosen answer to a question. */
export const BuilderMessageFrameSchema = inbound('message', {
  id: IdSchema('The id of the request this message starts or continues'),
  text: PlainTextSchema("The person's words", 8000),
  inReplyTo: optionalField(IdSchema('The question this message answers')),
})

/** Stop the request at the next step boundary. */
export const BuilderStopFrameSchema = inbound('stop', { turnId: IdSchema('The request to stop') })

/**
 * Carry out only what a stopped request did not do.
 *
 * No longer sent: a stopped request is over, and the panel offers no Finish;
 * it puts the request's words back in the message box, and sending them again
 * is a new request. The frame stays in the contract so an earlier panel still
 * decodes, and is removed in a later release ([internal ref]: deprecate before
 * removing).
 */
export const BuilderFinishFrameSchema = inbound('finish', {
  turnId: IdSchema('The stopped request to finish'),
})

/**
 * The person agreed: a token the native side minted from the click, for one plan.
 *
 * The builder does not verify the token's value: the native side is the gate,
 * minting one only from the person's click on that card. The builder applies
 * the plan only when the token is unused, the yes arrives within five minutes
 * of the card, and `planHash` equals the hash of the plan it is about to write,
 * a hash over the file before the change, the candidate and the counted loss.
 */
export const BuilderConsentFrameSchema = inbound('consent', {
  planId: IdSchema('The plan the person agreed to'),
  planHash: PlanHashSchema,
  token: Schema.String.annotate({
    description:
      'A single-use token the native side minted from the click: 64 lower-case hexadecimal characters',
  }).check(Schema.isPattern(KEY_PATTERN)),
})

/** The person said no to a plan. */
export const BuilderDeclineFrameSchema = inbound('decline', {
  planId: IdSchema('The plan the person declined'),
})

/** Undo one change, from its card. */
export const BuilderUndoFrameSchema = inbound('undo', {
  changeId: IdSchema('The change to undo'),
})

/** Go back to a checkpoint of the History tab. */
export const BuilderRestoreFrameSchema = inbound('restore', {
  checkpointId: IdSchema('The checkpoint to go back to'),
})

/** Read what the Context or History tab shows, or the app's previous conversation. */
export const BuilderReadFrameSchema = inbound('read', {
  id: IdSchema('The id the answer carries back'),
  what: Schema.Literals(['history', 'context', 'conversation']),
})

/**
 * Rename the app by hand: the person typed a new name in Settings. The builder
 * writes it as the app's display name through the `set_brand` operation (the
 * identifier `name` is never touched), in turn with the other changes, takes a
 * checkpoint so the rename can be gone back on from History, answers `renamed`,
 * and on success sends `ready` again with the new name.
 *
 * The name crosses as the person typed it, trimmed, up to 1,000 characters, so
 * a name the app refuses (blank, on two lines, over the display name's limit)
 * is answered by a sentence rather than dropped by the channel.
 *
 * The panel sends it through the command `builder_rename { id, name }`.
 */
export const BuilderRenameFrameSchema = inbound('rename', {
  id: IdSchema('The id the answer carries back'),
  name: Schema.String.annotate({
    description: "The app's new name as the person typed it, trimmed, plain text, never HTML",
  }).check(Schema.isMinLength(1), Schema.isMaxLength(1000)),
})

/** Every frame the desktop writes on the builder's stdin. */
export const BuilderInboundFrameSchema = Schema.Union([
  BuilderHelloFrameSchema,
  BuilderProviderFrameSchema,
  BuilderMessageFrameSchema,
  BuilderStopFrameSchema,
  BuilderFinishFrameSchema,
  BuilderConsentFrameSchema,
  BuilderDeclineFrameSchema,
  BuilderUndoFrameSchema,
  BuilderRestoreFrameSchema,
  BuilderReadFrameSchema,
  BuilderCheckFrameSchema,
  BuilderRenameFrameSchema,
]).annotate({ description: "A frame the desktop app writes on the builder's stdin" })

export type BuilderInboundFrame = Schema.Schema.Type<typeof BuilderInboundFrameSchema>

// ---------------------------------------------------------------------------
// Builder → desktop (stdout)
// ---------------------------------------------------------------------------

const outbound = <T extends string, F extends Schema.Struct.Fields>(type: T, fields: F) =>
  Schema.Struct({
    v: ChannelVersionSchema,
    k: ChannelKeySchema,
    type: Schema.Literal(type),
    ...fields,
  })

/** The app's logo, read from its public folder. */
export const BuilderLogoSchema = Schema.Struct({
  mediaType: Schema.Literals([
    'image/svg+xml',
    'image/png',
    'image/webp',
    'image/avif',
    'image/jpeg',
  ]),
  base64: Schema.String.annotate({
    description: 'The file, base64-encoded; at most 98,304 bytes before encoding',
  }).check(Schema.isPattern(BASE64_PATTERN), Schema.isMaxLength(131_072)),
})

/** The builder is ready: what the window shows of the app, and what answers it. */
export const BuilderReadyFrameSchema = outbound('ready', {
  app: Schema.Struct({
    name: PlainTextSchema("The app's name (its display name, else its name)", 200),
    logo: Schema.NullOr(BuilderLogoSchema).annotate({
      description:
        "The app's logo, or null when it has none the builder can read: the window shows Sovrium's",
    }),
  }),
  locale: BuilderLocaleSchema,
  provider: Schema.NullOr(
    Schema.Struct({
      kind: Schema.Literals([
        'ollama',
        'anthropic',
        'openai',
        'mistral',
        'google',
        'openai-compatible',
      ]),
      model: Schema.String.check(Schema.isMinLength(1)),
    })
  ).annotate({
    description: 'The provider the next request goes to, or null before one is chosen',
  }),
  endpoint: Schema.NullOr(
    Schema.Struct({
      version: Schema.String.annotate({ description: 'What the local model server says it is' }),
    })
  ).annotate({ description: 'The local model server that answered its version check, or null' }),
})

/**
 * What the assistant will do, said before it changes anything.
 *
 * No longer sent: the progress steps say what is being done, in the builder's
 * words, and a panel draws no plan card. The frame stays in the contract so a
 * panel or a transcript of an earlier build still decodes, and is removed in a
 * later release ([internal ref]: deprecate before removing).
 */
export const BuilderPlanFrameSchema = outbound('plan', {
  turnId: IdSchema('The request'),
  text: PlainTextSchema('The plan in one or two business sentences', 1000),
})

/** Words the assistant says. */
export const BuilderContentFrameSchema = outbound('content', {
  turnId: IdSchema('The request'),
  text: PlainTextSchema("The assistant's words", 8000),
})

/** One question to the person, with the likely answers as choices. */
export const BuilderQuestionFrameSchema = outbound('question', {
  turnId: IdSchema('The request'),
  questionId: IdSchema('The question'),
  text: PlainTextSchema('The question', 1000),
  choices: Schema.Array(PlainTextSchema('One likely answer', 120)).check(
    Schema.isMaxLength(BUILDER_QUESTION_MAX_CHOICES)
  ),
})

/** One counted loss of a plan. */
export const BuilderLossSchema = Schema.Struct({
  what: PlainTextSchema('What would go, in business words (for example "phone numbers")', 120),
  count: Schema.NullOr(CountSchema).annotate({
    description:
      'How many, or null when it could not be counted: the card then says "an unknown number", and still asks',
  }),
})

/**
 * A plan only the person may allow: the card is drawn from these fields alone.
 * Every card counts at least one loss, except going back (`restore`), whose
 * empty list means nothing added since would be lost.
 */
export const BuilderConfirmFrameSchema = outbound('confirm', {
  turnId: optionalField(IdSchema('The request, when the plan comes from one')),
  planId: IdSchema('The plan'),
  planHash: PlanHashSchema,
  kind: Schema.Literals([
    'data-loss',
    'open-to-anyone',
    'restore',
    'remove-sample-data',
    'send-outside',
  ]),
  text: PlainTextSchema('What the plan does, written by the builder from the plan', 500),
  losses: Schema.Array(BuilderLossSchema).annotate({
    description:
      'What is at stake, at least one item; empty only on a restore card, when nothing would be lost',
  }),
  expiresAt: InstantSchema('When the card stops accepting a yes'),
}).check(
  Schema.makeFilter((frame: { readonly kind: string; readonly losses: readonly unknown[] }) =>
    frame.kind === 'restore' || frame.losses.length > 0
      ? undefined
      : 'Only a restore card may count no loss'
  )
)

/** The steps of a request: done, in progress, still to do. */
export const BuilderProgressFrameSchema = outbound('progress', {
  turnId: IdSchema('The request'),
  steps: Schema.Array(
    Schema.Struct({
      text: PlainTextSchema('One step, in business words', 300),
      state: Schema.Literals(['done', 'doing', 'todo']),
    })
  ).check(Schema.isMinLength(1)),
})

/** Where a change is seen: the page "Show me" opens. */
const ChangeShownSchema = Schema.Struct({
  path: Schema.String.annotate({
    description: "The first page of the app the change is seen on, a path on the app's own origin",
  }).check(Schema.isPattern(PAGE_PATH_PATTERN)),
})

/** One change made: what changed, where to see it, whether it can be undone. */
export const BuilderChangeFrameSchema = outbound('change', {
  turnId: optionalField(IdSchema('The request, when the change comes from one')),
  changeId: IdSchema('The change, the handle Undo sends back'),
  text: PlainTextSchema('What changed, in business words', 500),
  show: optionalField(ChangeShownSchema),
  touchedData: Schema.Boolean.annotate({ description: 'Whether the change touched records' }),
  undoable: Schema.Boolean,
})

/** A request stopped: what it kept, and what it did not do. */
export const BuilderStoppedFrameSchema = outbound('stopped', {
  turnId: IdSchema('The stopped request'),
  checkpointId: optionalField(
    IdSchema(
      'The checkpoint made before the request, the handle "Go back to before this request" sends; absent when it is no longer held'
    )
  ),
  done: Schema.Array(PlainTextSchema('A change kept', 500)),
  notDone: Schema.Array(PlainTextSchema('What was not done', 500)),
})

/** The request is over. */
export const BuilderDoneFrameSchema = outbound('done', { turnId: IdSchema('The request') })

/** Something the person must know, in their words. */
export const BuilderErrorFrameSchema = outbound('error', {
  turnId: optionalField(IdSchema('The request, when the error belongs to one')),
  code: Schema.Literals([
    'no-provider',
    'provider-unreachable',
    'provider-refused-key',
    'model-missing',
    'endpoint-untrusted',
    'offline',
    'consent-expired',
    'internal',
  ]),
  text: PlainTextSchema('What happened and what the person can do', 500),
})

/** What the History tab lists. */
export const BuilderHistoryFrameSchema = outbound('history', {
  id: IdSchema('The read this answers'),
  entries: Schema.Array(
    Schema.Struct({
      id: IdSchema('The entry, the handle a "Go back" sends as a checkpoint'),
      at: InstantSchema('When it happened'),
      text: PlainTextSchema('The entry, in business words', 500),
      kind: Schema.Literals(['change', 'checkpoint', 'restore', 'stopped', 'sample-removed']),
      touchedData: Schema.Boolean,
      canGoBack: Schema.Boolean,
    })
  ),
})

/** The most entries, and bytes of entries, a `conversation` answer holds: the newest kept. */
export const BUILDER_CONVERSATION_MAX_ENTRIES = 50
export const BUILDER_CONVERSATION_MAX_BYTES = 32_768

/**
 * The app's previous conversation, from its own transcript, oldest first: the
 * person's messages, the builder's final words for each, and the change cards,
 * each with its time; a change card also names the page it is seen on and the
 * checkpoint made before its request, while that checkpoint is kept. Never a
 * call to an operation, a digest, a token or a key.
 */
export const BuilderConversationFrameSchema = outbound('conversation', {
  id: IdSchema('The read this answers'),
  entries: Schema.Array(
    Schema.Struct({
      at: InstantSchema('When it was said or made'),
      kind: Schema.Literals(['message', 'answer', 'change']),
      text: PlainTextSchema('What the person or the builder said, or the change card', 8000),
      show: optionalField(ChangeShownSchema),
      checkpointId: optionalField(
        IdSchema(
          'For a change, the checkpoint made before the request it came from, the handle going back to before it sends; absent when it is no longer kept'
        )
      ),
    })
  ).check(Schema.isMaxLength(BUILDER_CONVERSATION_MAX_ENTRIES)),
})

/** What the Context tab lists: the words and rules the app has learned. */
export const BuilderContextFrameSchema = outbound('context', {
  id: IdSchema('The read this answers'),
  terms: Schema.Array(
    Schema.Struct({
      term: PlainTextSchema('A word of the business', 120),
      meaning: PlainTextSchema('What it means here', 1000),
      learnedAt: optionalField(
        InstantSchema(
          "When it was learned, from the app's change history; absent when no version holds it"
        )
      ),
    })
  ),
  rules: Schema.Array(
    Schema.Struct({
      text: PlainTextSchema('A rule of the business', 1000),
      learnedAt: optionalField(
        InstantSchema(
          "When it was learned, from the app's change history; absent when no version holds it"
        )
      ),
    })
  ),
})

/** A checked provider that may be kept. */
export const BuilderCheckedOkFrameSchema = outbound('checked', {
  id: IdSchema('The check this answers'),
  ok: Schema.Literal(true),
})

/** A checked provider that may not be kept, and why, in the person's words. */
export const BuilderCheckedRefusedFrameSchema = outbound('checked', {
  id: IdSchema('The check this answers'),
  ok: Schema.Literal(false),
  code: Schema.Literals([
    'no-provider',
    'provider-unreachable',
    'provider-refused-key',
    'model-missing',
    'endpoint-untrusted',
  ]),
  text: PlainTextSchema('What happened and what the person can do', 500),
})

/** A rename written: the builder sends `ready` again with the new name. */
export const BuilderRenamedOkFrameSchema = outbound('renamed', {
  id: IdSchema('The rename this answers'),
  ok: Schema.Literal(true),
})

/**
 * A rename refused, and why, in the person's words; the file is unchanged.
 * `invalid-name`: blank, on more than one line, or longer than a display name
 * may be. `not-written`: the change could not be written or checked.
 */
export const BuilderRenamedRefusedFrameSchema = outbound('renamed', {
  id: IdSchema('The rename this answers'),
  ok: Schema.Literal(false),
  code: Schema.Literals(['invalid-name', 'not-written']),
  text: PlainTextSchema('What was wrong with the name, or what the person can do', 500),
})

/** Every frame the builder writes on its stdout. */
export const BuilderOutboundFrameSchema = Schema.Union([
  BuilderReadyFrameSchema,
  BuilderPlanFrameSchema,
  BuilderContentFrameSchema,
  BuilderQuestionFrameSchema,
  BuilderConfirmFrameSchema,
  BuilderProgressFrameSchema,
  BuilderChangeFrameSchema,
  BuilderStoppedFrameSchema,
  BuilderDoneFrameSchema,
  BuilderErrorFrameSchema,
  BuilderHistoryFrameSchema,
  BuilderConversationFrameSchema,
  BuilderContextFrameSchema,
  BuilderCheckedOkFrameSchema,
  BuilderCheckedRefusedFrameSchema,
  BuilderRenamedOkFrameSchema,
  BuilderRenamedRefusedFrameSchema,
]).annotate({ description: 'A frame the builder writes on its stdout' })

export type BuilderOutboundFrame = Schema.Schema.Type<typeof BuilderOutboundFrameSchema>

/** Decode one parsed stdin frame, or `None` when it is not one. */
export const decodeBuilderInboundFrame = Schema.decodeUnknownOption(BuilderInboundFrameSchema)

/** Decode one parsed stdout frame, or `None` when it is not one. */
export const decodeBuilderOutboundFrame = Schema.decodeUnknownOption(BuilderOutboundFrameSchema)
