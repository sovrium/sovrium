/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A page decode rule for `file-upload`: no camera hint.
 *
 * The page `file-upload` component draws its own picker and takes no
 * `capture`; the camera hint belongs on the attachment field of a form. A
 * `capture` written on the component itself is refused by its strict keys, and
 * {@link fileUploadCaptureKeyHint} gives that refusal its pointer; one written
 * in its open `props` would reach the HTML untouched, so it is refused here,
 * with the same pointer.
 *
 * Called from `collectPageBindingViolations` and from nowhere else, and shares
 * its contract: pure, no I/O, human-readable messages, empty when the page is
 * well-formed.
 *
 * @see ./page-binding-validation.ts — the caller, and the other families
 */

const POINTER =
  'the page `file-upload` component takes no camera hint; declare `capture` on the attachment field of a form instead, `forms[].fields[].capture`'

/** The pointer the strict-key refusal of `capture` on a `file-upload` carries. */
export const fileUploadCaptureKeyHint = (
  discriminant: string | undefined,
  key: string
): string | undefined =>
  discriminant === 'file-upload' && key === 'capture'
    ? `\`capture\` is not a \`file-upload\` option: ${POINTER}.`
    : undefined

/** One refusal per `file-upload` whose `props` carry `capture`. */
export function fileUploadCaptureViolations(
  nodes: readonly Readonly<Record<string, unknown>>[],
  label: string
): readonly string[] {
  return nodes
    .filter((node) => {
      const { props } = node
      return (
        node['type'] === 'file-upload' &&
        props !== null &&
        typeof props === 'object' &&
        Object.hasOwn(props, 'capture')
      )
    })
    .map(() => `${label} declares a file-upload with \`capture\` in its props: ${POINTER}`)
}
