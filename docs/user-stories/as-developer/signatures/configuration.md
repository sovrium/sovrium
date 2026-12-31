# Signing Flows: Declare a Signing Flow

> **Feature Area**: Signatures - Configuration
> **Schema**: `src/domain/models/app/signatures/signature.ts`, `src/domain/models/app/signatures/signature-signer.ts`, `src/domain/models/app/automations/actions/signature/index.ts`, `src/domain/models/app/automations/trigger/signature.ts`, `src/domain/models/app/forms/fields/signature.ts`

## US-SIGNATURES-CONFIGURATION: Declare a signing flow

**As a** developer,
**I want to** declare under `signatures` which table, document and signers a signing flow uses, how signers are verified, the page they sign on, the fields the engine writes back and how long the evidence is kept,
**so that** a mistake in any of those names is refused when the configuration is loaded, not discovered by a signer holding a broken link.

### Overview

A flow is one entry of the `signatures` list. Everything it names resolves against the rest of the app, and `sovrium validate` refuses the first name that does not: the table, the single-attachment document field, each signer's `signature` field, the output fields and their types, the signing page and its `:token` segment, the text-message connection, every `$record.<field>` reference, and the steps, triggers and form fields that name a flow.

```yaml
signatures:
  - name: employment_contract
    table: contracts
    document: { field: draft_pdf }
    statement: I have read and accept $record.title.
    order: sequential
    expires: 30d
    reminders: { every: 3d, max: 4 }
    verify: { email: true, sms: { connection: twilio-main } }
    surface: { page: contract_signing, fields: [title] }
    signers:
      - name: employee
        email: $record.employee_email
        phone: $record.employee_phone
        displayName: $record.employee_name
        field: employee_signature
        placement: { page: last, at: { x: 320, y: 640 }, width: 180 }
    output: { signedFile: signed_pdf, proofFile: proof_pdf, status: signing_status }
    evidence: { keep: 6y, basis: legal-obligation }
```

Every channel `verify` declares is required: with both, the signer enters the email code and then the text-message code, so a link forwarded with its mailbox cannot fall back to the weaker channel. `evidence` has no default: the retention period and its basis are the operator's decision. A duration takes the unit `y`, a year being 365 days.

### Acceptance Criteria

| Spec ID                   | Criterion                                                                                                                                                                                | Status |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-SIGNATURES-CONFIG-001 | A two-signer flow whose every name resolves, with email and text-message verification, is a valid configuration                                                                          | ✅     |
| APP-SIGNATURES-CONFIG-002 | A flow without `evidence` is refused at that key, and a `basis` outside legal-obligation, legal-claims, contract and legitimate-interest is refused                                      | ✅     |
| APP-SIGNATURES-CONFIG-003 | Retention is written in years (`10y`); a duration in an unknown unit is refused listing the units, and a retention not longer than the link lifetime is refused naming both              | ✅     |
| APP-SIGNATURES-CONFIG-004 | The document must be a single-attachment field and each signer's field a `signature` field; anything else is refused naming the field and its type                                       | ✅     |
| APP-SIGNATURES-CONFIG-005 | A select or status field receiving the status must list every request status, and one field may not serve two purposes in a flow                                                         | ✅     |
| APP-SIGNATURES-CONFIG-006 | The signing page must be a declared page whose path carries a `:token` segment in every language                                                                                         | ✅     |
| APP-SIGNATURES-CONFIG-007 | Text-message verification must name a declared connection and every signer must have a phone; a `verify` with no channel is refused                                                      | ✅     |
| APP-SIGNATURES-CONFIG-008 | A `$record.<field>` reference must name a field of the flow's table, and a `signature` field may be a signer field of one flow only                                                      | ✅     |
| APP-SIGNATURES-CONFIG-009 | A `signature/send` or `signature/cancel` step, nested in a branch or not, and a `signature` trigger must name a declared flow                                                            | ✅     |
| APP-SIGNATURES-CONFIG-010 | A form signature field binds a free `signature` column or a declared signer; a column a flow owns, or a signer the flow lacks, is refused                                                | ✅     |
| APP-SIGNATURES-CONFIG-011 | The server refuses to start when a flow declares `verify` and `SIGNATURE_OTP_SECRET` is unset, naming the flow and the variable; a seal key without its certificate chain is refused too | ✅     |
| APP-SIGNATURES-CONFIG-012 | The refusal for a missing `SIGNATURE_OTP_SECRET` names `sovrium secret generate signatures`, and the server starts with the value that command prints                                    | ✅     |

### Regression Tests

| Spec ID                          | Workflow                                      | Status |
| -------------------------------- | --------------------------------------------- | ------ |
| APP-SIGNATURES-CONFIG-REGRESSION | An HR team declares its contract signing flow | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/signatures/signature.ts`
- **Schema**: `src/domain/models/app/signatures/signature-signer.ts`
- **Validation**: `src/domain/models/app/signatures/signatures-validation.ts`
- **Environment**: `src/domain/models/process-env/signatures.ts`
- **E2E Spec**: `specs/signatures/configuration.spec.ts`
