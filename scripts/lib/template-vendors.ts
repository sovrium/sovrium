/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The vendors a template must not be named after, read from ONE explicit list:
 * `scripts/build/template-sources/vendors.yaml`.
 *
 * A template is named for the job it does (`crm`, `survey`), and may receive
 * data from several tools, so a vendor's name can no longer be read off the
 * template that replaces it. The list says the names instead, and says which
 * `sovrium import` tools each one covers.
 *
 * Readers: the template generator (`generate-templates.ts`), which refuses a
 * vendor in a gallery label; `Competitor Name Drift` (`check-competitor-names.ts`),
 * which holds slugs, names, titles, catalogue text and demo hosts, and fails when
 * an import tool is missing from the list; the coverage check
 * (`coverage-check.ts`) and the scaffold (`template-new.ts`); and
 * `template-names.ts`, which finds a template's directories by its vendors.
 */

import { escapeRegExp } from '@/domain/kernel/sanitize/escape-regexp'

/** The list, repo-relative. */
export const TEMPLATE_VENDORS_FILE = 'scripts/build/template-sources/vendors.yaml'

/** One vendor of the list. */
export interface TemplateVendor {
  /** The name as its owner writes it. */
  readonly name: string
  /** The `sovrium import --from` tools that read this vendor's data; may be empty. */
  readonly importTools: readonly string[]
  /**
   * For a name that is also an everyday word (Make, Tally): the only forms that
   * mean the vendor in running prose. A slug, a title or a label is short
   * enough that the word itself is refused there.
   */
  readonly onlyAs?: readonly string[]
}

export interface TemplateVendorList {
  readonly vendors: readonly TemplateVendor[]
  /** Import tools that are file formats (`csv`), which no vendor owns. */
  readonly fileFormats: readonly string[]
}

/** A list that cannot be read as the shape above. */
export class TemplateVendorsError extends Error {
  override readonly name = 'TemplateVendorsError'
}

const refuse = (message: string): never => {
  throw new TemplateVendorsError(`${TEMPLATE_VENDORS_FILE}: ${message}`)
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const refuseUnknownKeys = (
  value: Readonly<Record<string, unknown>>,
  allowed: readonly string[],
  where: string
): void => {
  const extra = Object.keys(value).filter((key) => !allowed.includes(key))
  if (extra.length > 0) refuse(`${where} has unknown key(s): ${extra.join(', ')}.`)
}

const nonEmptyStrings = (value: unknown, where: string): readonly string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string' && item.trim() !== '')
    ? (value as readonly string[])
    : refuse(`${where} must be a list of non-empty strings.`)

const firstDuplicate = (values: readonly string[]): string | undefined =>
  values.find((value, index) => values.indexOf(value) !== index)

const parseVendor = (value: unknown, index: number): TemplateVendor => {
  const where = `vendors[${index}]`
  if (!isRecord(value)) return refuse(`${where} must be a mapping.`)
  refuseUnknownKeys(value, ['name', 'importTools', 'onlyAs'], where)
  const { name, importTools, onlyAs } = value
  if (typeof name !== 'string' || name.trim() === '') return refuse(`${where} has no name.`)
  const forms = onlyAs === undefined ? undefined : nonEmptyStrings(onlyAs, `${name}.onlyAs`)
  if (forms?.length === 0) return refuse(`${name}.onlyAs is empty: leave it out.`)
  return {
    name,
    importTools:
      importTools === undefined ? [] : nonEmptyStrings(importTools, `${name}.importTools`),
    ...(forms === undefined ? {} : { onlyAs: forms }),
  }
}

/** Decode the list's YAML text. Throws {@link TemplateVendorsError}. */
export const parseTemplateVendors = (text: string): TemplateVendorList => {
  const raw: unknown = Bun.YAML.parse(text)
  if (!isRecord(raw)) return refuse('must be a mapping.')
  refuseUnknownKeys(raw, ['vendors', 'fileFormats'], 'the list')
  if (!Array.isArray(raw['vendors']) || raw['vendors'].length === 0) {
    return refuse('vendors must be a non-empty list.')
  }
  const vendors = raw['vendors'].map(parseVendor)
  const fileFormats = nonEmptyStrings(raw['fileFormats'] ?? [], 'fileFormats')
  const twice =
    firstDuplicate(vendors.map((vendor) => vendorSlug(vendor.name))) ??
    firstDuplicate([...vendors.flatMap((vendor) => vendor.importTools), ...fileFormats])
  if (twice !== undefined) return refuse(`${twice} is listed twice.`)
  return { vendors, fileFormats }
}

/** A vendor's name as a slug would carry it: `Google Sheets` → `google-sheets`. */
export const vendorSlug = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

/** The vendor a slug names as a whole hyphen-bounded part, or `undefined`. */
export const vendorInSlug = (
  slug: string,
  vendors: readonly TemplateVendor[]
): string | undefined =>
  vendors.find((vendor) => `-${vendorSlug(slug)}-`.includes(`-${vendorSlug(vendor.name)}-`))?.name

/**
 * The vendor a short text (a title, a label) names, or `undefined`: a whole,
 * case-sensitive word, so `Notion` is one and the everyday `notion` is not.
 */
export const vendorInText = (
  text: string,
  vendors: readonly TemplateVendor[]
): string | undefined =>
  vendors.find((vendor) =>
    new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(vendor.name)}(?![\\p{L}\\p{N}])`, 'u').test(text)
  )?.name

/**
 * The vendor a sentence names, or `undefined`. A vendor whose name is an everyday word
 * counts only in its {@link TemplateVendor.onlyAs} forms, in any case, so "Make a copy"
 * passes; that leaves the bare name to a reader.
 */
export const vendorInSentence = (
  text: string,
  vendors: readonly TemplateVendor[]
): string | undefined =>
  vendors.find(({ name, onlyAs }) =>
    onlyAs === undefined
      ? vendorInText(text, [{ name, importTools: [] }]) !== undefined
      : onlyAs.some((form) =>
          new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(form)}(?![\\p{L}\\p{N}])`, 'iu').test(text)
        )
  )?.name

export interface ImportToolCoverage {
  /** Tools `sovrium import` reads that the list does not place. */
  readonly unlisted: readonly string[]
  /** Tools the list places that `sovrium import` does not read. */
  readonly unknown: readonly string[]
}

/** Compare the list with the tools `sovrium import` reads. */
export const importToolCoverage = (
  list: TemplateVendorList,
  importTools: readonly string[]
): ImportToolCoverage => {
  const placed = [...list.vendors.flatMap((vendor) => vendor.importTools), ...list.fileFormats]
  return {
    unlisted: importTools.filter((tool) => !placed.includes(tool)),
    unknown: placed.filter((tool) => !importTools.includes(tool)),
  }
}
