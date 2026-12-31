# Auth Components — The Name on a Sign-Up Form

> **Feature Area**: Pages - Authentication Components (sign-up)
> **Schema**: `src/domain/models/app/pages/components/action-operations.ts` → the auth action's `fields`
> **E2E Specs**: `specs/pages/auth-components/sign-up-name.spec.ts`

---

## Overview

A page form with `action: { type: auth, method: signup, strategy: email }` draws an email and a password. When its `fields` list holds an entry named `name`, the form asks for the person's name too, and the account carries it: every greeting, every mail's `$name` and every member list reads it. Without that entry the account is named after the local part of the email address (`ada@example.com` becomes « ada »). This story extends `US-PAGES-AUTH-COMPONENTS`.

---

## US-PAGES-AUTH-COMPONENTS-SIGN-UP-NAME: The name on a sign-up form

**As a** developer,
**I want to** ask for the person's name on my sign-up page by listing `name` in the form's `fields`,
**so that** every account starts with the name its owner typed, and my pages and mails greet people by it from the first page.

### Configuration

```yaml
pages:
  - name: join
    path: /inscription
    meta: { lang: fr-FR, title: Inscription }
    components:
      - type: form
        action:
          type: auth
          method: signup
          strategy: email
          submitLabel: Créer mon compte
          fields:
            - { name: name, label: Prénom et nom }
            - { name: email, label: Adresse email }
            - { name: password, label: Mot de passe }
          onSuccess: { navigate: / }
```

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                                                                            | Status |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-AUTH-045                     | A sign-up form whose `fields` lists `name` draws a text input with that label, first when it is listed first, with the `name` autocomplete hint, and the account it creates carries the typed name, which `$session.name` then reads | ✅     |
| APP-PAGES-AUTH-046                     | A sign-up form that asks for the name refuses an empty one, saying so in the page language (« Le champ Prénom et nom est obligatoire »), and creates no account                                                                      | ✅     |
| APP-PAGES-AUTH-SIGN-UP-NAME-REGRESSION | A person signs up with her name on a French sign-up page and is greeted by it                                                                                                                                                        | ✅     |

### What the form draws

The `name` entry is drawn where it is listed, with its `label` and `placeholder` like every other entry; it is a required text input whose browser hint is `autocomplete="name"`. A sign-up form that does not list `name` draws only the email and the password, and names the account after the email prefix (`APP-PAGES-AUTH-006`).

Out of scope: custom profile fields beyond the name, a `required` or `autocomplete` key on a `fields` entry, and refusing an entry the form does not draw at validation time.

### Implementation References

- **Submit path**: `src/presentation/islands/auth-form/auth-form-submit.ts` (the sign-up request body)
- **Form fields**: `src/presentation/islands/auth-form/` (the fields the auth form draws)
- **Action schema**: `src/domain/models/app/pages/components/action-operations.ts` (the `fields` entries)
- **Docs**: `src/domain/models/app/auth/auth-registration.docs.md` (asking for the name on a sign-up page)
