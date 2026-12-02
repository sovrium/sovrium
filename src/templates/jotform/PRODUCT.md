# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Sovrium configuration (app.yaml + config/), rendered by the Sovrium binary on shadcn/ui base-nova; there is no hand-written front-end.

## Users

A small practice that takes requests from people outside it: the practitioners who review intakes and book visits, the front desk who reads the visits and calls people back, and the admin who runs the practice.

## Product Purpose

A patient intake in four steps, the queue that reviews it, the visits it books, and the forms a practice runs around it.

Brightwell Clinic: a physiotherapy and sports-medicine practice taking new patients online.
A public intake asks four steps of questions, shows the pain scale only for a physiotherapy or
sports visit, skips the medical history for a returning patient, takes a photo of the
insurance card, the emergency contacts and an optional signature. Behind a sign-in, the team
reviews each intake in a shared inbox, approves or declines it, and the first visit is booked
and the consent sent for signature. Around it: a booking form, a call-back form for the front
desk, a referral form for partner doctors, seasonal sports clinics, and the staff's own forms.

## Capabilities and Constraints

- **Tables** (10): patient_intake_responses, appointments, emergency_contacts, tasks,
  assignments, team_members, quick_intake_responses, sports_clinic_signups, incident_reports,
  room_checks
- **Pages** (21): summary (`/`), to review (`/review`), all intakes (`/patient_intake_responses`),
  one intake (`/intakes/<id>`), board (`/board`), physiotherapy (`/physiotherapy`), appointments
  (`/appointments`), calendar (`/appointments/calendar`), call-backs (`/call-backs`), room check
  (`/room-check`), follow-ups (`/follow-ups`), forms (`/all-forms`), usage (`/usage`), assistant
  (`/assistant`), account (`/account`), ask the front desk (`/ask`), privacy (`/privacy`),
  sign-in, two-step, and the two signing pages
- **Forms** (9): patient-intake (public, four steps), quick-intake (public, one question per
  screen), book-a-visit (public, 45-minute visits), gp-referral (behind a password),
  winter-sports-2026 (closed), summer-sports-2027 (opens 1 May 2027), follow-up (draft),
  incident-report (staff), room-safety-check (practitioners)
- **Automations** (14): flag-urgent-intakes, notify-the-clinic, save-the-intake,
  post-the-intake, decide-urgent-intakes, welcome-approved-patient, tell-the-manager,
  reply-to-patient, name-the-visit, remind-visit, visit-summary, stamp-room-check,
  sync-team-groups, send-privacy-notice
- **Agents** (2): intake-assistant (the team, `/assistant`), front-desk (anyone, `/ask`)
- **Signing flows** (2): treatment-consent (patients), privacy-notice (new staff), each signed from an emailed link
- **Buckets** (1): intake-files, for insurance cards, signatures and PDFs
- **Singletons**: auth, design, languages
- **Static assets**: `public/` (served at the site root)

Every page, table and automation of brightwell is declared in its configuration and run by the Sovrium binary; there is no application code to change.

## Brand Commitments

The product is named brightwell. Copy addresses the reader as "you".

## Evidence on Hand

Not recorded yet. Record real content, data and assets with their paths; do not invent customers, testimonials, figures or claims.
