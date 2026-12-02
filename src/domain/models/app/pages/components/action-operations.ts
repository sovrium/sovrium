/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { LOGIN_PAGE_PATTERN } from '../../auth/auth'
import {
  ActionResponseSchema,
  AutomationSuccessResponseSchema,
  ToggleSuccessResponseSchema,
} from './action-response'
import { ButtonVariantSchema } from './button-variant'

/**
 * Auth action - authentication operations
 *
 * @example
 * ```yaml
 * action:
 *   type: auth
 *   method: login
 *   strategy: email
 *   onSuccess:
 *     navigate: /dashboard
 * ```
 */
export const AuthActionSchema = Schema.Struct({
  type: Schema.Literal('auth').annotate({
    description: 'Which kind of action this is. It decides which of the other keys apply.',
  }),
  /** Auth method */
  method: Schema.Literals([
    'login',
    'signup',
    'logout',
    'resetPassword',
    'setNewPassword',
    'verifyEmail',
    'registerPasskey',
    // Second factor: the sign-in step after a password, and the enrolment,
    // removal and fresh set of recovery codes a security page offers
    'verifyTwoFactor',
    'enableTwoFactor',
    'disableTwoFactor',
    'regenerateBackupCodes',
    // Invitations, from the invitee's side (token read from the page address)
    // and from the inviter's side (one pending invitation, by `target`)
    'acceptInvitation',
    'declineInvitation',
    'resendInvitation',
    'revokeInvitation',
    // The reader's own credentials and sessions, one item by `target`
    'createApiKey',
    'revokeApiKey',
    'renamePasskey',
    'removePasskey',
    'revokeSession',
    'revokeOtherSessions',
    // A member's role, set by someone allowed to administer accounts
    'setRole',
    // The reader's binding to an external sign-in provider, named by
    // `provider`: connect it through the provider, or disconnect it
    'linkAccount',
    'unlinkAccount',
  ]).annotate({
    description:
      'What the action performs: the authentication operation under `type: auth`, or the HTTP verb under `type: fetch` (default GET). The account methods act on the signed-in reader’s own sessions, passkeys, API keys and two-step verification. `regenerateBackupCodes` replaces the reader’s recovery codes with a new set, shown once, after her password; `setRole`, `resendInvitation` and `revokeInvitation` need the administer-accounts capability. `linkAccount` connects the signed-in reader’s account to the sign-in provider named by `provider` (sending the browser through it and back), `unlinkAccount` disconnects it; disconnecting the reader’s only way in is refused.',
  }),
  /** Auth strategy */
  strategy: Schema.optional(
    Schema.Literals(['email', 'magicLink', 'oauth', 'sso', 'passkey']).annotate({
      description:
        'Authentication strategy to use. sso renders one button per auth.sso provider (or the one named by provider) and, when a provider lists domains, an email field that routes to the provider owning the domain. passkey renders a passkey sign-in button.',
    })
  ),
  /** OAuth provider name (required when strategy is oauth), or an auth.sso id */
  provider: Schema.optional(
    Schema.String.annotate({
      description:
        'OAuth provider name when strategy is oauth (e.g. google, github), the id of one auth.sso provider when strategy is sso, or the provider linkAccount and unlinkAccount connect (sovrium-cloud on an app hosted on Sovrium Cloud).',
      examples: ['google', 'github', 'okta'],
    })
  ),
  /**
   * The ONE item an item-level method acts on — a session, a passkey, an API
   * key, a member or an invitation — by id. Almost always `$record.id`, read
   * from the row the button sits in. Required by `revokeSession`,
   * `renamePasskey`, `removePasskey`, `revokeApiKey`, `setRole`,
   * `resendInvitation` and `revokeInvitation`; inert on every other method.
   *
   * The id is checked against the reader server-side: a session, passkey or
   * key that is not the reader's own, or a member the reader may not
   * administer, answers 404 exactly like one that does not exist.
   */
  target: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          'Id of the one session, passkey, API key, member or invitation an item-level method acts on, usually $record.id from the row the action sits in. An id the reader may not act on answers as if it did not exist.',
        examples: ['$record.id'],
      }),
      Schema.check(Schema.isMinLength(1))
    )
  ),
  /**
   * Which second factor `verifyTwoFactor` checks. `totp` (default) is the
   * authenticator-app code, `backupCode` one of the recovery codes shown at
   * enrolment. No code is sent by mail, so there is no `email` factor.
   */
  factor: Schema.optional(
    Schema.Literals(['totp', 'backupCode']).annotate({
      description:
        'Second factor `verifyTwoFactor` checks: totp (authenticator code, default) or backupCode (a recovery code). Inert on every other method.',
    })
  ),
  /**
   * Whether a successful `verifyTwoFactor` marks this browser as trusted, so
   * the second step is skipped on it for the trust period the two-factor
   * config sets. The form shows it as a "Trust this device" checkbox; this
   * key only decides whether that checkbox is offered.
   */
  trustDevice: Schema.optional(
    Schema.Boolean.annotate({
      description:
        'Offer "Trust this device" on the two-factor step, so a successful code skips the step on this browser for the configured trust period (default: false). Inert on every other method.',
    })
  ),
  /**
   * Custom submit-button label for the embedded auth form. When omitted, the
   * renderer falls back to the localized built-in label for the `method`
   * (`Sign In` / `Sign Up` / `Send Reset Link` / `Set New Password`, resolved
   * through the page `meta.lang` + app `languages`). Supports a `$t:key`
   * translation reference. Additive/backward-compatible.
   *
   * @example
   * ```yaml
   * action:
   *   type: auth
   *   method: login
   *   strategy: email
   *   submitLabel: Se connecter
   * ```
   */
  submitLabel: Schema.optional(
    Schema.String.annotate({
      description:
        'Submit-button label for the form this action embeds. Defaults to the localized built-in label for the method or operation. Supports $t:key translation references.',
      examples: ['Sign In', 'Se connecter', '$t:auth.submit'],
    })
  ),
  /**
   * The WEIGHT of the auth form's submit button, in the button vocabulary.
   *
   * An auth page can hold two forms side by side whose answers are not equal:
   * an invitation is accepted or declined, a device is trusted or not. Drawn
   * with the same primary fill, the two buttons read as two equally main
   * actions, and the one the reader is meant to weigh twice looks exactly like
   * the one they are invited to take.
   *
   * The same key, with the same members, that `endpoint.submitVariant` gives a
   * custom-endpoint form ({@link ButtonVariantSchema}, the list a `button`
   * component accepts) — so an auth submit and a button asking for `secondary`
   * cannot look different. Omitting it keeps the primary fill every auth form
   * has today, to the byte.
   *
   * It weighs the forms drawn as fields plus a submit: every credential method
   * (by password or magic link), the second factor, the invitations, and the
   * account methods. It has NO effect on the single-control sign-ins —
   * `strategy: oauth`, `strategy: sso`, `strategy: passkey` and
   * `method: registerPasskey` — whose button is drawn by its own branch of the
   * auth-form island and ignores the key.
   *
   * @example
   * ```yaml
   * action:
   *   type: auth
   *   method: declineInvitation
   *   submitLabel: Decline
   *   submitVariant: secondary
   * ```
   */
  submitVariant: Schema.optional(
    ButtonVariantSchema.annotate({
      description:
        "Visual weight of the auth form's submit button, from the platform button vocabulary (the same members a `button` component accepts). Omit for the primary 'default' fill, unchanged. Set 'secondary' for the lesser of two answers drawn side by side, such as declining an invitation beside accepting it. Applies to the forms drawn as fields plus a submit (credential methods, the second factor, invitations, account methods); ignored by `strategy: oauth`, `strategy: sso`, `strategy: passkey` and `method: registerPasskey`, which draw their own sign-in button.",
      examples: ['secondary', 'outline', 'destructive'],
    })
  ),
  /**
   * Custom in-flight (pending) submit-button label for the embedded auth form —
   * the text shown while the request is running. When omitted, the renderer
   * falls back to the localized built-in pending label for the `method`
   * (`Signing in…` / `Creating account…` / …). Supports a `$t:key` translation
   * reference. Threaded to the shared auth-form island the same way
   * `submitLabel` is, so a localized console never shows a hardcoded
   * `Loading...`. Additive/backward-compatible.
   *
   * @example
   * ```yaml
   * action:
   *   type: auth
   *   method: login
   *   strategy: email
   *   submitLabel: Se connecter
   *   pendingLabel: Connexion…
   * ```
   */
  pendingLabel: Schema.optional(
    Schema.String.annotate({
      description:
        'Custom in-flight (pending) submit-button label for the auth form. Defaults to the localized built-in pending label for the method. Supports $t:key translation references.',
      examples: ['Signing in…', 'Connexion…', '$t:auth.pending'],
    })
  ),
  /**
   * Per-field label/placeholder overrides for the embedded auth form. Each
   * entry targets a field by `name` (`email`, `password`, …) and overrides its
   * visible `label` and/or input `placeholder`. Fields not listed keep their
   * localized built-in label. Both `label` and `placeholder` support `$t:key`
   * translation references. Additive/backward-compatible — the default
   * email/password field set is unchanged when this is omitted.
   *
   * @example
   * ```yaml
   * action:
   *   type: auth
   *   method: login
   *   strategy: email
   *   fields:
   *     - { name: email, label: Adresse e-mail, placeholder: vous@exemple.com }
   *     - { name: password, label: Mot de passe }
   * ```
   */
  fields: Schema.optional(
    Schema.Array(
      Schema.Struct({
        /** Field name to target (must match a rendered auth field, e.g. `email`) */
        name: Schema.String.annotate({
          description:
            "Name of the auth field to override (e.g. email, password). On a sign-up form, `name` adds a required input for the person's name, drawn where it is listed; without it the account is named after its address.",
          examples: ['email', 'password', 'name'],
        }),
        /** Visible label override. Supports $t:key translation references. */
        label: Schema.optional(
          Schema.String.annotate({
            description: 'Visible label override for this field. Supports $t:key references.',
            examples: ['Adresse e-mail', 'Mot de passe', '$t:auth.email.label'],
          })
        ),
        /** Input placeholder override. Supports $t:key translation references. */
        placeholder: Schema.optional(
          Schema.String.annotate({
            description: 'Input placeholder override for this field. Supports $t:key references.',
            examples: ['vous@exemple.com', '$t:auth.email.placeholder'],
          })
        ),
      })
    ).annotate({
      description:
        'Per-field label/placeholder overrides for the form this action embeds. Targets fields by name. Additive: the default fields are used when omitted.',
    })
  ),
  onSuccess: Schema.optional(ActionResponseSchema),
  onError: Schema.optional(ActionResponseSchema),
  /**
   * Where a password sign-in sends an account that still owes its second step.
   *
   * Without it, a `login` form on an account with two-step on stays on its
   * page and says a code is needed, so the `verifyTwoFactor` form must sit on
   * that same page. With it, the form opens `navigate` instead — the usual
   * two-screen sign-in: the password first, then the code on its own page,
   * only for the accounts that have two-step on. The pending attempt goes with
   * the reader, and so does where the sign-in was headed: the code page's own
   * `onSuccess.navigate` wins when it names one, and the sign-in form's
   * destination applies otherwise. That destination is kept on the server
   * beside the attempt, never read from the code page's address.
   *
   * A path on this app, never a host, and with no query or fragment: the same
   * rule as `auth.loginPage`. Inert on every method but `login`.
   *
   * @example
   * ```yaml
   * action:
   *   type: auth
   *   method: login
   *   strategy: email
   *   onSuccess: { navigate: /apps }
   *   onTwoFactor: { navigate: /two-step }
   * ```
   */
  onTwoFactor: Schema.optional(
    Schema.Struct({
      navigate: Schema.String.pipe(
        Schema.annotate({
          description:
            'Path of the page holding the `verifyTwoFactor` form. An app-relative path: it starts with a single / and carries no host, query or fragment.',
          examples: ['/two-step', '/sign-in/code'],
        }),
        // `makeFilter` first, then `isPattern`: the filter puts the refused
        // value in a message a person can act on, and the pattern keeps the
        // published JSON Schema `pattern` (as `auth.loginPage` does).
        Schema.check(
          Schema.makeFilter((value) =>
            LOGIN_PAGE_PATTERN.test(value)
              ? true
              : `onTwoFactor.navigate ${JSON.stringify(value)} must be a path on this app: it starts with a single / and carries no host, query, fragment or whitespace (e.g. "/two-step").`
          ),
          Schema.isPattern(LOGIN_PAGE_PATTERN)
        )
      ),
    }).annotate({
      description:
        'Where a `login` form sends an account that still owes its two-step code, instead of staying on the page with a message. The code page’s own `onSuccess.navigate` applies after the code, else this form’s. Inert on every other method.',
    })
  ),
  /**
   * What a `login` form says when the email and password do not match: a title,
   * then the next step. Without it, the form shows the engine's one-line banner.
   *
   * The next step depends on whether this instance can send mail, which the
   * config does not know and the server does: `description` and the
   * `recovery` link are used where a reset mail can leave, and
   * `descriptionWithoutMail` where it cannot (and no link is drawn, since a
   * link to a form that sends nothing is a dead end). Where `description`
   * already contains the `recovery.label` words, those words become the link;
   * otherwise the link follows the line.
   *
   * @example
   * ```yaml
   * action:
   *   type: auth
   *   method: login
   *   strategy: email
   *   credentialError:
   *     title: Email or password didn’t match.
   *     description: Check both, or reset your password.
   *     descriptionWithoutMail: Check both, or ask an administrator to reset your password.
   *     recovery: { label: Reset password, href: /forgot-password }
   * ```
   */
  credentialError: Schema.optional(
    Schema.Struct({
      title: Schema.String.annotate({
        description:
          'First line of the refusal: the failure, stated without saying which of the two was wrong. Supports $t:key.',
        examples: ['Email or password didn’t match.'],
      }).check(Schema.isMinLength(1)),
      description: Schema.optional(
        Schema.String.annotate({
          description:
            'Second line, on an instance that can send mail: the next step. Supports $t:key.',
          examples: ['Check both, or reset your password.'],
        })
      ),
      descriptionWithoutMail: Schema.optional(
        Schema.String.annotate({
          description:
            'Second line on an instance that cannot send mail, where no reset link can help: who can reset the password instead. Falls back to description when omitted. Supports $t:key.',
          examples: ['Check both, or ask an administrator to reset your password.'],
        })
      ),
      recovery: Schema.optional(
        Schema.Struct({
          label: Schema.String.annotate({
            description: 'Text of the recovery link. Supports $t:key.',
            examples: ['Reset password'],
          }).check(Schema.isMinLength(1)),
          href: Schema.String.pipe(
            Schema.annotate({
              description:
                'Path of the page that requests a reset mail. An app-relative path: it starts with a single / and carries no host, query or fragment.',
              examples: ['/forgot-password', '/_admin/forgot-password'],
            }),
            Schema.check(
              Schema.makeFilter((value) =>
                LOGIN_PAGE_PATTERN.test(value)
                  ? true
                  : `credentialError.recovery.href ${JSON.stringify(value)} must be a path on this app: it starts with a single / and carries no host, query, fragment or whitespace (e.g. "/forgot-password").`
              ),
              Schema.isPattern(LOGIN_PAGE_PATTERN)
            )
          ),
        }).annotate({
          description:
            'Link to the password-reset request, drawn only on an instance that can send mail. When description already contains the label’s words, those words become the link; otherwise the link follows the second line.',
        })
      ),
    }).annotate({
      description:
        'What a login form shows when the email and password do not match: a title, then the next step. description and the recovery link apply where this instance can send mail, descriptionWithoutMail where it cannot. Absent, the form shows its built-in one-line message. Inert on every method but login.',
      defaultNote: 'absent: the built-in one-line sign-in error',
    })
  ),
}).annotate({
  title: 'Auth Action',
  description: 'Authentication action (login, signup, logout, etc.)',
})

/** Whether a crud `onSuccess` is the toggle's pair, split by direction. */
const isSplitByDirection = (onSuccess: unknown): boolean =>
  typeof onSuccess === 'object' &&
  onSuccess !== null &&
  ('created' in onSuccess || 'deleted' in onSuccess)

/**
 * CRUD action - data operations
 *
 * @example
 * ```yaml
 * action:
 *   type: crud
 *   operation: create
 *   table: posts
 *   onSuccess:
 *     navigate: /posts
 *     toast:
 *       message: Post created!
 *       variant: success
 * ```
 */
export const CrudActionSchema = Schema.Struct({
  type: Schema.Literal('crud').annotate({
    description: 'Which kind of action this is. It decides which of the other keys apply.',
  }),
  /**
   * CRUD operation. `toggle` creates or deletes the reader's own row joined by
   * the enclosing list or gallery's `dataSource.mine` — the one named by
   * `mine` — under the table's own create and delete permissions.
   */
  operation: Schema.Literals(['create', 'update', 'delete', 'toggle']).annotate({
    description:
      "Data operation to perform. `toggle` deletes the reader's own row named by `mine` when the item has one, and creates it (its link and person fields filled) when it does not, under the table's own create and delete permissions",
  }),
  /** Target table name (must exist in app.tables) */
  table: Schema.String.annotate({
    description: 'Table to perform the operation on',
  }),
  /** Show a confirmation prompt before executing the action */
  confirm: Schema.optional(
    Schema.Boolean.annotate({
      description: 'If true, shows a confirmation prompt before executing the action',
    })
  ),
  /** Custom confirmation message to display (requires confirm: true) */
  confirmMessage: Schema.optional(
    Schema.String.annotate({
      description: 'Custom confirmation message. Defaults to a generic confirmation prompt.',
      examples: ['Are you sure you want to delete this record?'],
    })
  ),
  /** Static data payload for bulk update operations */
  data: Schema.optional(
    Schema.Record(Schema.String, Schema.Unknown).annotate({
      description: 'Field values to apply in bulk update operations',
      examples: [{ status: 'shipped' }, { archived: true }],
    })
  ),
  /**
   * Custom submit-button label for the embedded CRUD form. When omitted, the
   * renderer falls back to the localized built-in label for the `operation`
   * (`Create` / `Update` / `Delete`, resolved through the page `meta.lang` +
   * app `languages`). Supports a `$t:key` translation reference. Mirrors
   * `AuthActionSchema.submitLabel`. Additive/backward-compatible — existing
   * CRUD forms without this field keep the built-in label.
   *
   * @example
   * ```yaml
   * action:
   *   type: crud
   *   operation: create
   *   table: clients
   *   submitLabel: Enregistrer
   * ```
   */
  submitLabel: Schema.optional(
    Schema.String.annotate({
      description:
        'Submit-button label for the form this action embeds. Defaults to the localized built-in label for the method or operation. Supports $t:key translation references.',
      examples: ['Create', 'Enregistrer', '$t:crud.submit'],
    })
  ),
  /**
   * Per-field label/placeholder overrides for the embedded CRUD form. Each
   * entry targets a field by `name` (the table column name) and overrides its
   * visible `label` and/or input `placeholder`. Fields not listed keep their
   * table-schema-derived label. Both `label` and `placeholder` support
   * `$t:key` translation references. Mirrors `AuthActionSchema.fields`.
   * Additive/backward-compatible — the table-derived field set is unchanged
   * when this is omitted.
   *
   * @example
   * ```yaml
   * action:
   *   type: crud
   *   operation: create
   *   table: clients
   *   fields:
   *     - { name: name, label: Nom du client, placeholder: Entreprise SARL }
   *     - { name: email, label: Adresse e-mail }
   * ```
   */
  fields: Schema.optional(
    Schema.Array(
      Schema.Struct({
        /** Field name to target (must match a table column rendered in the form) */
        name: Schema.String.annotate({
          description: 'Name of the CRUD field to override (matches a table column, e.g. name)',
          examples: ['name', 'email'],
        }),
        /** Visible label override. Supports $t:key translation references. */
        label: Schema.optional(
          Schema.String.annotate({
            description: 'Visible label override for this field. Supports $t:key references.',
            examples: ['Nom du client', 'Adresse e-mail', '$t:crud.name.label'],
          })
        ),
        /** Input placeholder override. Supports $t:key translation references. */
        placeholder: Schema.optional(
          Schema.String.annotate({
            description: 'Input placeholder override for this field. Supports $t:key references.',
            examples: ['Entreprise SARL', '$t:crud.name.placeholder'],
          })
        ),
      })
    ).annotate({
      description:
        'Per-field label/placeholder overrides for the form this action embeds. Targets fields by name. Additive: the default fields are used when omitted.',
    })
  ),
  /**
   * Text the control shows, beside a spinner, while its request is in flight:
   * the embedded form's submit for `create` / `update`, the delete button for
   * `delete`. The control is disabled and marked busy for that time, so a
   * second press sends nothing. When omitted, the built-in word for the
   * `operation` is used in the page language (`Saving…` for create and update,
   * `Deleting…` for delete). Supports a `$t:key` translation reference.
   * Mirrors `AuthActionSchema.pendingLabel`.
   *
   * @example
   * ```yaml
   * action:
   *   type: crud
   *   operation: delete
   *   table: invoices
   *   pendingLabel: Archivage…
   * ```
   */
  pendingLabel: Schema.optional(
    Schema.String.annotate({
      description:
        'Text the submit or delete button shows, beside a spinner, while its request is in flight. The button is disabled for that time, so a second press sends nothing; when the success moves to another page it stays so until the page has gone. Accepts a `$t:` key.',
      defaultNote: 'Saving… for create and update, Deleting… for delete, in the page language',
      examples: ['Archiving…', 'Archivage…', '$t:invoices.archiving'],
    })
  ),
  /**
   * With `operation: toggle`, the `as` alias of the enclosing list or
   * gallery's `dataSource.mine` join: the row this control creates or deletes.
   * Its `table` must be the action's `table`.
   */
  mine: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          "With operation: toggle, the `as` of the enclosing list or gallery's `dataSource.mine`: the reader's own row this control creates or deletes. Required by toggle, and read by no other operation",
        examples: ['enrolment', 'done'],
      }),
      Schema.check(Schema.isMinLength(1))
    )
  ),
  /**
   * What follows a successful write. With `operation: toggle` it may instead
   * be split by direction, `{ created, deleted }`
   * ({@link ToggleSuccessResponseSchema}); a plain response applies to both.
   */
  onSuccess: Schema.optional(
    Schema.Union([ActionResponseSchema, ToggleSuccessResponseSchema]).annotate({
      description:
        "What follows a successful write: a toast, closing the overlay, moving to another page. With operation: toggle it may be split by direction as { created, deleted }, one response for the press that made the reader's row and one for the press that removed it; a plain response applies to both.",
    })
  ),
  onError: Schema.optional(ActionResponseSchema),
}).pipe(
  Schema.annotate({
    title: 'CRUD Action',
    description: 'Data operation action (create, update, delete, toggle)',
  }),
  // Piped AFTER the annotation: a trailing annotate on a checked node lands on
  // the check, and the struct's title/description would vanish from app.json.
  Schema.check(
    Schema.makeFilter((action) => {
      if (action.operation !== 'toggle' && isSplitByDirection(action.onSuccess))
        return `onSuccess.created and onSuccess.deleted belong to operation: toggle — a crud ${action.operation} writes in one direction. Write its onSuccess as one response (toast, close, navigate).`
      if (action.operation === 'toggle')
        return action.mine === undefined
          ? "a crud toggle names the row it switches: add `mine: <as>`, the alias of the enclosing list or gallery's `dataSource.mine`"
          : true
      return action.mine === undefined
        ? true
        : `\`mine\` belongs to operation: toggle — a crud ${action.operation} does not read it. Set operation: toggle, or remove mine.`
    })
  )
)

/**
 * Automation action - invoke a named automation
 *
 * @example
 * ```yaml
 * action:
 *   type: automation
 *   name: generate-monthly-report
 *   inputData:
 *     month: '$currentMonth'
 *     format: pdf
 *   await: true
 *   onSuccess:
 *     toast:
 *       message: Report generated!
 *       variant: success
 *     navigate: /reports
 *
 * # Once the run has ended, its toast; the list it changed refreshes itself
 * action:
 *   type: automation
 *   name: touch
 *   await: true
 *   onSuccess:
 *     toast:
 *       message: Tasks touched
 *
 * # A button inside a dialog: once the run is accepted, the dialog closes
 * action:
 *   type: automation
 *   name: send-reminder
 *   inputData:
 *     invoiceId: '$record.id'
 *   onSuccess:
 *     toast:
 *       message: Reminder sent
 *     close: true
 * ```
 *
 * On success the button follows `onSuccess.navigate` (with `$record.*` filled
 * from its record), `onSuccess.close` and `onSuccess.reload`, after the start
 * is accepted or, with `await: true`, after the run has ended; the elements of
 * the page reading what the run wrote are refreshed by the write itself. A refused start or a failed
 * run shows `onError.toast` and neither closes, re-reads nor navigates.
 */
export const AutomationActionSchema = Schema.Struct({
  type: Schema.Literal('automation').annotate({
    description: 'Which kind of action this is. It decides which of the other keys apply.',
  }),
  /** Automation name (must match an automation defined in app.automations) */
  name: Schema.String.annotate({
    description: 'Automation name (must match an automation defined in app.automations)',
  }),
  /** Key-value pairs passed to the automation as input */
  inputData: Schema.optional(
    Schema.Record(Schema.String, Schema.Unknown).annotate({
      description:
        'Key-value pairs passed to the automation as input. Supports $variable references. On a form, leave it out to send what the form fields hold.',
    })
  ),
  /** Whether to wait for completion before triggering response */
  await: Schema.optional(
    Schema.Boolean.annotate({
      description:
        'Wait for completion before triggering response (default: false = fire-and-forget)',
    })
  ),
  /**
   * Text the button shows, beside a spinner, while the automation is being
   * started or run. With `await: true` the button stays pending until the run
   * ends; without it, until the run is accepted, and only then is `onSuccess`
   * shown. The button is disabled for that time, so a second press starts
   * nothing. When omitted, the built-in word is used in the page language
   * (`Running…`). Supports a `$t:key` translation reference.
   *
   * @example
   * ```yaml
   * action:
   *   type: automation
   *   name: generate-monthly-report
   *   await: true
   *   pendingLabel: Generating…
   * ```
   */
  pendingLabel: Schema.optional(
    Schema.String.annotate({
      description:
        'Text the button shows, beside a spinner, while the automation runs: until the run ends with `await: true`, until the run is accepted otherwise. The button is disabled for that time, so a second press starts nothing. Accepts a `$t:` key.',
      defaultNote: 'Running…, in the page language',
      examples: ['Generating…', 'Génération…', '$t:report.generating'],
    })
  ),
  onSuccess: Schema.optional(AutomationSuccessResponseSchema),
  onError: Schema.optional(ActionResponseSchema),
}).annotate({
  title: 'Automation Action',
  description: 'Invoke a named automation from a page component (button click, form submit)',
})

/** @public */
export type AuthAction = Schema.Schema.Type<typeof AuthActionSchema>

/**
 * A sign-in form's declared `credentialError` once the server has resolved it
 * for this instance and page language: the mail fact already chose the second
 * line, so `descriptionWithoutMail` is gone. The shape the SSR pass hands the
 * auth-form island.
 */
export type CredentialRefusal = Omit<
  NonNullable<AuthAction['credentialError']>,
  'descriptionWithoutMail'
>
/** @public */
export type CrudAction = Schema.Schema.Type<typeof CrudActionSchema>
/** @public */
export type AutomationAction = Schema.Schema.Type<typeof AutomationActionSchema>
