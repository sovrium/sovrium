/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  PDFName,
  PDFNumber,
  PDFOptionList,
  PDFRadioGroup,
  PDFTextField,
  StandardFonts,
  degrees,
} from '@cantoo/pdf-lib'
import { expect } from '@playwright/test'
import { getDocumentProxy, getResolvedPDFJS } from 'unpdf'
import {
  RUN_FOLLOW_TIMEOUT_MS,
  followRunToEnd,
  parsedStepOutput,
  respondWithStepOutput,
  runIdOfAnswer,
} from './automations'
import { makeTestPdf } from './documents'
import { makeTestPng } from './image'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext, APIResponse } from '@playwright/test'

/**
 * Inputs and oracles for the `pdf/split`, `pages`, `watermark`, `stamp`,
 * `fillForm`, `inspect` and `fromImages` specs.
 *
 * Inputs are built with `@cantoo/pdf-lib` (forms, encryption, rotation and
 * metadata are beyond the hand-written `makeTestPdf`). Oracles read the
 * OUTPUT with pdf.js through `unpdf` — text and where it sits, rotation,
 * metadata, image placements — and the form's values through pdf-lib's
 * parser, because pdf.js reports only the first choice of a multiple-choice
 * list.
 */

/** A4 and US Letter, in points. */
export const A4 = { width: 595.28, height: 841.89 } as const
export const LETTER = { width: 612, height: 792 } as const

// ─── Apps ──────────────────────────────────────────────────────────────────

/** One `pdf/*` step: its name, operator and props. */
export interface PdfStep {
  readonly name: string
  readonly operator: string
  readonly props: Readonly<Record<string, unknown>>
}

/**
 * An app with a `library` bucket and one webhook automation per entry, each
 * running its `pdf/*` step and answering with that step's output.
 */
export const pdfApp = (automations: Readonly<Record<string, PdfStep>>): AppEncoded =>
  ({
    name: 'pdf-tools-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [{ name: 'library' }],
    automations: Object.entries(automations).map(([name, step]) => ({
      name,
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        { name: step.name, type: 'pdf', operator: step.operator, props: step.props },
        respondWithStepOutput(`{{steps.${step.name}}}`),
      ],
    })),
  }) as AppEncoded

/** Upload a file into the `library` bucket and return its key. */
export const uploadToLibrary = async (
  request: APIRequestContext,
  name: string,
  bytes: Buffer,
  mimeType = 'application/pdf'
): Promise<string> => {
  const upload = await request.post('/api/buckets/library/files', {
    multipart: { file: { name, mimeType, buffer: bytes } },
  })
  expect(upload.status()).toBe(201)
  return (await upload.json()).key
}

/**
 * The step output `{{steps.<name>}}` renders, rebuilt from the output the run
 * recorded for that step: its keys with the engine's `result` alias beside
 * them (an output with its own `result` key is unchanged). The step's
 * metadata (`durationMs`, `status`), which the rendered view also carries
 * under the output, is left out.
 */
const renderedStepOutput = (output: unknown): Record<string, unknown> => {
  const own = (parsedStepOutput(output) ?? {}) as Record<string, unknown>
  return 'result' in own ? own : { ...own, result: own }
}

/**
 * Run a webhook automation of {@link pdfApp} and return the step output it
 * answers with. A run that outlasts the server's answer budget is answered
 * `202` while it is still going, and the `webhook/response` body is then
 * never sent: the run is followed to its end ({@link followRunToEnd}), must
 * have completed, as a `200` says, and its `pdf` step's recorded output
 * stands in for the answer.
 */
export const runPdfStep = async (
  request: APIRequestContext,
  automation: string,
  data: Readonly<Record<string, unknown>>
): Promise<Record<string, unknown>> => {
  const deadline = Date.now() + RUN_FOLLOW_TIMEOUT_MS
  const response = await request.post(`/api/automations/${automation}/webhook`, {
    data,
    timeout: RUN_FOLLOW_TIMEOUT_MS,
  })
  if (response.status() !== 202) {
    expect(response.status()).toBe(200)
    return (await response.json()).output
  }
  const runId = runIdOfAnswer(await response.json())
  expect(runId, `the webhook of "${automation}" answered 202 with no run id`).toBeTruthy()
  const run = await followRunToEnd(request, String(runId), { deadline, startedBy: automation })
  expect(run.status, `run ${String(runId)} of "${automation}": ${run.error}`).toBe('completed')
  const step = run.steps.find((s) => s.name !== respondWithStepOutput('').name)
  return renderedStepOutput(step?.output)
}

/**
 * Assert that a run failed at `step`, and return the run's error message. A
 * failed run answers `500` with its id; one that outlasted the server's answer
 * budget answers `202` while still going, and is followed to its end
 * ({@link followRunToEnd}) before it is asserted to have failed.
 */
export const expectFailedStep = async (
  request: APIRequestContext,
  response: APIResponse,
  step: string
): Promise<string> => {
  if (response.status() !== 202) expect(response.status()).toBe(500)
  const runId = runIdOfAnswer(await response.json())
  expect(runId, `the webhook answered ${String(response.status())} with no run id`).toBeTruthy()
  const run = await followRunToEnd(request, String(runId))
  if (response.status() === 202) expect(run.status, `run ${String(runId)}`).toBe('failed')
  expect(run.steps.find((s) => s.name === step)?.status).toBe('failed')
  return run.error
}

// ─── Inputs ────────────────────────────────────────────────────────────────

export interface PdfPageSpec {
  readonly text: string
  readonly size?: { readonly width: number; readonly height: number }
  /** Rotation the page already carries, clockwise. */
  readonly rotation?: 0 | 90 | 180 | 270
}

export interface PdfMetadataSpec {
  readonly title?: string
  readonly author?: string
  readonly subject?: string
  readonly keywords?: readonly string[]
}

/** A PDF whose pages can differ in size and rotation, with metadata. */
export const makePdf = async (
  pages: readonly PdfPageSpec[],
  metadata: PdfMetadataSpec = {}
): Promise<Buffer> => {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (const spec of pages) {
    const size = spec.size ?? A4
    const page = doc.addPage([size.width, size.height])
    page.drawText(spec.text, { x: 72, y: size.height - 96, size: 24, font })
    if (spec.rotation) page.setRotation(degrees(spec.rotation))
  }
  if (metadata.title) doc.setTitle(metadata.title)
  if (metadata.author) doc.setAuthor(metadata.author)
  if (metadata.subject) doc.setSubject(metadata.subject)
  if (metadata.keywords) doc.setKeywords([...metadata.keywords])
  return Buffer.from(await doc.save())
}

/** A password-protected PDF (AES-256): it opens only with `open-sesame`. */
export const makeEncryptedPdf = async (pageTexts: readonly string[]): Promise<Buffer> => {
  const doc = await PDFDocument.load(makeTestPdf(pageTexts))
  doc.encrypt({ userPassword: 'open-sesame', ownerPassword: 'owner-secret' })
  return Buffer.from(await doc.save())
}

/** The choices the onboarding form offers. */
export const ONBOARDING_PLANS = ['Starter', 'Pro', 'Enterprise'] as const
export const ONBOARDING_BILLING = ['monthly', 'yearly'] as const
export const ONBOARDING_MODULES = ['CRM', 'Invoicing', 'Payroll'] as const

/**
 * A one-page onboarding form with one field of each kind a client form uses:
 * `client_name` and `seats` (text), `accepts_terms` (checkbox), `plan`
 * (dropdown), `billing` (radio group) and `modules` (multiple-choice list).
 * `prefilled` sets `client_name` before the spec fills anything.
 */
export const makeOnboardingForm = async (
  options: { readonly prefilled?: string } = {}
): Promise<Buffer> => {
  const doc = await PDFDocument.create()
  const page = doc.addPage([A4.width, A4.height])
  const font = await doc.embedFont(StandardFonts.Helvetica)
  page.drawText('Client onboarding', { x: 72, y: 780, size: 20, font })
  const form = doc.getForm()
  const name = form.createTextField('client_name')
  name.addToPage(page, { x: 72, y: 700, width: 240, height: 22 })
  if (options.prefilled) name.setText(options.prefilled)
  form.createTextField('seats').addToPage(page, { x: 72, y: 660, width: 80, height: 22 })
  form.createCheckBox('accepts_terms').addToPage(page, { x: 72, y: 620, width: 14, height: 14 })
  const plan = form.createDropdown('plan')
  plan.addOptions([...ONBOARDING_PLANS])
  plan.addToPage(page, { x: 72, y: 570, width: 140, height: 22 })
  const billing = form.createRadioGroup('billing')
  billing.addOptionToPage('monthly', page, { x: 72, y: 530, width: 14, height: 14 })
  billing.addOptionToPage('yearly', page, { x: 120, y: 530, width: 14, height: 14 })
  const modules = form.createOptionList('modules')
  modules.addOptions([...ONBOARDING_MODULES])
  modules.enableMultiselect()
  modules.addToPage(page, { x: 72, y: 420, width: 140, height: 70 })
  return Buffer.from(await doc.save())
}

/** A JPEG of `width` × `height` pixels. */
export const makeTestJpeg = async (width: number, height: number): Promise<Buffer> =>
  Buffer.from(await new Bun.Image(makeTestPng(width, height)).jpeg({}).bytes())

/** A WebP of `width` × `height` pixels. */
export const makeTestWebp = async (width: number, height: number): Promise<Buffer> =>
  Buffer.from(await new Bun.Image(makeTestPng(width, height)).webp({}).bytes())

// ─── Oracles ───────────────────────────────────────────────────────────────

export interface PlacedText {
  readonly str: string
  /** Baseline origin, in points from the page's BOTTOM-left corner (PDF space). */
  readonly x: number
  readonly y: number
  /** Degrees counter-clockwise. */
  readonly angle: number
  readonly fontSize: number
  /** Length of the run along its baseline, in points. */
  readonly width: number
}

/**
 * The centre of a run of text — mid-way along its baseline, lifted by a third
 * of its size towards the top of its letters — whatever its angle. A mark
 * "centred on the page" is asserted against this point.
 */
export const textCentre = (text: PlacedText): { readonly x: number; readonly y: number } => {
  const radians = (text.angle * Math.PI) / 180
  const along = text.width / 2
  const up = text.fontSize / 3
  return {
    x: text.x + Math.cos(radians) * along - Math.sin(radians) * up,
    y: text.y + Math.sin(radians) * along + Math.cos(radians) * up,
  }
}

export interface PlacedImage {
  /** Bottom-left corner and size of the drawn image, in points (PDF space). */
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface PdfDetails {
  readonly pageCount: number
  readonly pageSizes: readonly { readonly width: number; readonly height: number }[]
  /** Each page's rotation, clockwise. */
  readonly rotations: readonly number[]
  /** Every non-blank run of text on each page, with where and how it is drawn. */
  readonly texts: readonly (readonly PlacedText[])[]
  /** Every image drawn on each page, with its placement. */
  readonly images: readonly (readonly PlacedImage[])[]
  /** The fill opacities (`/ca`) the page's graphics states declare. */
  readonly opacities: readonly (readonly number[])[]
  /** The document information, as pdf.js reads it. */
  readonly info: Readonly<Record<string, unknown>>
  /** How many form fields pdf.js finds (0 once a form is flattened). */
  readonly formFieldCount: number
}

type Matrix = readonly [number, number, number, number, number, number]

const multiply = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
]

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]

/** Images drawn on a page, read off its operator list. */
const imagePlacements = async (
  page: Awaited<ReturnType<Awaited<ReturnType<typeof getDocumentProxy>>['getPage']>>
): Promise<readonly PlacedImage[]> => {
  const { OPS } = await getResolvedPDFJS()
  const { fnArray, argsArray } = await page.getOperatorList()
  const placed: PlacedImage[] = []
  const stack: Matrix[] = []
  let ctm: Matrix = IDENTITY
  fnArray.forEach((fn: number, i: number) => {
    switch (fn) {
      case OPS.save:
        stack.push(ctm)
        break
      case OPS.restore:
        ctm = stack.pop() ?? IDENTITY
        break
      case OPS.transform:
        ctm = multiply(ctm, argsArray[i] as Matrix)
        break
      case OPS.paintImageXObject:
      case OPS.paintInlineImageXObject:
        placed.push({ x: ctm[4], y: ctm[5], width: ctm[0], height: ctm[3] })
        break
      default:
        break
    }
  })
  return placed
}

/** Fill opacities declared by a page's ExtGState resources. */
const pageOpacities = (doc: PDFDocument, index: number): readonly number[] => {
  const states = doc.getPage(index).node.Resources()?.lookupMaybe(PDFName.of('ExtGState'), PDFDict)
  if (!states) return []
  return states
    .values()
    .map((state) =>
      doc.context.lookupMaybe(state, PDFDict)?.lookupMaybe(PDFName.of('ca'), PDFNumber)
    )
    .filter((ca): ca is PDFNumber => ca !== undefined)
    .map((ca) => ca.asNumber())
}

/**
 * How many fields a form holds, from the `Map` pdf.js answers (`null` without a
 * form). It lists a group beside its fields (`client` beside `client.name`), so
 * a name that is the start of another one is not counted.
 */
const countFormFields = (fields: ReadonlyMap<string, unknown> | null): number => {
  const names = [...(fields?.keys() ?? [])]
  return names.filter((name) => !names.some((other) => other.startsWith(`${name}.`))).length
}

/** Read what a stored PDF really contains, page by page. */
export const readPdfDetails = async (bytes: Uint8Array): Promise<PdfDetails> => {
  const document = await getDocumentProxy(new Uint8Array(bytes))
  const parsed = await PDFDocument.load(bytes, { ignoreEncryption: true })
  const numbers = Array.from({ length: document.numPages }, (_, i) => i + 1)
  const pages = await Promise.all(numbers.map((n) => document.getPage(n)))
  const texts = await Promise.all(
    pages.map(async (page) =>
      (await page.getTextContent()).items
        .filter(
          (item): item is typeof item & { str: string; transform: number[]; width: number } =>
            'str' in item && item.str.trim() !== ''
        )
        .map((item) => {
          const [a = 0, b = 0, , , e = 0, f = 0] = item.transform
          return {
            str: item.str,
            x: e,
            y: f,
            angle: Math.round((Math.atan2(b, a) * 180) / Math.PI),
            fontSize: Math.round(Math.hypot(a, b) * 10) / 10,
            width: item.width,
          }
        })
    )
  )
  return {
    pageCount: document.numPages,
    pageSizes: pages.map((page) => {
      const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = page.view
      return { width: x1 - x0, height: y1 - y0 }
    }),
    rotations: pages.map((page) => page.rotate),
    texts,
    images: await Promise.all(pages.map(imagePlacements)),
    opacities: numbers.map((n) => pageOpacities(parsed, n - 1)),
    info: ((await document.getMetadata()).info ?? {}) as Record<string, unknown>,
    formFieldCount: countFormFields(await document.getFieldObjects()),
  }
}

/** The text of every page, one string per page, whitespace collapsed. */
export const pageTextsOf = (details: PdfDetails): readonly string[] =>
  details.texts.map((page) =>
    page
      .map((item) => item.str)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
  )

export type FormValue = string | boolean | readonly string[] | undefined

/** The value of every field of a PDF form, by field name. */
export const readFormValues = async (bytes: Uint8Array): Promise<Record<string, FormValue>> => {
  const form = (await PDFDocument.load(bytes)).getForm()
  return Object.fromEntries(
    form.getFields().map((field) => {
      const name = field.getName()
      if (field instanceof PDFTextField) return [name, field.getText()]
      if (field instanceof PDFCheckBox) return [name, field.isChecked()]
      if (field instanceof PDFRadioGroup) return [name, field.getSelected()]
      if (field instanceof PDFDropdown) return [name, field.getSelected()]
      if (field instanceof PDFOptionList) return [name, field.getSelected()]
      return [name, undefined]
    })
  )
}
