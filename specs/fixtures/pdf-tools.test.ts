/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { PDFDocument } from '@cantoo/pdf-lib'
import { describe, expect, test } from 'bun:test'
import { makeOnboardingForm, makePdf, readPdfDetails } from './pdf-tools'

/** The onboarding form with its fields turned into page text. */
const flattened = async (): Promise<Uint8Array> => {
  const doc = await PDFDocument.load(await makeOnboardingForm({ prefilled: 'Acme SARL' }))
  doc.getForm().flatten()
  return doc.save()
}

/** A form of three fields, two of them in the group `client`. */
const groupedForm = async (): Promise<Uint8Array> => {
  const doc = await PDFDocument.create()
  const page = doc.addPage()
  const form = doc.getForm()
  form.createTextField('client.name').addToPage(page)
  form.createTextField('client.email').addToPage(page)
  form.createCheckBox('client_accepts').addToPage(page)
  return doc.save()
}

describe('readPdfDetails, formFieldCount', () => {
  test('counts one field of each kind', async () => {
    expect((await readPdfDetails(await makeOnboardingForm())).formFieldCount).toBe(6)
  })

  test('counts the fields of a group, not the group', async () => {
    expect((await readPdfDetails(await groupedForm())).formFieldCount).toBe(3)
  })

  test('is 0 once the form is flattened', async () => {
    expect((await readPdfDetails(await flattened())).formFieldCount).toBe(0)
  })

  test('is 0 for a document without a form', async () => {
    expect((await readPdfDetails(await makePdf([{ text: 'Invoice' }]))).formFieldCount).toBe(0)
  })
})
