# Auth Components — Where a Sign-Up Form Sends Its New Account

> **Feature Area**: Pages - Authentication Components (sign-up)
> **Schema**: `src/domain/models/app/pages/components/action-response.ts` → `onSuccess.navigate`
> **E2E Specs**: `specs/pages/auth-components/sign-up-destination.spec.ts`

---

## Overview

A visitor often makes a choice before she signs up: the volunteer role she clicked, the plan she picked. The page that hosts the sign-up form carries it in its address (`/join?role=logistics`), and the hosted form she fills in next can prefill a field from `$query.<name>`. In between, the sign-up form's `onSuccess.navigate` carries the choice over, so she does not type it again.

`onSuccess.navigate` on an auth form reads `$query.<name>` from the address of the page the form is on, as a hosted form's `prefill` does.

---

## US-PAGES-AUTH-COMPONENTS-SIGN-UP-DESTINATION: Where a sign-up form sends its new account

**As a** developer,
**I want to** write `$query.<name>` in my sign-up form's `onSuccess.navigate`,
**so that** a choice the visitor made before signing up reaches the page she lands on, without her typing it again.

### Configuration

```yaml
pages:
  - name: join
    path: /join
    components:
      - type: form
        action:
          type: auth
          method: signup
          strategy: email
          onSuccess: { navigate: /welcome?role=$query.role }
```

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                                                                                                                                                                                    | Status |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-AUTH-047                            | An auth form's `onSuccess.navigate` reads `$query.<name>` from its page's address: the value is percent-encoded, a missing parameter reads as an empty string, and a value that would turn the address into another site's is never followed | ✅     |
| APP-PAGES-AUTH-SIGN-UP-DESTINATION-REGRESSION | A volunteer signs up from the role she picked and lands on the welcome page with it                                                                                                                                                          | ✅     |

### The rule

- `$query.<name>` is replaced by the value of that parameter in the address of the page the form is on, percent-encoded, so `?role=a&admin=1` stays one value of `role` and adds no parameter.
- A parameter the address does not carry reads as an empty string, never as the placeholder.
- The address keeps the rule every `navigate` follows: it is a path on this site. A template value can never start it, and a value that would make it start with two slashes or a backslash (`/$query.next` given `/evil.example`) is encoded, so the reader lands on a path of this site.

Out of scope: a hidden field on the sign-up form prefilled from `$query.<name>` and stored on the user, which is not offered; the hosted form's own `prefill`, which reads `$query.<name>` on its own.

### Implementation References

- **Success move**: `src/presentation/islands/auth-form/auth-success-move.ts` (the address the reader moves to)
- **Same-site resolution**: `src/domain/kernel/url/redirect-resolution.ts`
- **Hosted form prefill**: `src/presentation/render/forms/form-prefill-resolver.ts` (the same `$query.<name>` substitution)
- **Action schema**: `src/domain/models/app/pages/components/action-response.ts` (`navigate`'s description)
