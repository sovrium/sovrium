# Map

> **Feature Area**: Pages - Data Components
> **Schema**: `src/domain/models/app/pages/components/component-types/data/map/fields.ts`, `src/domain/models/process-env/map-tiles.ts`
> **E2E Specs**: `specs/pages/data-components/data-map/map.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

A `map` places one pin per record at its `geolocation` value, names each pin by a label field, colours it by a select or status option when asked, and clusters nearby pins. A list twin of every record is always rendered. Tiles come from the operator variable `MAP_TILES_URL`; unset, a neutral grid basemap is drawn and no tile request leaves the server.

---

## US-PAGES-DATA-COMPONENTS-DATA-MAP-MAP: Map

**As a** developer whose records have a place,
**I want to** draw the records of a table, or of one of its views, as pins on a map, with a list twin and a click that opens the record,
**so that** a reader can find a site, a client or a delivery by where it is, with a keyboard as well as a pointer, and without the app calling a tile provider nobody chose.

### Configuration

```yaml
pages:
  - name: sites
    path: /sites
    components:
      - type: map
        dataSource: { table: sites, view: open-sites }
        locationField: location
        labelField: name
        colorField: status
        onPinClick: { action: openSheet, component: site-drawer }
        center: { lat: 46.6, lng: 2.4 }
        zoom: 5
        height: 480
```

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                                                    | Status |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-DATA-MAP-001 | Draw one pin per located record of the table and list every record in the twin                                                                               | ✅     |
| APP-PAGES-DATA-MAP-002 | Draw only the records a view keeps when bound to that view                                                                                                   | ✅     |
| APP-PAGES-DATA-MAP-003 | Open the record in the named drawer from the pin card and put the record in the address                                                                      | ✅     |
| APP-PAGES-DATA-MAP-004 | Request no tile from any server when the operator has set no MAP_TILES_URL                                                                                   | ✅     |
| APP-PAGES-DATA-MAP-005 | Let a keyboard reach every pin in list order and open its card with Enter                                                                                    | ✅     |
| APP-PAGES-DATA-MAP-006 | Draw the map in shadcn/ui's vocabulary: a ringed shell, the zoom controls as a vertical group of outline icon buttons, and each entry of the twin as an item | ✅     |
| APP-PAGES-DATA-MAP-007 | Open a pin's card on the popover surface                                                                                                                     | ✅     |

### On the shadcn/ui anatomy (`-006`, `-007`)

The map is drawn in shadcn/ui's vocabulary. Its frame, `data-slot="map"`, is a rounded shell edged by a ring in the foreground at a tenth of its strength, never a border; without tiles its ground is the muted surface ruled in the border colour. The zoom controls are a `button-group` in the vertical orientation holding two outline icon `button`s, still named "Zoom in" and "Zoom out". A cluster is counted in a `badge`. Each entry of the twin list is an `item` (`-006`). A pin's card opens as `popover-content`, on the popover surface (`-007`).

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/map/fields.ts`
- **Schema**: `src/domain/models/process-env/map-tiles.ts`
- **E2E Spec**: `specs/pages/data-components/data-map/map.spec.ts`

## Regression Tests

| Spec ID                         | Workflow                                                               | Status |
| ------------------------------- | ---------------------------------------------------------------------- | ------ |
| `APP-PAGES-DATA-MAP-REGRESSION` | A reader finds a site on the map, by pointer or keyboard, and opens it | `[x]`  |

---

## Coverage Summary

| User Story                            | Title | Spec Count       | Status   |
| ------------------------------------- | ----- | ---------------- | -------- |
| US-PAGES-DATA-COMPONENTS-DATA-MAP-MAP | Map   | 7 + 1 regression | Complete |
