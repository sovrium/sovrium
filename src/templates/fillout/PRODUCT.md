# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Sovrium configuration (app.yaml + config/), rendered by the Sovrium binary on shadcn/ui base-nova; there is no hand-written front-end.

## Users

A small team that hires through forms: the members who screen, interview and move candidates on, the admin who also approves each hire and deletes records, the owners of the cafés who follow the figures, and the accountant who prepares the payroll.

## Product Purpose

A careers page, seven hiring forms filled from their links, and the pipeline that moves every candidate on.

Harbor & Co: a group of three cafés by the harbour, hiring staff for the season. A public
careers page links each opening to the application, which opens on a welcome screen, asks four
short steps (in English or French), and ends on a page reviewing every answer before it is sent.
A reference form, an offer form with a drawn signature, an interview booking and a short barista
quiz follow the candidate through hiring. Behind a sign-in, the team moves each candidate from
New to Hired on a grid or a board, discusses them in comments and works through its tasks.

## Capabilities and Constraints

- **Tables** (10): application_responses, candidates, reference_responses, offer_acceptance_responses, past_jobs, staff_referrals, team_members, barista_quiz_responses, interviews, tasks
- **Pages** (16): summary (`/`, where every sign-in lands and the accountant is sent on), candidates (`/candidates`), board (`/candidates/board`),
  interviews (`/interviews`), tasks (`/tasks`), applications (`/application_responses`),
  references (`/reference_responses`), offer answers (`/offer_acceptance_responses`),
  forms (`/all-forms`), quiz answers (`/quiz-answers`), new hires (`/new-hires`, the accountant's), careers (`/careers`, public), privacy (`/privacy`, public),
  two-step sign-in (`/security`), the code step (`/two-step`), sign-in
- **Forms** (7): application (`/forms/application`), reference (`/forms/reference`),
  offer-acceptance (`/forms/offer-acceptance`), book-an-interview, barista-quiz, summer-2026
  (closed), all public; staff-referral (`/forms/staff-referral`), for the team
- **Automations** (12): add-candidate, welcome-the-application, transcribe-the-voice-note, post-the-application, prepare-the-interview, request-reference, drop-forged-reference, send-the-offer, drop-forged-offer-answer, record-offer-answer, approve-the-hire, write-the-offer-letter
- **Singletons**: auth, design, languages
- **Static assets**: `public/` (served at the site root)

Every page, table and automation of harbor-co is declared in its configuration and run by the Sovrium binary; there is no application code to change.

## Brand Commitments

The product is named harbor-co. Copy addresses the reader as "you".

## Evidence on Hand

Not recorded yet. Record real content, data and assets with their paths; do not invent customers, testimonials, figures or claims.
