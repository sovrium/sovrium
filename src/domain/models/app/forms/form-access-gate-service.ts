/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The two gates a form adds on top of `require`: the visitor's country
 * (`access.countries`) and a role's access that ends on a date
 * (`access.expires`). Pure decisions; the request supplies the country and
 * the moment.
 */

/**
 * The codes a country rule accepts: the 249 officially assigned ISO 3166-1
 * alpha-2 codes, and `XK`, the user-assigned code the country databases give
 * Kosovo (they return no other). `UK` and `EU` are not among them.
 */
export const ASSIGNED_COUNTRY_CODES: ReadonlySet<string> = new Set(
  [
    'XK',
    'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ',
    'BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS',
    'BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN',
    'CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE',
    'EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF',
    'GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM',
    'HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM',
    'JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC',
    'LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK',
    'ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA',
    'NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG',
    'PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW',
    'SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS',
    'ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO',
    'TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI',
    'VN VU WF WS YE YT ZA ZM ZW',
  ].flatMap((row) => row.split(' '))
)

/** A form's country rule as this decision reads it. */
export interface CountryRule {
  readonly block?: readonly string[] | undefined
  readonly allow?: readonly string[] | undefined
}

/**
 * Whether a visitor whose address is placed in `country` (`undefined` for an
 * address in no country) passes `rule`: a block list admits every country it
 * does not name, an address in no country included; an allow list admits only
 * the countries it names.
 */
export const countryAdmits = (rule: CountryRule, country: string | undefined): boolean => {
  if (rule.allow !== undefined) return country !== undefined && rule.allow.includes(country)
  if (rule.block !== undefined) return country === undefined || !rule.block.includes(country)
  return false
}

/** One role's expiry as written: a date (from 00:00 UTC that day) or an instant with its offset. */
export interface RoleExpiry {
  readonly role: string
  readonly on: string
}

/** Whether the `YYYY-MM-DD` a value opens with names a day the calendar has (not the 31st of February). */
const namesARealDay = (on: string): boolean => {
  const day = /^(\d{4})-(\d{2})-(\d{2})/.exec(on)
  if (day === null) return true
  const [, year, month, date] = day.map(Number)
  const parsed = new Date(Date.UTC(year ?? 0, (month ?? 0) - 1, date ?? 0))
  return parsed.getUTCMonth() === (month ?? 0) - 1 && parsed.getUTCDate() === date
}

/** The instant an expiry takes effect, in milliseconds; `NaN` for a value that names no moment. */
export const expiryInstant = (on: string): number => {
  if (!namesARealDay(on)) return Number.NaN
  return /^\d{4}-\d{2}-\d{2}$/.test(on) ? Date.parse(`${on}T00:00:00Z`) : Date.parse(on)
}

/**
 * Whether an account holding `roles` is still admitted by a role list
 * `require` at `now`: at least one of her roles of `require` has not expired.
 */
export const admittedBeforeExpiry = (
  require: readonly string[],
  expires: readonly RoleExpiry[],
  roles: readonly string[],
  now: number
): boolean =>
  roles
    .filter((role) => require.includes(role))
    .some((role) => {
      const expiry = expires.find((entry) => entry.role === role)
      return expiry === undefined || now < expiryInstant(expiry.on)
    })

/**
 * The visitor's country as the request can tell it: read from the operator's
 * database (`country` is `undefined` for an address it places in no country),
 * or `unavailable` while no database can be read, which every country rule
 * refuses.
 */
export type CountryReading =
  { readonly kind: 'unavailable' } | { readonly kind: 'read'; readonly country: string | undefined }

/** A form's `access` as the gate reads it. */
export interface GatedAccess {
  readonly require?: unknown
  readonly countries?: CountryRule | undefined
  readonly expires?: readonly RoleExpiry[] | undefined
}

/**
 * Whether a request passes a form's country rule and role expiry. A refused
 * request is answered as an unknown form; one that passes still meets every
 * other gate of the form (`require`, email domains, a shared password).
 *
 * `country` is read only when the form has a country rule; `account` is the
 * signed-in account's roles (`undefined` for a visitor with none, whom the
 * role gate judges), read only when the form has an expiry.
 */
export const formGateAdmits = (
  access: GatedAccess | undefined,
  request: {
    readonly country: () => CountryReading
    readonly account: readonly string[] | undefined
    readonly now: number
  }
): boolean => {
  if (access?.countries !== undefined) {
    const reading = request.country()
    if (reading.kind === 'unavailable' || !countryAdmits(access.countries, reading.country)) {
      return false
    }
  }
  const { expires, require } = access ?? {}
  if (expires === undefined || !Array.isArray(require) || request.account === undefined) return true
  const listed = require as readonly string[]
  // An account no role of `require` admits is the role gate's to refuse.
  if (!request.account.some((role) => listed.includes(role))) return true
  return admittedBeforeExpiry(listed, expires, request.account, request.now)
}
