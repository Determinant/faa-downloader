import fs from 'node:fs/promises';
import path from 'node:path';
import { glideAreaPolygon, readMergedPolygons } from './glide-areas.ts';
import { gdalCommand } from '../shared/gdal.ts';
import type { Bounds, GlideLandingArea } from './glide-model.ts';

type RecoverUnion = (originals: GlideLandingArea[], error: unknown, bounds?: Bounds) => Promise<GlideLandingArea[]>;

// The reference join also handles NULL unions, which have no R-tree entry.
const referenceJoin = 'SELECT geom,witness,flags FROM (SELECT a.geom,p.witness,MAX(p.flags) OVER (PARTITION BY a.fid) AS flags,ROW_NUMBER() OVER (PARTITION BY a.fid ' +
    'ORDER BY p.lengthFt DESC,p.witness) AS rank FROM areas a JOIN patches p ' +
    'ON ST_Covers(a.geom,ST_GeomFromText(p.midpoint,4326))) WHERE rank=1';

// Outward-rounded R-tree bounds only shortlist candidates. CROSS JOIN keeps the
// point → R-tree → polygon order. ST_Covers still decides the exact match.
const indexedJoin = 'WITH matched AS (SELECT a.fid AS areaId,p.witness,MAX(p.flags) OVER (PARTITION BY a.fid) AS flags,ROW_NUMBER() OVER (PARTITION BY a.fid ' +
    'ORDER BY p.lengthFt DESC,p.witness) AS rank FROM patches p ' +
    'CROSS JOIN rtree_areas_geom r ON r.minx<=p.midpointX AND r.maxx>=p.midpointX ' +
    'AND r.miny<=p.midpointY AND r.maxy>=p.midpointY ' +
    'CROSS JOIN areas a ON a.fid=r.id AND ST_Covers(a.geom,ST_GeomFromText(p.midpoint,4326))) ' +
    'SELECT a.geom,m.witness,m.flags FROM areas a LEFT JOIN matched m ON m.areaId=a.fid AND m.rank=1 ' +
    'WHERE a.geom IS NOT NULL';

export function mergeGlideLandingAreas(areas: GlideLandingArea[], directory: string) {
    return mergeGroups(areas, directory, referenceJoin);
}

export function mergeGlideLandingAreasIndexed(areas: GlideLandingArea[], directory: string, recover?: RecoverUnion) {
    return mergeGroups(areas, directory, indexedJoin, recover);
}

async function mergeGroups(areas: GlideLandingArea[], directory: string, query: string, recover?: RecoverUnion) {
    if (areas.length < 2) return areas;
    // A shrub patch cannot inherit an open field's preferred qualification.
    // Only the crop bit may differ within a group.
    const groups = Map.groupBy(areas, area => area[2] & ~1);
    if (groups.size === 1) return mergeGroup(areas, directory, query, recover);
    const merged: GlideLandingArea[] = [];
    for (const group of groups.values()) {
        const results = group.length === 1 ? group : await mergeGroup(group, directory, query, recover);
        for (const area of results) merged.push(area);
    }
    return merged;
}

async function mergeGroup(areas: GlideLandingArea[], directory: string, query: string,
    recover?: RecoverUnion): Promise<GlideLandingArea[]> {
    const work = await fs.mkdtemp(path.join(directory, 'merge-'));
    try {
        const input = path.join(work, 'patches.geojsonl'), database = path.join(work, 'areas.gpkg');
        const patches = areas.map(area => {
            const [witness, , flags] = area;
            const x = (witness[0] + witness[2]) / 2e6, y = (witness[1] + witness[3]) / 2e6;
            return JSON.stringify({ type: 'Feature', geometry: glideAreaPolygon(area), properties: {
                witness: JSON.stringify(witness), flags, lengthFt: witness[5], midpointX: x, midpointY: y, midpoint: `POINT(${x} ${y})`
            } });
        }).join('\n');
        await fs.writeFile(input, patches + '\n');
        await gdalCommand('ogr2ogr', ['-f', 'GPKG', '-nln', 'patches', '-lco', 'GEOMETRY_NAME=geom', database, input]);
        const dissolved = path.join(work, 'dissolved.gpkg');
        await gdalCommand('ogr2ogr', ['-f', 'GPKG', '-nln', 'areas', '-lco', 'GEOMETRY_NAME=geom', '-dialect', 'SQLite',
            '-sql', 'SELECT ST_Union(geom) AS geom FROM patches', '-explodecollections', '-nlt', 'POLYGON', dissolved, database]);
        await gdalCommand('ogr2ogr', ['-update', '-nln', 'areas', database, dissolved]);
        const result = path.join(work, 'merged.geojsonl');
        await gdalCommand('ogr2ogr', ['-f', 'GeoJSONSeq', '-lco', 'RS=NO', '-lco', 'COORDINATE_PRECISION=6',
            '-dialect', 'SQLite', '-sql', query, result, database]);
        const merged = await readMergedPolygons(result, recover && ((error, bounds) => recover(areas, error, bounds)));
        if (merged.length) return merged;
        if (query === indexedJoin) return await mergeGroup(areas, directory, referenceJoin);
        throw new Error('Glide area merge lost all qualifications');
    } catch (error) {
        // A NULL union has no usable polygon bounds. Its recovery is still
        // confined to this quality group; completed groups remain intact.
        if (recover) return await recover(areas, error);
        throw error;
    } finally { await fs.rm(work, { recursive: true, force: true }); }
}
