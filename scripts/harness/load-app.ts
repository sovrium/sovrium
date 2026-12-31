/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The app under load in `measure-load.ts`, inline rather than a `src/templates/` config.
 *
 * Deliberately not a headless template such as `src/templates/backend`: a
 * template is a product surface that changes for product reasons, and a
 * measurement whose subject moves underneath it cannot be compared to anything.
 * This schema is owned by the measurement, so a change to it is a deliberate
 * change to the experiment.
 *
 * It lives apart from `measure-load.ts` only so `load-app.test.ts` can validate
 * it without running a measurement (that file runs `main()` when imported).
 *
 * SIGN-UP IS OPENED HERE, EXPLICITLY. The harness provisions every simulated
 * client through `POST /api/auth/sign-up/email` (a session that can sign in;
 * directory rows seeded around sign-up cannot), so it needs sign-up open, and
 * the engine's default is closed (`400 EMAIL_PASSWORD_SIGN_UP_DISABLED`). The
 * E2E harness does the same for every config it boots from a file
 * (`specs/fixtures/auth-policy.ts`: "a spec that signs up through one of them
 * states `allowSignUp: true` in that file itself"). `load-app.test.ts` pins it.
 */
export const LOAD_APP_SCHEMA = {
  name: 'load-tier',
  version: '1.0.0',
  auth: { allowSignUp: true, strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'items',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'body', type: 'long-text' },
        {
          id: 3,
          name: 'status',
          type: 'single-select',
          options: ['Planning', 'Active', 'Completed'],
        },
      ],
    },
  ],
}
