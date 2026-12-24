# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Sovrium configuration (app.yaml + config/), rendered by the Sovrium binary on shadcn/ui base-nova; there is no hand-written front-end.

## Users

A small team opening a product to its first users: the members who pick the next signups and send their invites, the admin who also deletes them and brings the old forms across, and the beta testers, who sign in only to give feedback.

## Product Purpose

A product waitlist that keeps where each signup came from, scores it, and tracks the invites.

Lumen Labs: a start-up building a team-reporting tool, running its waitlist before launch.
A public form in three short steps asks a large team one more question, keeps the campaign
and the referrer from the link without asking, and works out a priority score from the
answers. Behind a sign-in, the results count the signups, a grid lists them by score, and
the team sends invites in waves and follows them on a board. Around the waitlist sit the
other forms a launch needs: a partner waitlist behind a password, beta feedback after a
mailed sign-in link, a pilot open in two countries, the closed private beta and a draft.

## Capabilities and Constraints

- **Tables** (4): waitlist_responses, invites, partner_responses, beta_feedback_responses
- **Pages** (11): results (`/`), signups (`/waitlist_responses`), invites (`/invites`),
  invites board (`/invites/board`), all forms (`/all-forms`), partners (`/partner_responses`),
  beta feedback (`/beta_feedback_responses`), privacy (`/privacy`, public), launch note
  (`/launch`, public), sign-in, and a sign-in link by email (`/sign-in/link`)
- **Forms** (6): waitlist (`/forms/waitlist`, public, three steps), partners (shared
  password), beta-feedback (sign-in, one question at a time), pilot (two countries),
  private-beta (closed), enterprise (draft)
- **Automations** (4): mark-invited, notify-team, confirm-signup, post-signup
- **Languages**: English and German, for the waitlist
- **Singletons**: auth, design, languages
- **Static assets**: `public/` (served at the site root): the waitlist cover, its short video and its sharing card

Every page, table and automation of lumen-labs is declared in its configuration and run by the Sovrium binary; there is no application code to change.

## Brand Commitments

The product is named lumen-labs. Copy addresses the reader as "you".

## Evidence on Hand

Not recorded yet. Record real content, data and assets with their paths; do not invent customers, testimonials, figures or claims.
