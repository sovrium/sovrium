# Connection Credential Requests

> **Feature Area**: Automations - Connections
> **Schema**: `src/domain/models/api/connections/connections.ts` (wire contract; no app config key)
> **API Routes**: `POST /api/connections/:name/credential-requests`, `GET` and `POST /api/connections/:name/authorize?request=…`, `GET /api/connections/:name/callback`
> **E2E Specs**: `specs/automations/connections/credential-requests.spec.ts`

## US-AUTOMATIONS-CONNECTIONS-CREDENTIAL-REQUESTS: Ask Someone Outside the Team to Authorise a Connection

**As a** developer building an app for a client,
**I want to** send the client a link from which she authorises one of the app's connections with her own account,
**so that** the app can reach her Google Drive or her CRM without her holding an account in the app or handing me her password.

### Overview

An app-scoped OAuth2 connection (`scope: app`, see `app-scoped-tokens.md`) is connected by an admin of the app, through `GET /api/connections/:name/authorize`; when the account to connect belongs to someone who is not an admin, and often not a user at all, an admin asks her to consent through a link (DEC-1450).

A credential request is a link an admin asks for and sends: it lets whoever holds it complete that connection's consent once, before it expires, and nothing else (DEC-1450, as amended by DEC-1452).

### Flow

1. An admin who may edit operations calls `POST /api/connections/{name}/credential-requests`, optionally with `{ "expiresIn": "48h" }` (one hour to seven days, `72h` by default). She is answered `201` with `{ id, connection, url, expiresAt, replacesConnected }`: the link, shown this once. Any earlier unused link of the connection stops working.
2. She sends the link. Opening it (`GET`) changes nothing: it shows a page naming the app and the connection, with one button. A mail scanner or a link preview that fetches the link uses nothing up.
3. The button posts the link to `POST /api/connections/{name}/authorize`, which checks the link and the connection's configuration and answers `200` with a page that moves the browser on to the provider's consent screen at once and offers a Continue link if nothing happens, with the connection's own scopes, client and PKCE in the address; a redirect answering the post would be blocked by the page's own policy, which allows a form to post only to its own origin. It also leaves a cookie in that browser, which the callback requires, living twice the consent's lifetime.
4. On consent, the provider calls back as it always does. The link is used up there and then: the app stores the token as the connection's shared token (replacing any token it held, which `replacesConnected` warned of) and answers a page saying the connection is authorised and the window can be closed. A consent that is abandoned, refused or fails leaves the link usable until it expires.

### Rules

- **Only an admin who may edit operations asks**, with a passkey session where the app requires one for admins (`auth.passkeys.requireForAdmin`), and only for an OAuth2 connection with `scope: app`. A read-only admin, anyone else, a `scope: user` connection, another connection type and an unknown name are answered `404`. An `expiresIn` out of range is answered `400`, naming it.
- **The body takes `expiresIn` and nothing else.** Another name, `expires_in` for instance, answers `400` naming it: no link is made, and the earlier one is not revoked. A request with no body asks for the default lifetime.
- **One live link per connection.** Asking for a new link revokes the connection's earlier unused links. A link works only while the admin who asked for it still may ask: once she is demoted, banned or erased, her links stop working.
- **The link is used up by a completed consent, not by opening it.** A used, expired, revoked or unknown link, and a link carried to another connection's address, all show the same page, answered `404`. When two consents from one link complete, the first is kept and the second is discarded.
- **The consent belongs to the browser that started it.** The provider address the button leads to completes only in the browser whose button was pressed; elsewhere it shows the could-not-complete page and stays usable where it started.
- **Every answer is a page, never an error envelope.** The person following the link sees one of the pages below, in French when her browser prefers French and in English otherwise. The connection's configuration is checked before the consent starts.
- **The secret is never stored readable**: only a hash of it is kept, with the connection, the admin who asked, the expiry and when it was used. It is never logged, never in an error, and never in the audit trail.
- **The audit trail** records `connection.credential_request.created` (who asked, for which connection, until when), `connection.credential_request.completed` (the request, the admin who asked, whether a token was replaced, and the provider account that now backs the connection when the provider's token response names one), `connection.credential_request.expired` (an unused link the sweep removed) and `connection.credential_request.revoked` (a link a newer one replaced). Opening a link writes no entry. The provider account is shown to admins only, as every audit entry is.
- **The person who follows it gains nothing in the app**: no session, no account, no page of the app beyond these. The provider's consent screen is the only thing she decides.
- **Nothing else changes**: the token is the app-scoped token automations already use (`app-scoped-tokens.md`), refreshed and reported the same way.

### What the person following the link sees

| Page                                                                        | English                                                                                                                                                                          | French                                                                                                                                                                                                 |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The link, opened                                                            | **Authorise {connection}.** {app} asks you to authorise its connection {connection} with your own account. You choose what to share on the provider's page. Button: **Continue** | **Autoriser {connection}.** {app} vous demande d'autoriser sa connexion {connection} avec votre propre compte. Vous choisissez ce que vous partagez sur la page du fournisseur. Bouton : **Continuer** |
| A used, expired, revoked or unknown link (`404`)                            | **This link no longer works.** It has been used, has expired or does not exist. Ask the person who sent it for a new one.                                                        | **Ce lien ne fonctionne plus.** Il a déjà servi, a expiré ou n'existe pas. Demandez-en un nouveau à la personne qui vous l'a envoyé.                                                                   |
| The consent cancelled or refused at the provider                            | **Authorisation cancelled.** Nothing was connected. You can open the link again while it is valid.                                                                               | **Autorisation annulée.** Rien n'a été connecté. Vous pouvez rouvrir le lien tant qu'il est valide.                                                                                                    |
| The consent could not complete (exchange failed, another browser, too late) | **The authorisation could not be completed.** Nothing was connected. Open the link again to retry.                                                                               | **L'autorisation n'a pas pu aboutir.** Rien n'a été connecté. Rouvrez le lien pour réessayer.                                                                                                          |
| The connection cannot be authorised now (its configuration is incomplete)   | **This connection cannot be authorised right now.** Tell the person who sent you the link.                                                                                       | **Cette connexion ne peut pas être autorisée pour le moment.** Prévenez la personne qui vous a envoyé le lien.                                                                                         |
| Done                                                                        | **Connection authorised.** Thank you. You can close this window.                                                                                                                 | **Connexion autorisée.** Merci. Vous pouvez fermer cette fenêtre.                                                                                                                                      |

Every page is answered with `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex` and a content security policy that loads nothing and lets the form post only to the app itself.

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                           | Status |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-CONNECTION-121 | An admin asks for a credential request on an app-scoped OAuth2 connection and is answered a link once, and someone with no session who follows it and consents connects the app, gaining no session in it           | ✅     |
| APP-AUTOMATION-CONNECTION-122 | A credential request link works once and only for its connection, and is answered 404 once used, once expired, or on another connection                                                                             | ✅     |
| APP-AUTOMATION-CONNECTION-123 | Only an admin may ask for a credential request, only on an app-scoped OAuth2 connection and for one hour to seven days, and the link is never stored in a form that can be read back                                | ✅     |
| APP-AUTOMATION-CONNECTION-124 | A read-only admin, and an admin who signed in without the passkey the app requires for admins, are answered 404 when they ask for a credential request, while an admin who may edit operations is answered the link | ✅     |
| APP-AUTOMATION-CONNECTION-125 | Opening a credential request link shows a page naming the app and the connection and uses nothing up, so a link fetched twice, or whose consent was abandoned, still connects the app from its button               | ✅     |
| APP-AUTOMATION-CONNECTION-126 | The provider address a credential request link leads to completes only in the browser that pressed its button, and stays usable there after another browser presented it                                            | ✅     |
| APP-AUTOMATION-CONNECTION-127 | A used, expired or unknown credential request link shows one page in the browser's language, English or French, answered 404 and never as a JSON error                                                              | ✅     |
| APP-AUTOMATION-CONNECTION-128 | A completed credential request leaves an audit entry naming the request, the admin who asked, whether a token was replaced and the provider account that now backs the connection, and opening the link leaves none | ✅     |
| APP-AUTOMATION-CONNECTION-129 | Asking for a new credential request link makes the earlier unused one stop working, and a link stops working once the admin who asked for it is demoted to read-only                                                | ✅     |
| APP-AUTOMATION-CONNECTION-130 | A consent refused at the provider shows the cancelled page, not an error envelope, connects nothing and leaves the link usable                                                                                      | ✅     |
| APP-AUTOMATION-CONNECTION-175 | A credential request whose body holds a name the route does not know is refused with `400` naming it, makes no link and leaves the earlier one working, and `expiresIn` bounds the link                             | ✅     |

### Unit contracts

- **The page's language** (`credential-request` pages): `fr` when the first language of `Accept-Language` is French (`fr`, `fr-FR`, `fr-CA`…), `en` for any other value and for none.
- **The claim at the callback**: two completions of one link store one token; the loser's token is discarded before any write (the repository's compare-and-set on `used_at IS NULL AND expires_at > now`).
- **The sweep** writes one `expired` entry for each unused link it removes, and none for a used one.

### Out of Scope

- A button for it in the operator console: an admin asks for the link through the API.
- Sending the link by email from the app: the admin sends it the way she talks to her client.
- Requests for per-user connections: a person connects her own account from her own session.

### Implementation References

- **Wire contract**: `src/domain/models/api/connections/connections.ts` (`connectionCredentialRequestBodySchema`, `connectionCredentialRequestResponseSchema`)
- **Routes**: beside `GET /api/connections/:name/authorize` and its callback (`src/presentation/api/connections/routes.ts`)
- **Storage**: a `connection_credential_requests` table (both dialects)
- **Decision**: DEC-1450, amended by DEC-1452 points 1 to 6
