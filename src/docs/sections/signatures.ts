/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import signatureVerifyBody from '@/cli/commands/signature.docs.md' with { type: 'file' }
import { SignatureFlowSchema } from '@/domain/models/app/signatures'
import signatureRequestsBody from '@/domain/models/app/signatures/signature-requests.docs.md' with { type: 'file' }
import signingFlowsBody from '@/domain/models/app/signatures/signatures.docs.md' with { type: 'file' }
import signerVerificationBody from '@/domain/models/app/signatures/signer-verification.docs.md' with { type: 'file' }
import signingEvidenceRetentionBody from '@/domain/models/app/signatures/signing-evidence-retention.docs.md' with { type: 'file' }
import signingEvidenceBody from '@/domain/models/app/signatures/signing-evidence.docs.md' with { type: 'file' }
import signingPageBody from '@/domain/models/app/signatures/signing-page.docs.md' with { type: 'file' }
import { defineArticle, defineSection } from './define'

/**
 * Signatures — the section manifest.
 *
 * Every `body` is imported `with { type: 'file' }`, so the value is a PATH and
 * the prose is never loaded until something reads it. Shape, ordering and the
 * gates that hold a manifest: `docs/architecture/patterns/docs-section-manifests.md`.
 */
export const signatures = defineSection({
  slug: 'signatures',
  title: 'Signatures',
  order: 5600,
  tab: 'automations',
  articles: [
    defineArticle({
      slug: 'signing-flows',
      title: 'Signing Flows',
      description:
        'Ask people to sign the PDF a record holds through a link of their own: the flow, its signers, order, expiry, reminders and marks.',
      keywords: [
        'sovrium',
        'electronic signature',
        'signing flow',
        'signature request',
        'evidence file',
        'one-time code',
        'pdf signing',
      ],
      order: 10,
      sidebarLabel: 'Signing flows',
      body: signingFlowsBody,
      documents: [SignatureFlowSchema],
      // The seal and timestamp story is cited by Signing Keys, which owns the
      // variables it turns on (a story is cited by one article).
      stories: [
        'US-SIGNATURES-CONFIGURATION',
        'US-SIGNATURES-REMINDERS-AND-SMS',
        'US-SIGNATURES-PLACEMENT-AND-PROOF',
      ],
    }),
    defineArticle({
      slug: 'signature-requests',
      title: 'Sending a Signing Request',
      description:
        'Start a signing request from an automation, cancel it, and run steps when someone signs, declines or the request completes.',
      keywords: ['sovrium', 'signature/send', 'signature/cancel', 'signature trigger', 'requestId'],
      order: 11,
      sidebarLabel: 'Sending a request',
      body: signatureRequestsBody,
      documents: [],
      stories: [
        'US-SIGNATURES-REQUEST-LIFECYCLE',
        'US-AUTOMATIONS-ACTIONS-SIGNATURE-SEND-AND-CANCEL',
        'US-AUTOMATIONS-TRIGGERS-SIGNATURE-TRIGGER',
      ],
    }),
    defineArticle({
      slug: 'signing-page',
      title: 'The Signing Page',
      description:
        'The page a signer opens from her link: what it can print about the request, and when it shows not found.',
      keywords: ['sovrium', 'signing page', '$signing', 'signature-pad', 'surface'],
      order: 12,
      sidebarLabel: 'Signing page',
      body: signingPageBody,
      documents: [],
      stories: ['US-SIGNATURES-SIGNING-SURFACE'],
    }),
    defineArticle({
      slug: 'signer-verification',
      title: 'Verifying the Signer',
      description:
        'Ask each signer for a one-time code by email or text message before she signs, and the limits on codes and tries.',
      keywords: ['sovrium', 'one-time code', 'verify', 'SIGNATURE_OTP_SECRET', 'CODE_INVALID'],
      order: 13,
      sidebarLabel: 'Verifying the signer',
      body: signerVerificationBody,
      documents: [],
      stories: ['US-SIGNATURES-OTP-VERIFICATION'],
    }),
    defineArticle({
      slug: 'signing-evidence',
      title: 'Signing Evidence',
      description:
        "What a completed signing request leaves: the signed document, the proof file, the seal and timestamp, and each signer's copy.",
      keywords: [
        'sovrium',
        'e-signature',
        'evidence',
        'proof file',
        'PAdES',
        'timestamp',
        'retention',
        'erasure',
      ],
      order: 15,
      sidebarLabel: 'Signing evidence',
      body: signingEvidenceBody,
      documents: [],
      stories: ['US-SIGNATURES-EVIDENCE-CHAIN'],
    }),
    defineArticle({
      slug: 'signing-evidence-retention',
      title: 'Keeping and Erasing Signing Evidence',
      description:
        "How long a signing request's evidence is kept, what survives a deleted record or account, and erasing one signer early.",
      keywords: ['sovrium', 'retention', 'erasure', 'evidence.keep', 'GDPR'],
      order: 16,
      sidebarLabel: 'Keeping evidence',
      body: signingEvidenceRetentionBody,
      documents: [],
      stories: ['US-SIGNATURES-EVIDENCE-RETENTION'],
    }),
    defineArticle({
      slug: 'signature-verify',
      title: 'Verifying a Signing Export',
      description:
        'Check a signing export offline with sovrium signature verify: every file, every event of the hash chain and the document each signer signed.',
      keywords: [
        'sovrium signature verify',
        'evidence export',
        'hash chain',
        'offline verification',
        'evidence file',
      ],
      order: 20,
      sidebarLabel: 'Verifying an export',
      body: signatureVerifyBody,
      documents: [],
      stories: ['US-CLI-COMMANDS-SIGNATURE-VERIFY'],
    }),
  ],
})
