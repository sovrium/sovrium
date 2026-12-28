/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The parts of the built-in page of an invitation to the app
 * (`admin-invitation-routes.ts`). The page of an invitation to a customer
 * organisation is another one (`organization-invitation-page.tsx`).
 */

/** Its style. */
export const ACCEPT_INVITATION_STYLE = `
  body { font-family: system-ui, -apple-system, sans-serif; max-width: 420px; margin: 4rem auto; padding: 0 1rem; }
  h1 { font-size: 1.5rem; margin-bottom: 1rem; }
  label { display: block; margin-top: 1rem; font-weight: 500; }
  input { display: block; width: 100%; box-sizing: border-box; padding: 0.5rem; margin-top: 0.25rem; border: 1px solid #ccc; border-radius: 4px; font-size: 1rem; }
  button { margin-top: 1.5rem; padding: 0.75rem 1.25rem; background: #0c0c0c; color: white; border: none; border-radius: 4px; font-size: 1rem; cursor: pointer; width: 100%; }
  button:disabled { opacity: 0.5; cursor: not-allowed; }
  .error { margin-top: 1rem; color: #b91c1c; }
`

/**
 * The dead-end page for a link that no longer opens anything.
 *
 * An invitation can stop working while it is still sitting in someone's inbox —
 * the operator revoked it, it lapsed, or it was already accepted — and the link
 * looks identical either way. Serving the password form anyway meant the invitee
 * chose a password, submitted, and only then learned the link was dead: they had
 * to do work to be told no. The page now says so on arrival.
 *
 * Deliberately vague about WHICH of those happened, and deliberately identical
 * for a token that never existed: a page that distinguished "revoked" from
 * "unknown" would confirm to anyone guessing tokens that a particular guess had
 * once been real.
 *
 * No retry control. There is nothing the holder of a dead link can do except ask
 * the person who invited them, so that is what it says.
 */
export const renderInvitationUnavailablePage = (): string => `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex, nofollow" />
  <title>Invitation unavailable</title>
  <style>${ACCEPT_INVITATION_STYLE}</style>
</head>
<body>
  <main>
    <h1>This invitation is no longer available</h1>
    <p class="error" role="alert">This invitation link has expired or been withdrawn. Ask whoever invited you to send a new one.</p>
  </main>
</body>
</html>`
