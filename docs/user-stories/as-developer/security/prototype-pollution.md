# Prototype Pollution Resistance

> **Feature Area**: Infrastructure - Platform-Wide Security Guarantees
> **Implementation**: `src/presentation/api/runtime/validate-request.ts`, `src/domain/models/api/tables/records.ts`, `src/application/use-cases/config/decode-app-config.ts`
> **E2E Specs**: `specs/security/prototype-pollution.spec.ts`

---

## Overview

A JSON body or a config file may name a key `__proto__` or
`constructor.prototype`. Neither key changes anything but the request that
carries it. Three independent barriers hold that, and the criteria below are
regression guards on them:

1. `JSON.parse` and `Bun.YAML.parse` create `__proto__` as an **own data
   property**; neither invokes the `__proto__` setter.
2. Every merge on both paths is spread or `Object.fromEntries`, i.e.
   `CreateDataProperty`. There is no `Object.assign`, no `deepmerge` (the
   `deepmerge-ts` dependency is imported nowhere), and no set-by-path.
3. The request schemas refuse a key the table does not declare, and
   `Schema.Struct` with `onExcessProperty: 'error'` rejects it in a config.

---

## US-SECURITY-PROTOTYPE-POLLUTION: A Polluted Key Cannot Reach `Object.prototype`

**As a** developer exposing a record API and a config file to untrusted input,
**I want to** have `__proto__` and `constructor.prototype` keys neutralised on
both the record-write and config-decode paths,
**so that** a single crafted request cannot alter the behaviour of every
subsequent request in the process.

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                          | Status |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-SECURITY-PROTO-POLLUTION-001          | A `__proto__` body carrying `id` is refused as a field the table does not declare, and later creates still pass the readonly check | ✅     |
| API-SECURITY-PROTO-POLLUTION-002          | A `__proto__` body carrying `fields` is refused as a field the table does not declare, and flat-body detection is not corrupted    | ✅     |
| API-SECURITY-PROTO-POLLUTION-003          | A `constructor.prototype` body creates no column and leaves later reads unchanged                                                  | ✅     |
| API-SECURITY-PROTO-POLLUTION-004          | A config with a top-level `__proto__` key is refused by `validate`                                                                 | ✅     |
| API-SECURITY-PROTO-POLLUTION-005          | A `__proto__` key nested in a pattern-keyed record is refused, or named, by `validate`                                             | ✅     |
| API-SECURITY-PROTO-POLLUTION-REGRESSION   | Polluted keys are neutralised on both the record and config paths                                                                  | ✅     |
| API-SECURITY-PROTO-POLLUTION-REGRESSION-2 | A `__proto__` key nested in a pattern-keyed record is refused, or named, by `validate`                                             | [ ]    |

### The oracle problem, and why the obvious one is dead

`JSON.stringify` serialises only **own enumerable** properties. A later record
would therefore **not** gain a visible `polluted` field even if
`Object.prototype` really had been polluted. Any spec asserting on response
bodies would pass regardless.

The oracle that does fire is the **`in` operator**, which this codebase uses on
caller-supplied objects in three load-bearing places:

- `records.ts:29` — `if ('fields' in obj)` chooses the flat vs canonical body shape
- `field-rules.ts:32` — `if ('id' in fields)` → 400 readonly-field
- `field-rules.ts:108` — `field.name in fields` required-field check

Polluting `Object.prototype.id` makes **every** create 400. Polluting
`Object.prototype.fields` makes every **flat** body decode to empty. So -001 and
-002 attempt exactly those two keys and then assert that an ordinary subsequent
request still behaves — a second-order oracle that collapses loudly if a
mutation ever lands.

Each is paired with a control proving the detector under test is live: the same
key supplied as an **own** property does trigger it. Inherited-versus-own on one
detector is as tight a pairing as this property admits.

The oracle is a real one: with the prototype polluted on purpose, -001 and -002 both fail.

### A polluted key nested in a pattern-keyed record (-005)

A `__proto__` key is refused at the **top level** of a config (-004), and it is
not silently accepted inside a pattern-keyed record such as `design.colors`
either (-005). A config author is told about every key the engine does not take.

### Implementation References

- **Body parse**: `src/presentation/api/runtime/validate-request.ts:52`
- **Flat/canonical detection**: `src/domain/models/api/tables/records.ts:25-31`
- **`in` on caller data**: `src/application/use-cases/tables/field-rules.ts:32,108`
- **Config decode**: `src/application/use-cases/config/decode-app-config.ts:223` (`onExcessProperty: 'error'`)
- **Silent-drop precedent + prose**: `src/domain/models/app/design/color-roles.ts:79-97`
- **Pattern-keyed records**: `src/domain/models/app/design/colors.ts`
- **E2E Spec**: `specs/security/prototype-pollution.spec.ts`

---

## Coverage Summary

| User Story                      | Title                                       | Spec Count              | Status  |
| ------------------------------- | ------------------------------------------- | ----------------------- | ------- |
| US-SECURITY-PROTOTYPE-POLLUTION | Polluted keys cannot reach Object.prototype | 5 @spec + 2 @regression | Partial |
