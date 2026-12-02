/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isLoopbackHostname } from '@/domain/kernel/url/loopback-host'
import { isPrivateOutboundHost } from '@/domain/kernel/url/outbound-host-class'
import { isOpenToEveryone, toPermissionValue } from './auth/permission-evaluation'
import { requirementCovers, twoFactorRequirementOf } from './auth/two-factor-requirement-service'

/**
 * The advisors `sovrium advise` runs over a decoded configuration: what is
 * risky (security), what is slow (performance, see `advise-performance-service`)
 * and what makes a form hard to answer (forms).
 *
 * Every rule is a pure function of what is written: nothing is resolved, sent
 * or read from the network, and no finding carries a value it found. A finding
 * names WHERE a secret sits, never the secret.
 */

export type AdviseCategory = 'security' | 'performance' | 'forms'
export type AdviseSeverity = 'high' | 'medium' | 'low'

/** One thing to change, located in the configuration. */
export interface AdviseFinding {
  readonly rule: string
  readonly category: AdviseCategory
  readonly severity: AdviseSeverity
  /** Dotted by name: `tables.orders.permissions.create`, `automations.stripe-events.trigger.auth.token`. */
  readonly path: string
  readonly message: string
  readonly fix: string
}

/** The operator settings the rules read, never the whole environment. */
export interface AdviseEnvironment {
  readonly baseUrl?: string | undefined
}

/** The parts of a configuration the rules read; a decoded `App` is one. */
export interface AdvisedApp {
  readonly auth?: unknown
  readonly tables?: readonly unknown[] | undefined
  readonly forms?: readonly unknown[] | undefined
  readonly connections?: readonly unknown[] | undefined
  /** The declared environment variables: their `default` may be written as a literal. */
  readonly env?: readonly unknown[] | undefined
}

type Entry = Readonly<Record<string, unknown>>

/** The value as an object, or `undefined` when it is not one. */
export const asEntry = (value: unknown): Entry | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Entry)
    : undefined

/** The entries of a list that are objects. */
export const entriesOf = (list: readonly unknown[] | undefined): readonly Entry[] =>
  (list ?? []).flatMap((item) => {
    const entry = asEntry(item)
    return entry === undefined ? [] : [entry]
  })

/** How an element of a list is named in a path: its `name`, else its `id`, else its position. */
const labelOf = (entry: Entry | undefined, index: number): string => {
  const name = entry?.['name']
  if (typeof name === 'string' && name !== '') return name
  const id = entry?.['id']
  return typeof id === 'string' || typeof id === 'number' ? String(id) : String(index)
}

const finding = (fields: AdviseFinding): AdviseFinding => fields

// --- Tables -----------------------------------------------------------------

const WRITE_OPERATIONS = ['create', 'update', 'delete'] as const

const tableFindings = (table: Entry, index: number): readonly AdviseFinding[] => {
  const name = labelOf(table, index)
  const permissions = asEntry(table['permissions'])
  if (permissions === undefined) return []
  const openTo = (operation: string): boolean =>
    isOpenToEveryone(toPermissionValue(permissions[operation]))
  const writes = WRITE_OPERATIONS.filter(openTo).map((operation) =>
    finding({
      rule: 'public-table-write',
      category: 'security',
      severity: 'high',
      path: `tables.${name}.permissions.${operation}`,
      message: `Any visitor, signed in or not, may ${operation} records in the table "${name}".`,
      fix: `Set permissions.${operation} to 'authenticated' or to a list of roles.`,
    })
  )
  const read = openTo('read')
    ? [
        finding({
          rule: 'public-table-read',
          category: 'security',
          severity: 'medium',
          path: `tables.${name}.permissions.read`,
          message: `Any visitor, signed in or not, may read every record of the table "${name}".`,
          fix: "Keep it only for data meant to be public; otherwise set permissions.read to 'authenticated' or to a list of roles.",
        }),
      ]
    : []
  return [...writes, ...read]
}

// --- Literal secrets --------------------------------------------------------

/** The properties whose string value is a credential. `key` counts only on an API-key entry. */
const SECRET_PROPERTIES: ReadonlySet<string> = new Set([
  'token',
  'secret',
  'password',
  'apiKey',
  'clientSecret',
])

/** Whether a written value is a reference resolved at run time rather than the value itself. */
const isReference = (value: string): boolean => value.includes('$env.') || value.includes('{{')

/** Whether a string is a URL that carries a password. */
const urlCarriesPassword = (value: string): boolean => {
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return false
  try {
    return new URL(value).password !== ''
  } catch {
    return false
  }
}

const isSecretProperty = (property: string, parent: Entry): boolean => {
  if (SECRET_PROPERTIES.has(property)) return true
  const { type } = parent
  return property === 'key' && typeof type === 'string' && /key/i.test(type)
}

const literalSecretFinding = (path: string, inUrl: boolean): AdviseFinding =>
  finding({
    rule: 'literal-secret',
    category: 'security',
    severity: 'high',
    path,
    message: inUrl
      ? 'A password is written inside this address, so it travels with the configuration file.'
      : 'A credential is written as a literal value, so it travels with the configuration file.',
    fix: 'Move the value to an environment variable and write $env.NAME in its place.',
  })

/** Header names whose value is a credential. */
const CREDENTIAL_HEADERS: ReadonlySet<string> = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'x-api-key',
])

/** Whether a header of this name carries a credential: a known one, or one whose name says so. */
const isCredentialHeader = (name: string): boolean => {
  const lowered = name.toLowerCase()
  return CREDENTIAL_HEADERS.has(lowered) || /token|secret|key/.test(lowered)
}

/** Strings shaped like a known credential, wherever they are written. */
const KNOWN_CREDENTIAL_SHAPES: readonly RegExp[] = [
  /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{8,}/,
  /\bwhsec_[A-Za-z0-9+/=]{8,}/,
  /\bghp_[A-Za-z0-9]{20,}/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\bglpat-[A-Za-z0-9_-]{16,}/,
  /\bxox[bp]-[A-Za-z0-9-]{10,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
]

/** Whether `value` holds a string shaped like a known credential. */
const isShapedLikeCredential = (value: string): boolean =>
  KNOWN_CREDENTIAL_SHAPES.some((shape) => shape.test(value))

/** Whether a string written at `property` of `parent` (itself at `parentProperty`) is a literal credential. */
const isLiteralCredential = (
  property: string,
  parent: Entry,
  parentProperty: string | undefined,
  value: string
): boolean =>
  isSecretProperty(property, parent) ||
  (parentProperty === 'headers' && isCredentialHeader(property)) ||
  isShapedLikeCredential(value)

/** The literal secrets below `value`, each located; the `env` declarations are judged apart. */
const secretsBelow = (
  value: unknown,
  path: string,
  parentProperty?: string
): readonly AdviseFinding[] => {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) =>
      secretsBelow(item, `${path}.${labelOf(asEntry(item), index)}`, parentProperty)
    )
  }
  const entry = asEntry(value)
  if (entry === undefined) return []
  return Object.entries(entry).flatMap(([property, child]) => {
    const childPath = path === '' ? property : `${path}.${property}`
    if (path === '' && property === 'env') return []
    if (typeof child !== 'string') return secretsBelow(child, childPath, property)
    if (child === '' || isReference(child)) return []
    if (isLiteralCredential(property, entry, parentProperty, child)) {
      return [literalSecretFinding(childPath, false)]
    }
    return urlCarriesPassword(child) ? [literalSecretFinding(childPath, true)] : []
  })
}

/** Whether an environment variable's name says it holds a secret. */
const isSecretVariableName = (key: string): boolean =>
  /SECRET|PASSWORD|TOKEN/.test(key.toUpperCase()) || key.toUpperCase().endsWith('_KEY')

/** A `default` written for a secret variable of the top-level `env` list, or one shaped like a key. */
const envDefaultSecrets = (app: AdvisedApp): readonly AdviseFinding[] =>
  entriesOf(app.env).flatMap((variable, index) => {
    const key = typeof variable['key'] === 'string' ? variable['key'] : String(index)
    const value = variable['default']
    if (typeof value !== 'string' || value === '' || isReference(value)) return []
    return isSecretVariableName(key) || isShapedLikeCredential(value)
      ? [literalSecretFinding(`env.${key}.default`, false)]
      : []
  })

// --- BASE_URL ---------------------------------------------------------------

const baseUrlFindings = (environment: AdviseEnvironment): readonly AdviseFinding[] => {
  const raw = environment.baseUrl?.trim()
  if (raw === undefined || raw === '' || !raw.toLowerCase().startsWith('http://')) return []
  const host = (() => {
    try {
      return new URL(raw).hostname
    } catch {
      return undefined
    }
  })()
  if (host === undefined || isLoopbackHostname(host)) return []
  return [
    finding({
      rule: 'insecure-base-url',
      category: 'security',
      severity: 'high',
      path: 'BASE_URL',
      message:
        'BASE_URL is an http:// address on a host other than this machine, so sign-in cookies and every page travel unencrypted.',
      fix: 'Serve the app over https and set BASE_URL to its https:// address.',
    }),
  ]
}

// --- Forms ------------------------------------------------------------------

/** The kinds of form entry that ask nothing: a section heading, a computed value, a picture. */
const NON_QUESTION_KINDS: ReadonlySet<string> = new Set(['section', 'calculation', 'media'])

const questionsOf = (form: Entry): readonly Entry[] =>
  entriesOf(Array.isArray(form['fields']) ? form['fields'] : []).filter(
    (field) => !NON_QUESTION_KINDS.has(String(field['kind']))
  )

/** More required questions than this make a form a chore to answer. */
export const MAX_REQUIRED_QUESTIONS = 10
/** More questions than this on one page, with no steps, make a form a wall. */
export const MAX_SINGLE_PAGE_QUESTIONS = 20

const lengthFindings = (form: Entry, name: string): readonly AdviseFinding[] => {
  const questions = questionsOf(form)
  const required = questions.filter((question) => question['required'] === true).length
  const tooManyRequired =
    required > MAX_REQUIRED_QUESTIONS
      ? [
          finding({
            rule: 'form-many-required-questions',
            category: 'forms',
            severity: 'low',
            path: `forms.${name}`,
            message: `The form "${name}" asks ${required} required questions; respondents leave long forms before the end.`,
            fix: `Keep ${MAX_REQUIRED_QUESTIONS} or fewer questions required, and make the rest optional.`,
          }),
        ]
      : []
  const { steps } = form
  const hasSteps = Array.isArray(steps) && steps.length > 0
  const tooLong =
    questions.length > MAX_SINGLE_PAGE_QUESTIONS && !hasSteps
      ? [
          finding({
            rule: 'form-long-single-page',
            category: 'forms',
            severity: 'low',
            path: `forms.${name}`,
            message: `The form "${name}" shows ${questions.length} questions on one page.`,
            fix: 'Split the questions into steps.',
          }),
        ]
      : []
  return [...tooManyRequired, ...tooLong]
}

const formFindings = (form: Entry, index: number): readonly AdviseFinding[] => {
  const name = labelOf(form, index)
  return lengthFindings(form, name)
}

// --- Connections --------------------------------------------------------------

/** Whether a host, as written, names this machine or a private network. Nothing is resolved. */
export const isPrivateHostAsWritten = (host: string): boolean => {
  const lowered = host.trim().toLowerCase().replace(/\.$/, '')
  if (lowered === '' || isReference(lowered)) return false
  return (
    isPrivateOutboundHost(lowered) || lowered.endsWith('.local') || lowered.endsWith('.internal')
  )
}

/** The hosts a connection writes: its `baseUrl`'s host and every `host` property below it. */
const hostsOf = (value: unknown, path: string): readonly { path: string; host: string }[] => {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => hostsOf(item, `${path}.${labelOf(asEntry(item), index)}`))
  }
  const entry = asEntry(value)
  if (entry === undefined) return []
  return Object.entries(entry).flatMap(([property, child]) => {
    const childPath = `${path}.${property}`
    if (typeof child !== 'string') return hostsOf(child, childPath)
    if (property === 'host') return [{ path: childPath, host: child }]
    if (property !== 'baseUrl' || isReference(child)) return []
    try {
      return [{ path: childPath, host: new URL(child).hostname.replace(/^\[|\]$/g, '') }]
    } catch {
      return []
    }
  })
}

const connectionFindings = (connection: Entry, index: number): readonly AdviseFinding[] =>
  hostsOf(connection, `connections.${labelOf(connection, index)}`)
    .filter(({ host }) => isPrivateHostAsWritten(host))
    .map(({ path, host }) =>
      finding({
        rule: 'private-connection-host',
        category: 'security',
        severity: 'medium',
        path,
        message: `This connection points at ${host.trim()}, a private or local host: it works only where that host is reachable, and outbound requests to it are refused unless the operator allows it.`,
        fix: 'Point the connection at the public address of the service, or read the host from an environment variable set per deployment.',
      })
    )

// --- Two-factor ---------------------------------------------------------------

const twoFactorFindings = (app: AdvisedApp): readonly AdviseFinding[] => {
  const auth = asEntry(app.auth)
  if (auth === undefined) return []
  const requirement = twoFactorRequirementOf(auth)
  if (requirement !== undefined && requirementCovers(requirement, 'admin')) return []
  return [
    finding({
      rule: 'admin-without-two-factor',
      category: 'security',
      severity: 'medium',
      path: 'auth.twoFactor.required',
      message:
        'An account with the admin role can sign in with a password alone: two-factor authentication is not required of it.',
      fix: 'Declare auth.twoFactor.required, with roles including admin, so every admin enrols a second factor.',
    }),
  ]
}

// --- The report ---------------------------------------------------------------

const SEVERITY_RANK: Readonly<Record<AdviseSeverity, number>> = { high: 0, medium: 1, low: 2 }

/** Highest severity first; findings of one severity keep the order the rules gave them. */
export const sortFindings = (findings: readonly AdviseFinding[]): readonly AdviseFinding[] =>
  findings
    .map((item, position) => ({ item, position }))
    .toSorted(
      (left, right) =>
        SEVERITY_RANK[left.item.severity] - SEVERITY_RANK[right.item.severity] ||
        left.position - right.position
    )
    .map(({ item }) => item)

/** How many findings of each severity. */
export const summariseFindings = (
  findings: readonly AdviseFinding[]
): { readonly high: number; readonly medium: number; readonly low: number } => ({
  high: findings.filter((item) => item.severity === 'high').length,
  medium: findings.filter((item) => item.severity === 'medium').length,
  low: findings.filter((item) => item.severity === 'low').length,
})

/**
 * Every finding the configuration and the operator's settings give, the
 * security rules then the form tips. Performance needs the database: see
 * `advisePerformance`.
 */
export const adviseConfig = (
  app: AdvisedApp,
  environment: AdviseEnvironment
): readonly AdviseFinding[] => [
  ...entriesOf(app.tables).flatMap(tableFindings),
  ...secretsBelow(app, ''),
  ...envDefaultSecrets(app),
  ...baseUrlFindings(environment),
  ...entriesOf(app.forms).flatMap(formFindings),
  ...entriesOf(app.connections).flatMap(connectionFindings),
  ...twoFactorFindings(app),
]
