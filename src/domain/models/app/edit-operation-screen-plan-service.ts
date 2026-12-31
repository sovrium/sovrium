/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The two operations about who sees what: `set_access`, a rule in the owner's
 * words, and `add_page`, a page in one of four known shapes.
 *
 * `set_access` never creates a role: a role the app does not have is refused
 * with the roles it has, so a typo cannot lock everyone out of a detail. In an
 * app nobody signs in to, a rule for signed-in people or for built-in roles,
 * and a page for signed-in people, turn sign-in on in the same write, with the
 * plain default (email and password, sign-up closed): that opens nothing, so
 * it is never held. A detail can only be seen or changed; adding and deleting
 * are rules about a whole kind of thing. `add_page` builds the page from its
 * pattern, never from components the caller names; a page for `anyone` also
 * opens what it shows to visitors, so the page the person asked for works, and
 * a page for signed-in people never narrows a rule another page may rely on.
 */

import { normalizeBusinessName, storedNameOf } from '@/domain/kernel/matching/business-name-match'
import { isOpenToEveryone, toPermissionValue } from '@/domain/models/app/auth/permission-evaluation'
import { addressOf, atAddress, shownAt } from './edit-operation-address-service'
import {
  kindOfType,
  resolveEntity,
  resolveField,
  resolvePage,
  type AppParts,
  type EntityPart,
  type FieldPart,
} from './edit-operation-app-parts-service'
import { pageKindChoicesOf, planWithChoices } from './edit-operation-choice-service'
import { pageFilterOf } from './edit-operation-condition-filter-service'
import { resolveConditions, valueWords, recordsShown } from './edit-operation-condition-service'
import { isPerson } from './edit-operation-detail-value-service'
import {
  openedToAnyone,
  withNewPage,
  withNewPages,
  withPartOnPage,
  type NewPage,
  type PageAdded,
} from './edit-operation-new-page-service'
import { ownRecordsCall } from './edit-operation-next-call-service'
import {
  alreadySo,
  cannotPlace,
  listWords,
  newTablesOf,
  planAddEntities,
  refuse,
  unknownEntity,
  type CountRead,
  type EditPlan,
  type OwnerRead,
  type PlanInput,
} from './edit-operation-plan-service'
import { sameFormOf, samePageOf } from './edit-operation-same-screen-service'
import {
  DEFAULT_LOGIN_PAGE,
  keepForSignedInCall,
  SIGN_IN_ON_WORDS,
  signInPartOf,
  withPlainSignIn,
} from './edit-operation-sign-in-service'
import { setFieldRule, setTableValue } from './edit-operation-yaml-service'
import { isEngineDateField } from './tables/engine-date-name-service'
import type {
  AddEntitiesArguments,
  AddPageArguments,
  AppPart,
  OpenToAnyone,
  SetAccessArguments,
} from '@/domain/models/api/config'

type Rule = 'all' | 'authenticated' | readonly string[]

/** `add_page`'s arguments with the kind of page settled: none sent is a list. */
type PageArguments = AddPageArguments & {
  readonly pattern: NonNullable<AddPageArguments['pattern']>
}

const TABLE_KEYS = { see: 'read', add: 'create', change: 'update', delete: 'delete' } as const
const FIELD_KEYS = { see: 'read', change: 'write' } as const

const sameRule = (current: unknown, wanted: Rule): boolean =>
  JSON.stringify(current) === JSON.stringify(wanted)

const whoWords = (rule: Rule): string =>
  rule === 'all'
    ? 'Anyone, visitors included,'
    : rule === 'authenticated'
      ? 'Every signed-in member'
      : `Only ${listWords(rule)}`

/** The `change` call adding a role, as a model copies it. */
const roleCall = (role: string): string =>
  `{"thing": "app", "setting": "add-role", "value": ${JSON.stringify(role)}}`

/** The roles named, as the app spells them, or the refusal naming the roles it has. */
const resolveRoles = (input: PlanInput, said: readonly string[]): readonly string[] | EditPlan => {
  const roles = rolesOf(input)
  const resolved = said.map((role) =>
    roles.find(
      (known) =>
        normalizeBusinessName(known) === normalizeBusinessName(role) ||
        `${normalizeBusinessName(known)}s` === normalizeBusinessName(role)
    )
  )
  const missing = said.filter((_, index) => resolved[index] === undefined)
  if (missing.length === 0) return resolved as readonly string[]
  return refuse(
    'unknown-name',
    `This app has no role "${missing[0] ?? ''}". Its roles are ${listWords(roles)}. Nothing was changed: a rule never creates a role. A new role is added with change ${roleCall(missing[0] ?? '')}, only when one was asked for; then call again.`,
    roles
  )
}

/** What a whole `set_access` call shown in an answer keeps of the call sent: its kind of thing, detail and action. */
export interface AccessCallBase {
  readonly entity: string
  readonly field?: string | undefined
  readonly can: string
}

/** The whole `set_access` call on `base` with `who`, as a model copies it. */
const accessCall = (base: AccessCallBase, who: Readonly<Record<string, unknown>>): string =>
  `set_access ${JSON.stringify({ entity: base.entity, ...(base.field === undefined ? {} : { field: base.field }), can: base.can, ...who })}`

/** " Only their own deals: set_access {…}.", the whole call keeping each person to what they hold; or nothing. */
const ownRecordsWords = (entity: EntityPart, base: AccessCallBase): string => {
  const own = ownRecordsCall(entity)
  return own === undefined
    ? ''
    : ` Only their own ${entity.display.toLowerCase()}: ${accessCall(base, JSON.parse(own) as Readonly<Record<string, unknown>>)}.`
}

const ruleOf = (
  input: PlanInput,
  args: SetAccessArguments,
  entity: EntityPart
): Rule | EditPlan => {
  if (args.who === 'anyone') return 'all'
  if (args.who === 'signed-in') return 'authenticated'
  if (args.roles === undefined)
    return refuse(
      'invalid-arguments',
      `Say which roles in roles, for example ["admin"]. This app's roles are ${listWords(rolesOf(input))}.${ownRecordsWords(entity, { entity: entity.display, field: args.field, can: args.can })}`,
      rolesOf(input)
    )
  return resolveRoles(input, args.roles)
}

/**
 * The answer to a `set_access` whose `who` is none of its words, once the app
 * is read: a role of the app is handed back as the roles call; a kind of thing
 * with a person detail is given the call keeping each person to their own
 * records, beside the roles. `undefined` when the app adds nothing to the words.
 */
export const wrongWhoWords = (
  input: PlanInput,
  sent: { readonly entity: string; readonly field?: string | undefined; readonly can: string },
  who: string
): string | undefined => {
  const resolved = resolveEntity(input.parts, sent.entity)
  if (!('entity' in resolved)) return undefined
  const base = { ...sent, entity: resolved.entity.display }
  const roles = rolesOf(input)
  const role = roles.find(
    (known) =>
      normalizeBusinessName(known) === normalizeBusinessName(who) ||
      `${normalizeBusinessName(known)}s` === normalizeBusinessName(who)
  )
  const own = ownRecordsWords(resolved.entity, base)
  if (role !== undefined)
    return `"${who}" is a role: ${accessCall(base, { who: 'roles', roles: [role] })}.${own} Nothing was changed.`
  if (own === '') return undefined
  const some = accessCall(base, { who: 'roles', roles: roles.slice(0, 1) })
  return `"${who}" is not a "who" (anyone, signed-in, roles).${own} Or some of the roles ${listWords(roles)}: ${some}. Nothing was changed.`
}

const isPlan = (value: unknown): value is EditPlan =>
  typeof value === 'object' && value !== null && 'kind' in value && 'result' in value

/**
 * The roles a rule may name: the app's own; in an app nobody signs in to, the
 * built-in ones sign-in would bring, since a rule never creates a role.
 */
const rolesOf = (input: PlanInput): readonly string[] =>
  input.signIn || input.roles.length > 0 ? input.roles : ['admin', 'member', 'viewer']

/**
 * `plan`, written into an app with the plain sign-in added first: the write
 * carries both, lists sign-in first among what changed, and its summary opens
 * on sign-in being on. A rule already so is still a write, of the sign-in
 * alone, and never says nothing was changed.
 */
const withSignInTurnedOn = (signedIn: PlanInput, plan: EditPlan): EditPlan => {
  const signIn = signInPartOf(signedIn.loginPage)
  if (plan.kind === 'write')
    return {
      ...plan,
      changed: [signIn, ...plan.changed],
      summary: `${SIGN_IN_ON_WORDS} ${plan.summary}`,
    }
  if (plan.kind === 'count')
    return {
      ...plan,
      then: (counts: readonly CountRead[]) => withSignInTurnedOn(signedIn, plan.then(counts)),
    }
  if (plan.kind === 'owner')
    return { ...plan, then: (owner: OwnerRead) => withSignInTurnedOn(signedIn, plan.then(owner)) }
  if (plan.result.status !== 'done') return plan
  const already = plan.result.summary.replace(/ ?Nothing was changed\.$/, '')
  return {
    kind: 'write',
    content: signedIn.text,
    changed: [signIn],
    summary: already === '' ? SIGN_IN_ON_WORDS : `${SIGN_IN_ON_WORDS} ${already}`,
    ...(plan.result.showMe === undefined ? {} : { showMe: plan.result.showMe }),
  }
}

/**
 * Plan with sign-in on: as written when the app has it, else against the app
 * with the plain sign-in added, the two written together. An app whose file
 * already names sign-in in a way this cannot place refuses.
 */
const planSignedIn = (input: PlanInput, plan: (signedIn: PlanInput) => EditPlan): EditPlan => {
  if (input.signIn) return plan(input)
  const text = withPlainSignIn(input.text)
  if (text === undefined) return cannotPlace('Sign-in')
  const signedIn = { ...input, text, signIn: true, roles: rolesOf(input) }
  return withSignInTurnedOn(signedIn, plan(signedIn))
}

/** One rule to write: who may do what to a kind of thing, or to one detail of it. */
interface RuleTarget {
  readonly input: PlanInput
  readonly entity: EntityPart
  readonly rule: Rule
}

/** A rule on one detail: see or change only. */
const planFieldRule = (
  { input, entity, rule }: RuleTarget,
  field: FieldPart,
  can: 'see' | 'change'
): EditPlan => {
  const key = FIELD_KEYS[can]
  const { permissions } = entity
  const current = (Array.isArray(permissions['fields']) ? permissions['fields'] : []).find(
    (entry: unknown) =>
      typeof entry === 'object' &&
      entry !== null &&
      (entry as { field?: unknown }).field === field.name
  ) as Readonly<Record<string, unknown>> | undefined
  const sentence = `${whoWords(rule)} can ${can} ${field.display} in ${entity.display}.`
  if (current !== undefined && sameRule(current[key], rule)) return alreadySo(sentence)
  const content = setFieldRule(input.text, entity.name, field.name, { [key]: rule })
  if (content === undefined) return cannotPlace(`Who sees ${entity.display}`)
  return {
    kind: 'write',
    content,
    changed: [{ kind: 'access', name: field.display, entity: entity.display }],
    summary: `${whoWords(rule)} can now ${can} ${field.display} in ${entity.display}.`,
  }
}

/** A rule on the detail a person named, or the refusal naming the details there are. */
const planNamedFieldRule = (target: RuleTarget, said: string, can: 'see' | 'change'): EditPlan => {
  const { entity } = target
  const field = resolveField(entity, said)
  if (field !== undefined) return planFieldRule(target, field, can)
  const details = entity.fields.map((known) => known.display)
  return refuse(
    'unknown-name',
    `${entity.display} have no detail "${said}". They have ${listWords(details.slice(0, 5))}.`,
    details
  )
}

/** A rule on a whole kind of thing. */
const planTableRule = (
  { input, entity, rule }: RuleTarget,
  can: SetAccessArguments['can']
): EditPlan => {
  const key = TABLE_KEYS[can]
  const sentence = `${whoWords(rule)} can ${can} ${entity.display}.`
  if (sameRule(entity.permissions[key], rule)) return alreadySo(sentence)
  const content = setTableValue(input.text, entity.name, ['permissions', key], rule)
  if (content === undefined) return cannotPlace(`Who sees ${entity.display}`)
  return {
    kind: 'write',
    content,
    changed: [{ kind: 'access', name: entity.display }],
    summary: `${whoWords(rule)} can now ${can} ${entity.display}.`,
  }
}

/** Where a rule kept to some records is written, per action. */
const ROW_KEYS = { see: 'read', add: 'create', change: 'write', delete: 'delete' } as const

/** The records a rule is kept to, as a row-level condition, with its words; or why it cannot be one. */
const rowConditionOf = (
  entity: EntityPart,
  args: SetAccessArguments
): { readonly when: unknown; readonly words: string } | EditPlan => {
  const conditions = resolveConditions(entity, args.if ?? [])
  if (isPlan(conditions)) return conditions
  const predicates = conditions.map(({ field, is, value, days }) => {
    if (is !== 'equal-to' && is !== 'not-equal-to')
      return refuse(
        'invalid-arguments',
        `A rule keeps records by "equal-to" or "not-equal-to" only, as in {"detail": "${field.display}", "is": "equal-to", "value": "me"}. Nothing was changed.`
      )
    if (value === undefined || days !== undefined)
      return refuse(
        'invalid-arguments',
        `A rule compares ${field.display} with a value, or with "me" for a person. Nothing was changed.`
      )
    return {
      field: field.name,
      operator: is === 'equal-to' ? 'eq' : 'neq',
      value: isPerson(field) ? '$currentUser.id' : value,
    }
  })
  const failed = predicates.find(isPlan)
  if (failed !== undefined) return failed
  const when = predicates.length === 1 ? predicates[0] : { logic: 'and', conditions: predicates }
  const words = conditions
    .map(
      (each) =>
        `whose ${each.field.display} ${each.is === 'equal-to' ? 'is' : 'is not'} ${isPerson(each.field) ? 'them' : valueWords(each)}`
    )
    .join(' and ')
  return { when, words: `only the ${entity.display.toLowerCase()} ${words}` }
}

/** A rule on a whole kind of thing, kept to the records `if` selects. */
const planRowRule = (target: RuleTarget, args: SetAccessArguments): EditPlan => {
  const { entity } = target
  const row = rowConditionOf(entity, args)
  if (isPlan(row)) return row
  const table = planTableRule(target, args.can)
  if (table.kind === 'answer' && table.result.status !== 'done') return table
  const base = table.kind === 'write' ? table.content : target.input.text
  const content = setTableValue(base, entity.name, ['rowLevelPermissions', ROW_KEYS[args.can]], {
    when: row.when,
  })
  if (content === undefined) return cannotPlace(`Who sees ${entity.display}`)
  return {
    kind: 'write',
    content,
    changed: [{ kind: 'access', name: entity.display }],
    summary: `${whoWords(target.rule)} can now ${args.can} ${row.words}; the others answer as not found. An admin still reaches every one.`,
  }
}

/** `set_access`: who may see, add, change or delete a kind of thing, or see or change one detail. */
export const planSetAccess = (input: PlanInput, args: SetAccessArguments): EditPlan => {
  if (args.field !== undefined && (args.can === 'add' || args.can === 'delete'))
    return refuse(
      'invalid-arguments',
      `A detail can only be seen or changed: use can "see" or "change" for ${args.field}, or leave out the detail to say who may ${args.can} the whole of ${args.entity}.`
    )
  if (args.field !== undefined && args.if !== undefined)
    return refuse(
      'invalid-arguments',
      `"if" keeps a rule on a whole kind of thing to some records: leave out "field", or leave out "if" for ${args.field}. Nothing was changed.`
    )
  const resolved = resolveEntity(input.parts, args.entity)
  if (!('entity' in resolved)) return unknownEntity(input.parts, args.entity, resolved.suggestions)
  const rule = ruleOf(input, args, resolved.entity)
  if (isPlan(rule)) return rule
  const write = (signedIn: PlanInput): EditPlan => {
    const target = { input: signedIn, entity: resolved.entity, rule }
    if (args.if !== undefined) return planRowRule(target, args)
    if (args.field === undefined) return planTableRule(target, args.can)
    return planNamedFieldRule(target, args.field, args.can === 'see' ? 'see' : 'change')
  }
  return rule === 'all' ? write(input) : planSignedIn(input, write)
}

/**
 * An address and a name no page or form uses yet: `/clients`, then `/clients-2`.
 * `alsoTaken` holds the addresses chosen earlier in the same change. The
 * sign-in page's address (`auth.loginPage`, else `/login`) is never free, even
 * when no page lists it.
 */
export const freeSlug = (
  parts: AppParts,
  title: string,
  alsoTaken: readonly string[] = [],
  signInPath: string = DEFAULT_LOGIN_PAGE
): string => {
  const base = (storedNameOf(title) ?? 'page').replaceAll('_', '-')
  const taken = new Set([
    signInPath,
    ...[...parts.pages, ...parts.forms].flatMap((screen) => [screen.path, `/${screen.name}`]),
    ...alsoTaken.map((slug) => `/${slug}`),
  ])
  const free = [base, ...Array.from({ length: 50 }, (_, index) => `${base}-${index + 2}`)].find(
    (slug) => !taken.has(`/${slug}`)
  )
  return free ?? `${base}-${parts.pages.length + parts.forms.length + 1}`
}

/** The detail a board or a calendar is laid out on, or the refusal saying what is missing. */
const layoutField = (
  entity: EntityPart,
  by: string | undefined,
  kinds: readonly string[],
  what: string
): FieldPart | EditPlan => {
  const candidates = entity.fields.filter((field) => kinds.includes(kindOfType(field.type) ?? ''))
  const chosen = by === undefined ? candidates[0] : resolveField(entity, by)
  if (chosen !== undefined && candidates.includes(chosen)) return chosen
  return refuse(
    'missing-prerequisite',
    `${by === undefined ? `${entity.display} have no ${what} detail` : `${by} is not a ${what} detail of ${entity.display}`}, and this page needs one. Add a ${what} detail to ${entity.display} first, then ask for the page again. Nothing was changed.`
  )
}

/** The kinds of detail a form asks for: every one a person types or picks. */
const FORM_KINDS = new Set([
  'text',
  'long-text',
  'number',
  'money',
  'percent',
  'date',
  'date-and-time',
  'yes-no',
  'choice',
  'choices',
  'status',
  'rich-text',
  'email',
  'phone',
  'web-address',
])

/** The records a page shows: the kind of thing, and the filter `if` makes. */
const sourceOf = (
  args: PageArguments,
  entity: EntityPart
): Readonly<Record<string, unknown>> | EditPlan => {
  if (args.if === undefined) return { table: entity.name }
  const conditions = resolveConditions(entity, args.if)
  if (isPlan(conditions)) return conditions
  return { table: entity.name, filter: pageFilterOf(conditions) }
}

const componentOf = (
  args: PageArguments,
  entity: EntityPart
): Readonly<Record<string, unknown>> | EditPlan => {
  const dataSource = sourceOf(args, entity)
  if (isPlan(dataSource)) return dataSource
  if (args.pattern === 'list') return { type: 'table', dataSource }
  if (args.pattern === 'board') {
    const field = layoutField(entity, args.by, ['choice', 'status'], 'choice')
    return isPlan(field)
      ? field
      : { type: 'kanban', dataSource, kanbanGroupBy: { field: field.name } }
  }
  const field = layoutField(entity, args.by, ['date', 'date-and-time'], 'date')
  return isPlan(field) ? field : { type: 'event-calendar', dataSource, dateField: field.name }
}

/** What a new page is: where it lives, what it is called, who opens it. */
interface NewScreen {
  readonly input: PlanInput
  readonly args: PageArguments
  readonly entity: EntityPart
  readonly slug: string
  readonly title: string
  readonly forAnyone: boolean
}

const formOf = ({
  input,
  args,
  entity,
  slug,
}: NewScreen): Readonly<Record<string, unknown>> | EditPlan => {
  // The dates kept on every record are filled by the app, whatever type they are written as.
  const fields = entity.fields.filter(
    (field) => FORM_KINDS.has(kindOfType(field.type) ?? '') && !isEngineDateField(field)
  )
  if (fields.length === 0)
    return refuse(
      'missing-prerequisite',
      `${entity.display} have no detail a person can fill in. Add one first.`
    )
  return {
    id: Math.max(0, ...input.parts.formIds) + 1,
    name: slug,
    title: args.title ?? entity.written.many,
    path: `/${slug}`,
    submitTo: { table: entity.name },
    ...(args.who === 'anyone' ? {} : { access: { require: 'authenticated' } }),
    // No button label: the engine's own word, in the app's language, applies.
    fields: fields.map((field) => ({ kind: 'table-field', column: field.name })),
  }
}

/**
 * What a page for signed-in people over a kind of thing anyone already sees
 * adds: they stay open to anyone, and the call that keeps them for signed-in
 * people. Nothing for any other page.
 */
const stillOpenWords = (screen: NewScreen): string =>
  screen.forAnyone || !isOpenToEveryone(toPermissionValue(screen.entity.permissions['read']))
    ? ''
    : ` ${screen.entity.display} stay visible to anyone, visitors included: to keep them for signed-in people, call set_access, as in ${keepForSignedInCall(screen.entity.display)}.`

/**
 * What anyone can still do with a page for signed-in people: see the records
 * it shows, when anyone already sees them, and make an account, when sign-up
 * is open. Nothing for a page for anyone.
 */
const openToAnyoneOf = (screen: NewScreen): readonly OpenToAnyone[] =>
  screen.forAnyone
    ? []
    : [
        ...(isOpenToEveryone(toPermissionValue(screen.entity.permissions['read']))
          ? (['records'] as const)
          : []),
        ...(screen.input.signUpOpen === true ? (['sign-up'] as const) : []),
      ]

/** The answer once a page or form is written. */
const written = (screen: NewScreen, added: PageAdded, what: string): EditPlan => {
  const open = openToAnyoneOf(screen)
  return {
    kind: 'write',
    content: added.text,
    changed: [{ kind: 'page', name: screen.title, showMe: `/${screen.slug}` }],
    summary: `Added ${what} at /${screen.slug}.${added.menu} ${screen.forAnyone ? 'Anyone, visitors included, can open it.' : 'Every signed-in member can open it.'}${stillOpenWords(screen)}${added.words}`,
    showMe: `/${screen.slug}`,
    ...(open.length === 0 ? {} : { openToAnyone: open }),
  }
}

/** What a screen adds to the app: a page with one component, or a form. */
const newPageOf = (screen: NewScreen, shows: NewPage['shows']): NewPage => ({
  slug: screen.slug,
  title: screen.title,
  written: screen.title === screen.entity.display ? screen.entity.written.many : undefined,
  table: screen.entity.name,
  forAnyone: screen.forAnyone,
  shows,
})

/** A form that adds one record, open to visitors when it is for anyone. */
const planForm = (screen: NewScreen): EditPlan => {
  const form = formOf(screen)
  if (isPlan(form)) return form
  const added = withNewPage(screen.input, screen.input.text, newPageOf(screen, { form }))
  if (added === undefined) return cannotPlace('The forms of this app')
  return written(screen, added, `a form to add ${screen.entity.display}`)
}

/** A list, board or calendar page; for anyone, what it shows is opened to visitors too. */
const planScreen = (screen: NewScreen): EditPlan => {
  const { args, entity, forAnyone } = screen
  const component = componentOf(args, entity)
  if (isPlan(component)) return component
  const added = withNewPage(screen.input, screen.input.text, newPageOf(screen, { component }))
  if (added === undefined) return cannotPlace('The pages of this app')
  const opened = forAnyone
    ? openedToAnyone(added.text, entity)
    : { text: added.text, isChanged: false }
  if (opened.text === undefined) return cannotPlace('The pages of this app')
  const access: readonly AppPart[] = opened.isChanged
    ? [{ kind: 'access', name: entity.display }]
    : []
  const what = `a ${args.pattern} of ${recordsShown(entity, args.if)}`
  const plan = written(screen, { ...added, text: opened.text }, what)
  return plan.kind === 'write' ? { ...plan, changed: [...plan.changed, ...access] } : plan
}

/** A list, board or calendar placed on a page the app has: no new page, no rule changed. */
const planPlaced = (input: PlanInput, args: PageArguments, entity: EntityPart): EditPlan => {
  if (args.pattern === 'form')
    return refuse(
      'invalid-arguments',
      `A form is a page of its own: leave out "page", as in {"pattern": "form", "entity": "${entity.display}"}. Nothing was changed.`
    )
  const page = resolvePage(input.parts, args.page ?? '')
  if (page === undefined) {
    const pages = input.parts.pages.map((each) => each.display)
    return refuse(
      'unknown-name',
      `This app has no page "${args.page ?? ''}".${pages.length > 0 ? ` Its pages are ${listWords(pages.slice(0, 5))}.` : ''} Leave out "page" to add a new one. Nothing was changed.`,
      pages
    )
  }
  const component = componentOf(args, entity)
  if (isPlan(component)) return component
  const content = withPartOnPage(input.text, page.name, component)
  if (content === undefined) return cannotPlace(`The page ${page.display}`)
  return {
    kind: 'write',
    content,
    changed: [{ kind: 'page', name: page.display, ...shownAt(input.parts, page) }],
    summary: `Added a ${args.pattern} of ${recordsShown(entity, args.if)} to the page ${page.display}${atAddress(page)}. Who opens that page is unchanged.`,
    ...shownAt(input.parts, page),
  }
}

/**
 * The answer when the app already has the page asked for: its address, and
 * nothing written. A page asked with an `if` is always a new one.
 */
const alreadyThere = (
  input: PlanInput,
  args: PageArguments,
  entity: EntityPart
): EditPlan | undefined => {
  if (args.if !== undefined) return undefined
  const forAnyone = args.who === 'anyone'
  if (args.pattern === 'form') {
    const form = sameFormOf(input.parts.forms, entity.name, forAnyone)
    return form === undefined
      ? undefined
      : alreadySo(
          `${entity.display} already have a form${atAddress(form)}.`,
          addressOf(input.parts, form)
        )
  }
  const component = componentOf(args, entity)
  const page = isPlan(component) ? undefined : samePageOf(input.parts.pages, component, forAnyone)
  return page === undefined
    ? undefined
    : alreadySo(
        `${entity.display} already have a ${args.pattern} page${atAddress(page)}.`,
        addressOf(input.parts, page)
      )
}

/** A page of one kind of thing, its kind of page settled. */
const planPage = (input: PlanInput, args: PageArguments): EditPlan => {
  const resolved = resolveEntity(input.parts, args.entity)
  if (!('entity' in resolved))
    return planWithChoices(
      unknownEntity(input.parts, args.entity, resolved.suggestions, { withAddCall: true }),
      pageKindChoicesOf(input.parts, args.entity.trim(), args.pattern)
    )
  const { entity } = resolved
  if (args.page !== undefined) return planPlaced(input, args, entity)
  if (args.pattern === 'form' && args.if !== undefined)
    return refuse(
      'invalid-arguments',
      `A form adds a record and shows none, so it takes no "if". Nothing was changed.`
    )
  const existing = alreadyThere(input, args, entity)
  if (existing !== undefined) return existing
  const named = args.pattern === 'board' || args.pattern === 'calendar'
  const title = args.title ?? (named ? `${entity.display} ${args.pattern}` : entity.display)
  const forAnyone = args.who === 'anyone'
  const write = (current: PlanInput): EditPlan => {
    const screen = {
      input: current,
      args,
      entity,
      slug: freeSlug(current.parts, title, [], current.loginPage),
      title,
      forAnyone,
    }
    return args.pattern === 'form' ? planForm(screen) : planScreen(screen)
  }
  return forAnyone ? write(input) : planSignedIn(input, write)
}

/** `add_page`: a page of one kind of thing as a list, a board, a calendar or a form; none named is a list. */
export const planAddPage = (input: PlanInput, args: AddPageArguments): EditPlan =>
  planPage(input, { ...args, pattern: args.pattern ?? 'list' })

/**
 * `add_entities`, in an app people sign in to: each new kind of thing also gets
 * the list page `add_page` would make for it, for signed-in people, and the
 * answer offers the first. Where nobody signs in, no page is added: it would
 * show the records to every visitor, which only the person decides. Pages kept
 * where this operation cannot place them leave the kinds of thing added alone.
 */
export const planAddEntitiesWithPages = (
  input: PlanInput,
  args: AddEntitiesArguments
): EditPlan => {
  const plan = planAddEntities(input, args)
  if (plan.kind !== 'write' || !input.signIn) return plan
  const tables = newTablesOf(input, args)
  const slugs = tables.reduce<readonly string[]>(
    (chosen, table) => [...chosen, freeSlug(input.parts, table.display, chosen, input.loginPage)],
    []
  )
  const added = withNewPages(
    input,
    plan.content,
    tables.map((table, index) => ({
      slug: slugs[index] ?? '',
      title: table.display,
      table: table.name ?? '',
      forAnyone: false,
      shows: { component: { type: 'table', dataSource: { table: table.name } } },
    }))
  )
  if (added === undefined) return plan
  const paths = slugs.map((slug) => `/${slug}`)
  const listed: readonly AppPart[] = tables.map((table, index) => ({
    kind: 'page',
    name: table.display,
    showMe: paths[index] ?? '/',
  }))
  return {
    ...plan,
    content: added.text,
    changed: [...plan.changed, ...listed],
    summary: `${plan.summary} ${paths.length === 1 ? 'Its list page' : 'Their list pages'}: ${listWords(paths)}.${added.menu}${added.words}`,
    showMe: paths[0],
  }
}
