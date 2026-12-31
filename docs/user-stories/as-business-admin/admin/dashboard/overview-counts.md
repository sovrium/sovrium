# US-ADMIN-DASHBOARD-OVERVIEW-COUNTS: Every count on the overview reads as a number and its noun

> **Feature Area**: Native Admin Dashboard — the console Overview (`/_admin`), the counts of what the app declares
> **Config reference**: `src/admin/config/components/console-dashboard-content.template.json`
> **E2E Specs**: `specs/admin/dashboard/overview-counts.spec.ts`
> **Status**: `[x]` Complete

## Overview

`US-ADMIN-DASHBOARD-OVERVIEW` owns the Overview and is at the size one story may hold; this story owns how its counts read. A count printed beside a capitalised heading word (« 1 Pages », « 1 Roles »), a fixed plural (« 1 teams ») or a store's key (« 0 s3 ») reads as configuration, not as a sentence. `ADMIN-DASHBOARD-OVERVIEW-036` and `-043` name the store in the same words.

## US-ADMIN-DASHBOARD-OVERVIEW-COUNTS: Every count on the overview reads as a number and its noun

**As a** console operator, **I want to** read each count as a number and a noun in my language, singular or plural as my language says, **so that** the overview reads as plain sentences rather than as configuration keys.

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DASHBOARD-OVERVIEW-052               | Every count on Welcome reads as a number and its noun in the operator's language, the noun singular or plural as that language's plural rule picks for the number (English: 1 singular, 0 and 2 plural; French: 0 and 1 singular, 2 plural), never a capitalised heading word: « 1 table », « 2 automations », « 1 form », « 1 bucket », « 0 pages » (« 1 table », « 2 automatisations », « 1 formulaire », « 1 bucket », « 0 page »), the roles counted « roles » (« rôles »), and beneath them « 1 field » (« 1 champ »), « 1 team » (« 1 équipe ») and « 0 banni » in French | ✅     |
| ADMIN-DASHBOARD-OVERVIEW-053               | The overview names the store in words, never by its key: the Buckets card reads « 1 local · 0 on S3 · + 1 built-in » and the Files stored figure « 1 local · 0 on S3 » (« 1 en local · 0 sur S3 · + 1 par défaut », « 1 en local · 0 sur S3 »)                                                                                                                                                                                                                                                                                                                                  | ✅     |
| ADMIN-DASHBOARD-OVERVIEW-COUNTS-REGRESSION | An operator reads every overview count as a number and its noun, and the store in words, in English then French                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                           | Spec file                                       |
| ------------------------------------------------------- | ----------------------------------------------- |
| ADMIN-DASHBOARD-OVERVIEW-052, -053 + -COUNTS-REGRESSION | `specs/admin/dashboard/overview-counts.spec.ts` |

### Implementation References

- **Surface**: `src/admin/config/components/console-dashboard-content.template.json`
- **Read**: `GET /api/admin/attention`, which words the counts in the reader's console language
- **Sibling story**: `US-ADMIN-DASHBOARD-OVERVIEW` in `overview.md`
