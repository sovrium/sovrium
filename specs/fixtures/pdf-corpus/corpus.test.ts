/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Holds each committed corpus file to the property its row claims, so a
 * regeneration that loses the defect (or a clean file that gains one) fails
 * here rather than turning an intake spec vacuous.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFStream, PDFString } from '@cantoo/pdf-lib'
import { describe, expect, test } from 'bun:test'
import {
  PDF_CORPUS,
  PDF_CORPUS_DIR,
  PDF_CORPUS_NAMES,
  pdfCorpus,
  type PdfCorpusName,
} from './corpus'
import { MAX_CORPUS_FILE_BYTES } from './generate'

const bytesOf = (name: PdfCorpusName): Uint8Array => new Uint8Array(readFileSync(pdfCorpus(name)))
const latin1 = (name: PdfCorpusName): string => Buffer.from(bytesOf(name)).toString('latin1')
const load = (name: PdfCorpusName) => PDFDocument.load(bytesOf(name), { updateMetadata: false })

const ACTIVE_KEYS = ['JS', 'JavaScript', 'OpenAction', 'AA', 'Launch']

/** Every parsed dictionary (including those inside object streams). */
const dictionaries = (doc: PDFDocument): PDFDict[] =>
  doc.context
    .enumerateIndirectObjects()
    .map(([, obj]) =>
      obj instanceof PDFDict ? obj : obj instanceof PDFStream ? obj.dict : undefined
    )
    .filter((d): d is PDFDict => d !== undefined)

const hasActiveContent = (doc: PDFDocument): boolean =>
  dictionaries(doc).some((d) => ACTIVE_KEYS.some((key) => d.has(PDFName.of(key))))

const hasSignature = (doc: PDFDocument): boolean =>
  dictionaries(doc).some(
    (d) => d.get(PDFName.of('Type')) === PDFName.of('Sig') || d.has(PDFName.of('ByteRange'))
  )

describe('PDF intake corpus', () => {
  test('every entry has its file, under the size cap, and the README names it', () => {
    const readme = readFileSync(join(PDF_CORPUS_DIR, 'README.md'), 'utf8')
    for (const name of PDF_CORPUS_NAMES) {
      expect(existsSync(pdfCorpus(name))).toBe(true)
      expect(bytesOf(name).length).toBeLessThan(MAX_CORPUS_FILE_BYTES)
      expect(latin1(name).startsWith('%PDF-')).toBe(true)
      expect(readme).toContain(`\`${name}.pdf\``)
      expect(readme).toContain(`| ${PDF_CORPUS[name].intake} |`)
    }
  })

  test('the two clean files parse, with no signature and no active content', async () => {
    for (const name of ['clean-chrome', 'clean-pdf-lib'] as const) {
      const doc = await load(name)
      expect(doc.getPageCount()).toBe(1)
      expect(hasSignature(doc)).toBe(false)
      expect(hasActiveContent(doc)).toBe(false)
      expect(doc.catalog.has(PDFName.of('OCProperties'))).toBe(false)
    }
    // A genuine browser print: Skia's writer and an embedded TrueType subset.
    expect(latin1('clean-chrome')).toContain('/Producer (Skia/PDF')
    expect(latin1('clean-chrome')).toContain('/FontFile2')
    // Its metadata names no moment and no browser version.
    expect(latin1('clean-chrome')).toContain('/CreationDate (D:20260101000000')
    expect(latin1('clean-chrome')).not.toMatch(/Skia\/PDF m\d/)
  })

  test('already-signed carries a filled /Sig with a /ByteRange covering the whole file', async () => {
    const doc = await load('already-signed')
    expect(hasSignature(doc)).toBe(true)
    const match = /\/ByteRange \[ 0 (\d+) (\d+) (\d+) \]/.exec(latin1('already-signed'))
    expect(match).not.toBeNull()
    const [, , start, length] = match!.map(Number)
    expect(start! + length!).toBe(bytesOf('already-signed').length)
  })

  test('empty-sig-field has an unsigned employee_sig signature field', async () => {
    const doc = await load('empty-sig-field')
    const fields = doc.catalog
      .getOrCreateAcroForm()
      .dict.lookup(PDFName.of('Fields'), PDFArray)
      .asArray()
      .map((ref) => doc.context.lookup(ref, PDFDict))
    expect(fields).toHaveLength(1)
    const field = fields[0]!
    expect(field.lookup(PDFName.of('T'), PDFString).decodeText()).toBe('employee_sig')
    expect(field.get(PDFName.of('FT'))).toBe(PDFName.of('Sig'))
    expect(field.has(PDFName.of('V'))).toBe(false)
    expect(hasSignature(doc)).toBe(false)
  })

  test('encrypted refuses to load without its password', async () => {
    await expect(load('encrypted')).rejects.toThrow()
    expect(latin1('encrypted')).toContain('/Encrypt')
  })

  test('openaction-js runs JavaScript on open', async () => {
    const doc = await load('openaction-js')
    const action = doc.catalog.lookup(PDFName.of('OpenAction'), PDFDict)
    expect(action.get(PDFName.of('S'))).toBe(PDFName.of('JavaScript'))
  })

  test('objstm-js hides its JavaScript action from a byte scan but not from a parse', async () => {
    expect(latin1('objstm-js')).not.toContain('JavaScript')
    expect(latin1('objstm-js')).toContain('/ObjStm')
    expect(hasActiveContent(await load('objstm-js'))).toBe(true)
  })

  test('shadow-attack declares two layers, one of them off by default', async () => {
    const doc = await load('shadow-attack')
    const props = doc.catalog.lookup(PDFName.of('OCProperties'), PDFDict)
    expect(props.lookup(PDFName.of('OCGs'), PDFArray).size()).toBe(2)
    const defaults = props.lookup(PDFName.of('D'), PDFDict)
    expect(defaults.lookup(PDFName.of('OFF'), PDFArray).size()).toBe(1)
  })

  test('truncated has no cross-reference table, trailer or %%EOF', () => {
    const text = latin1('truncated')
    expect(text).not.toContain('startxref')
    expect(text).not.toContain('trailer')
    expect(text).not.toContain('%%EOF')
  })
})
