# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Sovrium configuration (app.yaml + config/), rendered by the Sovrium binary on shadcn/ui base-nova; there is no hand-written front-end.

## Users

A small company that runs its internal requests through forms: the staff who ask, each seeing only their own requests, the managers who decide, the HR reviewer who reads every response, and whoever brings the old responses workbooks across.

## Product Purpose

An internal requests desk: staff ask for time off and equipment, a manager approves or declines, a short check is scored.

Meridian Desk: a sixty-person engineering consultancy whose staff ask for time off and
equipment through one desk. Each request is a form filled in once signed in, whose next
questions follow the answers, and lands in a grid laid out like a responses workbook. A
manager approves or declines from one list, each person follows their own requests, HR
reads every response without deciding, and an onboarding check and a timed security
refresher are scored from their right answers.

## Capabilities and Constraints

- **Tables** (7): time_off_responses, equipment_responses, onboarding_check_responses, staff_survey_responses, security_refresher_responses, onboarding_check_explanations, team_lunch_responses
- **Pages** (12): summary (`/`), approvals (`/approvals`), my requests (`/my-requests`),
  forms (`/forms`), all responses (`/responses`), the three request forms inside the desk
  (`/ask/time-off`, `/ask/equipment`, `/ask/onboarding-check`), the three responses grids
  (`/time_off_responses`, `/equipment_responses`, `/onboarding_check_responses`), sign-in
- **Forms** (7): time off, equipment, onboarding check, the 2026 staff survey (closed),
  the security refresher and its practice copy, the team lunch poll, each at
  `/forms/<name>`, all for signed-in staff
- **Automations** (8): date-time-off-decision, date-equipment-decision, count-time-off-days, notify-manager, tell-why-declined, equipment-receipt, send-lunch-poll, draft-explanations
- **Agents** (1): desk-insights, behind "Summarise the requests"
- **Singletons**: auth, design, languages
- **Static assets**: `public/` (served at the site root)

Every page, table and automation of meridian-desk is declared in its configuration and run by the Sovrium binary; there is no application code to change.

## Brand Commitments

The product is named meridian-desk. Copy addresses the reader as "you".

## Evidence on Hand

Not recorded yet. Record real content, data and assets with their paths; do not invent customers, testimonials, figures or claims.
