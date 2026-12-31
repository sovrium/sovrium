# Forms: Signature Fields

> **Feature Area**: Forms - Signature fields
> **Schema**: `src/domain/models/app/forms/fields/signature.ts`

## US-FORMS-SIGNATURE-FIELDS: Capture a signature the server authors

**As a** developer,
**I want to** add a signature field to a form, state what it agrees to, and store it in a signature column or give it as a signer of a signing flow,
**so that** what is stored is the server's record of what the visitor was shown and agreed to, never a value her browser composed.

### Overview

The visitor's browser sends the drawing (PNG bytes) or the typed name and her consent. The server stores the version 2 value: the mark under an evidence key, her name, the server's instant, the method, the statement she was shown (`statement`, else the label) and how she was identified. `bind: { column }` writes it into a free `signature` column of `submitTo.table`; `bind: { flow, signer }` signs as a signer of that flow, only inside its signing session.

```yaml
forms:
  - id: 1
    name: onboarding
    title: Onboarding
    submitTo: { table: contracts, storeSubmission: true }
    fields:
      - kind: signature
        name: agreement
        label: Sign the onboarding charter
        statement: I have read the onboarding charter.
        bind: { column: charter_signature }
```

### Acceptance Criteria

| Spec ID       | Criterion                                                                                                                                                                                                                                                                                                                                                                      | Status |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-FORMS-396 | A drawn signature submitted to a field bound to a column is stored in that column as a version 2 value with the declared statement, the server's instant and no storage key from the request                                                                                                                                                                                   | ✅     |
| APP-FORMS-391 | Without `statement`, the stored statement is the field's label as rendered in the visitor's language                                                                                                                                                                                                                                                                           | ✅     |
| APP-FORMS-392 | A field bound to a flow signer refuses a submission outside that flow's signing session with 404, and stores nothing                                                                                                                                                                                                                                                           | ✅     |
| APP-FORMS-397 | A form answer mapped onto a column a signing flow writes is refused with 422 naming the column, and nothing is stored                                                                                                                                                                                                                                                          | ✅     |
| APP-FORMS-394 | Inside the flow's signing session, a field bound to the flow's signer signs the request's own record: the submission creates no row, the field holds the flow's value on the frozen document under the name the request was sent to her under, and the request moves on                                                                                                        | ✅     |
| APP-FORMS-410 | A flow-bound signature posted to the form from another site with the signing cookie is refused with 403 and nothing is signed                                                                                                                                                                                                                                                  | ✅     |
| APP-FORMS-411 | An instant a form submission names is ignored: the signature it stores is dated by the server                                                                                                                                                                                                                                                                                  | ✅     |
| APP-FORMS-412 | On a hosted form, and a form placed on a page, a signature field bound to a column is a well under its statement: the visitor draws (or types her name, where the field allows it) and sending the form sends the mark with her consent, stored as the server-authored value; a required signature with no mark is refused in the browser under the field, and nothing is sent | ✅     |

### Out of Scope

- A per-signer `language` for the statement and the signing page: the statement is resolved in the app's default language when the request is sent.

### Implementation References

- **Schema**: `src/domain/models/app/forms/fields/signature.ts`
- **Wire contract**: `src/domain/models/api/signatures/common.ts`
- **E2E Spec**: `specs/forms/signature-fields.spec.ts`
