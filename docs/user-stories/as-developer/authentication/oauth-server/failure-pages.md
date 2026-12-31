# OAuth Server — When Connecting an AI Client Fails

> **Feature Area**: Authentication - OAuth Server Mode (failure pages)
> **Schema**: none (engine behaviour; the authorize road, the consent screen and the sign-in page)
> **E2E Specs**: `specs/authentication/oauth-server/failure-pages.spec.ts`

---

## Overview

A person who clicks "Connect" in Claude and meets a problem on the way needs to know what happened. This story gives every failure on that road a page of the app that says what happened and what to do, in the app's language, and tells the client instead wherever that is safe.

---

## US-AUTH-OAUTH-SERVER-FAILURE-PAGES: Understand why connecting an AI client failed

**As a** person connecting Claude, or any AI client, to her account on an app,
**I want to** see, when it fails, a page of the app that says what happened and what I can do about it,
**so that** I am not left on a dead end, and I can fix it myself or know whom to ask.

### How It Works

- **One page, one reason.** Every failure ends on the engine's OAuth failure page. It names one reason, a sentence of what happened, and one action. It shows only words of its own: never the description carried in the link, never another account.
- **Language.** The page speaks the app's default language, with English and French built in. An author rewords any sentence under `sovrium.oauthError.<key>`.
- **When the client is told instead.** Where the client and its redirect address are both known and registered, the browser goes back to the client with the OAuth error the standard names and the client's `state`. Where either is unknown, nothing is ever sent to the address the link named.

| What happened                                           | What the person sees                                                                      | Status | The client                                                     |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------ | -------------------------------------------------------------- |
| The client is unknown                                   | "<app> does not know this application"; start again from it                               | 400    | nothing                                                        |
| Its metadata document cannot be read                    | names the host; try again later                                                           | 400    | nothing; a program asking for JSON still gets `invalid_client` |
| The redirect address was never registered               | the connection was stopped to protect the account                                         | 400    | nothing                                                        |
| The consent request was altered or is past its lifetime | the request is no longer valid; start again from the application                          | 400    | nothing                                                        |
| AI connections are off, client named by URL             | AI connections are off on <app>; ask its administrator                                    | 400    | nothing                                                        |
| AI connections are off, registered client               | —                                                                                         | —      | `invalid_target`, its `state`, a sentence a person can read    |
| The account has no role the app grants                  | her account has no access the client could use; ask the administrator; "Back to <client>" | 200    | `access_denied` on Back                                        |
| The account is suspended                                | on the sign-in form, after the right password only: suspended, contact the administrator  | —      | nothing                                                        |
| She denies                                              | unchanged                                                                                 | —      | `access_denied`                                                |
| A sign-in fails at a provider, no application behind it | sign-in failed; nothing changed; "Sign in again" to the sign-in page                      | 400    | none involved                                                  |

- **Left as they are, on purpose.** A sign-in refused by an allowed-email-domain or network rule keeps the generic sign-in failure, which never says why: saying it would tell a stranger which addresses have accounts. A consent screen reopened within its lifetime is not a failure.

### Acceptance Criteria

| Spec ID                                        | Criterion                                                                                                                                                                                                                                  | Status |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AUTH-OAUTH-SERVER-FAILURE-001              | An authorize request naming a client the app does not know ends on the app's own page, which says the application is not recognised and to start again from it, and nothing is sent to the address the request named                       | ✅     |
| APP-AUTH-OAUTH-SERVER-FAILURE-002              | A client whose metadata document cannot be read ends a person's browser on the app's own page naming the host and asking to try again later, while a program asking for JSON still gets invalid_client                                     | ✅     |
| APP-AUTH-OAUTH-SERVER-FAILURE-003              | An authorize request with a redirect address the client never registered ends on the app's own page, which says the connection was stopped to protect the account, and the address is never visited                                        | ✅     |
| APP-AUTH-OAUTH-SERVER-FAILURE-004              | A consent screen whose request was altered or is past its lifetime says the request is no longer valid and to start again from the application, and offers no Allow                                                                        | ✅     |
| APP-AUTH-OAUTH-SERVER-FAILURE-005              | With MCP off, a client identified by its metadata document ends on a page saying AI connections are off on this app and to ask its administrator                                                                                           | ✅     |
| APP-AUTH-OAUTH-SERVER-FAILURE-006              | With MCP off, a registered client asking for the MCP endpoint is sent back invalid_target with its state and a sentence a person can read                                                                                                  | ✅     |
| APP-AUTH-OAUTH-SERVER-FAILURE-007              | A signed-in person whose account has no role the app grants sees, instead of Allow, that her account has no access the client could use, and going back tells the client access_denied                                                     | ✅     |
| APP-AUTH-OAUTH-SERVER-FAILURE-008              | A banned person signing in on the page an authorization opened is told her account is suspended and to contact the app's administrator, only once her password is right, and the client gets nothing                                       | ✅     |
| APP-AUTH-OAUTH-SERVER-FAILURE-009              | The failure page speaks the app's default language, French built in, and an author rewords it under sovrium.oauthError.<key>                                                                                                               | ✅     |
| APP-AUTH-OAUTH-SERVER-FAILURE-010              | The failure page shows only words of its own: a description written into the link is never shown, and a code it does not know reads as a request that could not be completed                                                               | ✅     |
| APP-AUTH-OAUTH-SERVER-FAILURE-011              | A social sign-in that fails at the provider, with no application behind it, ends on the app's page worded about signing in, never about connecting an application, and offers the way back to the sign-in page                             | ✅     |
| APP-AUTH-OAUTH-SERVER-FAILURE-012              | With MCP on the stdio transport, which serves no /mcp, a client identified by its metadata document ends on the page saying AI connections are off on this app, as with MCP off, and its document is never read                            | ✅     |
| APP-AUTH-OAUTH-SERVER-FAILURE-013              | With MCP on the stdio transport, which serves no /mcp, a registered client asking for the MCP address the app advertises is sent back invalid_target with its state and a sentence a person can read, and never reaches the consent screen | ✅     |
| APP-AUTH-OAUTH-SERVER-FAILURE-014              | With MCP off, a registered client asking for the MCP address the app advertises is sent back invalid_target with its state and a sentence a person can read, and never reaches the consent screen                                          | ✅     |
| APP-AUTH-OAUTH-SERVER-FAILURE-PAGES-REGRESSION | A person meets each way connecting an AI client can fail, on pages of the app that say what happened and what to do                                                                                                                        | ✅     |

### Implementation Notes

- **The page.** One engine page (for instance `/oauth/error`) carries `data-testid="oauth-failure"` with `data-reason` = `unknown-client`, `metadata-unreadable`, `bad-redirect`, `request-expired`, `mcp-off`, `no-access` or `unknown`, an `h1`, a sentence, and `data-testid="oauth-failure-action"`. `/api/auth/error` answers with it, never the library page.
- **Browser or program.** At authorize, a request that prefers HTML gets the page; one asking for JSON keeps the library's JSON error.
- **Expired.** The consent screen checks the request's signature and lifetime before drawing; a failure draws the `request-expired` page with status 400 and no Allow.
- **No access.** "No role the app grants" is the case the MCP tools refuse outright. The notice replaces Allow; "Back to <client>" posts the deny.
- **Suspended.** The sign-in forms render the library's banned answer as the suspended sentence; it only reaches a caller whose password was right.
- **A sign-in failure is not a connection failure** (DEC-1730 A1). The library's error address also receives the failures of a sign-in the engine did not send back to its own page: a social sign-in started with no application behind it (cancelled or refused at the provider), a provider answer whose sign-in state was lost. Those reach `/api/auth/error` with the library's sign-in codes (`access_denied`, `state_mismatch`, `state_not_found`, `state_security_mismatch`, `please_restart_the_process`, `invalid_callback_request`, `no_code`, `no_callback_url`, `oauth_provider_not_found`, `email_not_found`, `unable_to_get_user_info`, `account_not_linked`, `unable_to_link_account`, `signup_disabled`, `user_not_found`), never from the authorize road, whose failures are answered before the library redirects. They get the reason `sign-in`: one sentence for every code, so the page never says which rule refused (point 5), and one action, a link to the app's sign-in page (`auth.loginPage`, or the built-in page's path). Connection-road codes keep their reasons; an unknown code stays `unknown`. A single sign-on still returns to the page it started from.
- **Copy.** For `sign-in`: `oauthError.signInTitle` EN "Sign-in failed" / FR "La connexion à votre compte n’a pas abouti"; `oauthError.signInBody` EN "{app} could not finish signing you in. Nothing was changed." / FR "{app} n’a pas pu terminer votre connexion. Rien n’a été modifié."; `oauthError.signInAction` EN "Sign in again" / FR "Se connecter à nouveau".

- **No HTTP MCP endpoint, whatever the reason (-012 to -014).** "AI connections are off" means the app serves no `/mcp`: MCP off, or `MCP_ENABLED=true` with `MCP_TRANSPORT=stdio`. The failure page's reason and the `invalid_target` rewording read that one predicate (HTTP tools mounted), not `MCP_ENABLED` alone, and so does the metadata-document client support (`clientMetadataDocumentPlugins` in `src/infrastructure/auth/better-auth/plugins/oauth-server.ts`) and its fetch budget (`src/presentation/api/auth/metadata-client-budgets.ts`), so no document is fetched for a client the app cannot serve. -013 and -014 ask for the resource identifier the protected-resource document advertises: the provider refuses the MCP resource whenever the endpoint is not mounted.

### Implementation References

- **Decision**: DEC-1730 (`docs/user-stories/decisions.md`)
- **Consent screen**: `src/presentation/api/auth/oauth-consent-routes.ts`
- **Account rules**: `src/presentation/api/middleware/account-gate.ts`
- **Sibling stories**: `US-AUTH-OAUTH-SERVER-CONSENT-SCREEN` (`consent-screen.md`), `US-AUTH-OAUTH-SERVER-CONNECTION-ACCESS` (`connection-access.md`)

---

## Coverage Summary

| User Story                         | Title                                         | Spec Count        | Status   |
| ---------------------------------- | --------------------------------------------- | ----------------- | -------- |
| US-AUTH-OAUTH-SERVER-FAILURE-PAGES | Understand why connecting an AI client failed | 14 + 1 regression | Complete |
