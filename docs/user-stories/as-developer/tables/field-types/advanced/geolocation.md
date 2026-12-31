# Geolocation Fields

> **Feature Area**: Tables - Field Types - Geolocation
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-ADVANCED-GEOLOCATION: Geolocation Fields

**As a** developer,
**I want to** define geolocation fields for coordinates,
**so that** I can store and query geographic locations.

### Configuration

```yaml
tables:
  - id: 1
    name: locations
    fields:
      - id: 1
        name: coordinates
        type: geolocation
        required: true
```

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                                                                                                                                                                                                  | Status |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-GEOLOCATION-001        | Creates a PostgreSQL POINT column for latitude/longitude storage                                                                                                                                                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-GEOLOCATION-002        | Generates a real POINT column, shown by PostgreSQL's `<->` distance operator (including nearest-neighbour ordering) working on it                                                                                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-GEOLOCATION-003        | A geolocation field gets no index: a spatial index is never derived, and distance is still computed                                                                                                                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-GEOLOCATION-004        | Generates a real POINT column, shown by PostgreSQL's `box(...) @>` containment working on it                                                                                                                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-GEOLOCATION-005        | Enforces NOT NULL and UNIQUE constraints on a POINT column (UNIQUE is implemented as an exclusion constraint)                                                                                                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-GEOLOCATION-006        | The records API stores a point given in its documented shape `{ latitude, longitude }`, as a form stores it, and reads it back in that shape; a point in another shape is refused with a 400 naming the field and the shape it takes, never a server error | ⏳     |
| APP-TABLES-FIELD-TYPES-GEOLOCATION-REGRESSION | User can complete full geolocation workflow                                                                                                                                                                                                                | ✅     |

### Implementation References
