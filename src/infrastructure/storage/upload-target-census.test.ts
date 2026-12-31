/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Storage upload census: every road that writes an object names its uploader
 * when a person is behind the write.
 *
 * `StorageService.upload` records `uploaded_by_id` from its `UploadTarget`.
 * That column is what account erasure deletes a person's objects by, and what
 * decides who may delete or replace an object in a bucket that declares no
 * `delete` / `upload` rule (`object-ownership-validation.ts`). A road that
 * passes a bare bucket name while a session exists writes an orphan: the
 * uploader's erasure leaves the bytes behind, and any member may overwrite
 * them. No road may do that.
 *
 * The census reads every `.upload(key, bytes, mime, target)` call in `src/`
 * (the storage adapters themselves excepted) and classifies its target:
 *
 *   - `attributed`  — an object literal carrying `uploadedById`, or a `target`
 *                     binding whose initializer or declared type carries it;
 *   - `bucket-only` — anything else: a road with nobody behind it.
 *
 * {@link REVIEWED} is the expected table. A new call site, or an attributed
 * one that loses its uploader, fails here; a `bucket-only` entry has to say
 * why no person is behind the write.
 */

import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, test } from 'bun:test'
import ts from 'typescript'

type TargetKind = 'attributed' | 'bucket-only'

/** file → the classification of each upload call in it, in source order, with a reason. */
const REVIEWED: Readonly<Record<string, readonly (readonly [TargetKind, string])[]>> = {
  'src/application/use-cases/buckets/upload-inline-attachments.ts': [
    ['attributed', 'inline attachment written as the record writer'],
  ],
  'src/application/use-cases/automations/action-handlers/file/support.ts': [
    ['bucket-only', 'an automation writes; no person is behind the run step'],
  ],
  'src/application/use-cases/automations/action-handlers/gated-file-operator.ts': [
    ['bucket-only', 'the create-only wrapper passes the step write target on, adding its mode'],
    ['bucket-only', 'the wrapper passes every other write target on untouched'],
  ],
  'src/application/use-cases/automations/inbound-email-attachments.ts': [
    [
      'attributed',
      'a received email attachment, create-only: no person is behind it, so no uploader, and the automation that received it is its generator',
    ],
  ],
  'src/application/use-cases/automations/action-handlers/instance.ts': [
    [
      'bucket-only',
      "`instance/backup` uploads a supervised app's archive; no person is behind the run step",
    ],
  ],
  'src/application/use-cases/tables/comment-attachment-programs.ts': [
    ['attributed', "a comment's file, in no bucket, as the comment's signed-in author"],
  ],
  'src/application/use-cases/buckets/bucket-file-programs.ts': [
    ['attributed', 'POST /api/buckets/:bucket/files as the signed-in uploader'],
  ],
  'src/application/use-cases/signatures/capture-form-signatures.ts': [
    [
      'attributed',
      'form signature image: create-only under a server-minted evidence key, PNG size- and dimension-capped, in the system bucket, as the submitter when signed in, nobody when anonymous',
    ],
  ],
  'src/application/use-cases/signatures/capture-signature.ts': [
    [
      'attributed',
      'signing route image: create-only under a server-minted evidence key, PNG size- and dimension-capped, in the bucket resolved from the field, as the signed-in signer',
    ],
  ],
  'src/application/use-cases/signatures/marks-signed-document.ts': [
    [
      'attributed',
      'signed document: under the request evidence key, over nothing a completion wrote, `uploadedById: undefined` named on purpose: the request owns it and its retention sweep alone removes it, so no account erasure or bucket member touches it',
    ],
  ],
  'src/application/use-cases/signatures/send-signature-request.ts': [
    [
      'attributed',
      'frozen document at send: create-only under a server-minted evidence key in the system scope, `uploadedById: undefined` named on purpose: evidence the request owns, removed by its retention sweep only',
    ],
  ],
  'src/application/use-cases/signatures/sign-signature-request.ts': [
    [
      'attributed',
      'signing-link mark: a capped PNG, create-only under a server-minted evidence key in the system scope, `uploadedById: undefined` named on purpose: the link-holder is anonymous and the request owns the mark',
    ],
  ],
  'src/cli/commands/seed/asset-store.ts': [
    ['bucket-only', '`sovrium seed` runs as the operator, not a user'],
  ],
  'src/cli/commands/seed/bucket-files.ts': [
    [
      'bucket-only',
      '`sovrium import --apply` stores imported bucket files as the operator, not a user',
    ],
  ],
  'src/presentation/api/admin/console-upload-store.ts': [
    ['attributed', 'console upload by the admin'],
  ],
  'src/presentation/api/auth/account-avatar-routes.ts': [['attributed', 'own avatar']],
  'src/presentation/api/buckets/signed-upload-store.ts': [['attributed', 'signed PUT: the signer']],
  'src/presentation/api/forms/file-upload-placement.ts': [
    ['attributed', 'form file: the submitter when signed in, nobody when anonymous'],
  ],
}

const SRC = join(import.meta.dir, '..', '..')
const REPO = join(SRC, '..')

/** Every non-test source file under `src/`, minus the storage adapters. */
const sourceFiles = (): readonly string[] =>
  [...new Bun.Glob('**/*.{ts,tsx}').scanSync({ cwd: SRC })]
    .filter((path) => !/\.test\.tsx?$/.test(path) && !path.startsWith('infrastructure/storage/'))
    .map((path) => join(SRC, path))

const carriesUploader = (text: string): boolean => /\buploadedById\b/.test(text)

/** Classify a call's fourth argument. */
const classify = (call: ts.CallExpression, sourceFile: ts.SourceFile): TargetKind => {
  const target = call.arguments[3]
  if (target === undefined) return 'bucket-only'
  if (ts.isObjectLiteralExpression(target)) {
    return carriesUploader(target.getText(sourceFile)) ? 'attributed' : 'bucket-only'
  }
  if (ts.isIdentifier(target)) {
    // The nearest declaration of that name in the file: a `const target = …`
    // initializer or a parameter's declared type.
    const declarations: ts.Node[] = []
    const visit = (node: ts.Node): void => {
      if (
        (ts.isVariableDeclaration(node) || ts.isParameter(node)) &&
        ts.isIdentifier(node.name) &&
        node.name.text === target.text
      ) {
        declarations.push(node)
      }
      ts.forEachChild(node, visit)
    }
    visit(sourceFile)
    return declarations.some((node) => carriesUploader(node.getText(sourceFile)))
      ? 'attributed'
      : 'bucket-only'
  }
  return 'bucket-only'
}

/** file → kinds, for every four-argument `.upload(` call. */
const census = (): Readonly<Record<string, readonly TargetKind[]>> =>
  Object.fromEntries(
    sourceFiles().flatMap((path) => {
      const text = readFileSync(path, 'utf8')
      if (!text.includes('.upload(')) return []
      const sourceFile = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)
      const kinds: TargetKind[] = []
      const visit = (node: ts.Node): void => {
        if (
          ts.isCallExpression(node) &&
          ts.isPropertyAccessExpression(node.expression) &&
          node.expression.name.text === 'upload' &&
          node.arguments.length === 4
        ) {
          kinds.push(classify(node, sourceFile))
        }
        ts.forEachChild(node, visit)
      }
      visit(sourceFile)
      return kinds.length === 0 ? [] : [[relative(REPO, path), kinds] as const]
    })
  )

describe('storage upload census', () => {
  test('every upload road matches the reviewed table', () => {
    const expected = Object.fromEntries(
      Object.entries(REVIEWED).map(([file, rows]) => [file, rows.map(([kind]) => kind)])
    )
    expect(census()).toEqual(expected)
  })

  test('every bucket-only road states why no person is behind it', () => {
    const unexplained = Object.values(REVIEWED)
      .flat()
      .filter(([kind, reason]) => kind === 'bucket-only' && reason.trim().length < 10)
    expect(unexplained).toEqual([])
  })

  test('canary: a bare bucket name and an uploader-less target are bucket-only', () => {
    const source = [
      'storage.upload(k, b, m, bucketName)',
      "storage.upload(k, b, m, { bucket: 'x' })",
      'storage.upload(k, b, m, { bucket, uploadedById: id })',
    ].join('\n')
    const sourceFile = ts.createSourceFile('probe.ts', source, ts.ScriptTarget.Latest, true)
    const kinds: TargetKind[] = []
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && node.arguments.length === 4) {
        kinds.push(classify(node, sourceFile))
      }
      ts.forEachChild(node, visit)
    }
    visit(sourceFile)
    expect(kinds).toEqual(['bucket-only', 'bucket-only', 'attributed'])
  })
})
