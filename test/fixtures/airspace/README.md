# FAA airspace samples

Captured 2026-12-14 from the public FAA ArcGIS services:

- `class.json`: `Class_Airspace/FeatureServer/0/query`
- `sua.json`: `Special_Use_Airspace/FeatureServer/0/query`

Root: `https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/ArcGIS/rest/services`.
Both used `f=json`, `outFields=*`, `returnGeometry=true`,
`geometry=-123,36,-120,39`, `geometryType=esriGeometryEnvelope`, `inSR=4326`,
`outSR=4326`, `resultRecordCount=5`. The class predicate was
`CLASS IN ('B','C','D')`; SUA used `1=1`.
These are unmodified five-feature source responses, including their truncation
flags. They are parser evidence, not complete regional airspace data.

`class-exclusion.json` and `sua-exclusion.json` were captured the same day from
the respective query endpoints using `OBJECTID = 281` and `OBJECTID = 43`, with
`f=json`, `outFields=*`, `returnGeometry=true` and `outSR=4326`. They retain the
San Diego VFR corridor's SFC–3,300 ft volume and the Brady Low MOA exclusion
sector's 1,500 ft AGL–6,000 ft MSL volume. These are published remaining airspace
limits, not altitude intervals to subtract from another record.

The samples retain San Francisco shelves, an alert area, MOA AGL offsets,
exclusive FL180 ceilings and raw published schedules. Source interpretation and
remaining qualification live in the [airspace guide](../../../docs/airspace.md).
