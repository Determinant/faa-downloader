import { isRecord } from '../shared/build-cache.ts';

const ROOT = 'https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/ArcGIS/rest/services';
export const AIRSPACE_SOURCES = [
    { id: 'Class_Airspace', url: `${ROOT}/Class_Airspace/FeatureServer/0`, where: "CLASS IN ('B','C','D') AND TYPE_CODE = 'CLASS'" },
    { id: 'Special_Use_Airspace', url: `${ROOT}/Special_Use_Airspace/FeatureServer/0`, where: '1=1' }
] as const;
export const AIRSPACE_LIMITS = { records: 10_000, vertices: 8_000_000, sourceBytes: 256 * 1024 * 1024,
    rawBytes: 16 * 1024 * 1024, bytes: 4 * 1024 * 1024 };
export type AirspacePoint = [number, number];
export type AirspaceLimit = { reference: 'MSL' | 'AGL' | 'FL' | 'UNL'; value: number; label: string };
export type AirspaceFeature = { attributes: Record<string, unknown>; geometry: { rings: AirspacePoint[][] } };
export type AirspaceSource = { id: typeof AIRSPACE_SOURCES[number]['id']; url: string; updatedAt: number; features: AirspaceFeature[] };
export type AirspaceSnapshot = { schemaVersion: 1; checkedAt: string; sources: AirspaceSource[] };
export type AirspaceVolume = {
    id: string; name: string; kind: 'B' | 'C' | 'D' | 'SUA'; type: string; sector: string;
    floor: AirspaceLimit | null; ceiling: AirspaceLimit | null; schedule: string; remarks: string; exclusion: boolean;
    bounds: [number, number, number, number]; rings: AirspacePoint[][]; attributes: Record<string, unknown>;
};
const string = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const numeric = (value: unknown) => typeof value === 'number' ? value
    : typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : NaN;
const point = (value: unknown): value is AirspacePoint => Array.isArray(value) && value.length === 2 &&
    value.every(n => typeof n === 'number' && Number.isFinite(n)) && Math.abs(value[0]) <= 180 && Math.abs(value[1]) <= 90;

export function isAirspaceFeature(value: unknown): value is AirspaceFeature {
    return isRecord(value) && isRecord(value.attributes) && Number.isSafeInteger(value.attributes.OBJECTID) &&
        Number(value.attributes.OBJECTID) > 0 && !!string(value.attributes.NAME) && !!string(value.attributes.GLOBAL_ID) &&
        Object.values(value.attributes).every(v => v === null || typeof v === 'string' || typeof v === 'number' && Number.isFinite(v)) &&
        isRecord(value.geometry) && Array.isArray(value.geometry.rings) && value.geometry.rings.length > 0 &&
        value.geometry.rings.every(ring => Array.isArray(ring) && ring.length >= 4 && ring.every(point) &&
            ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]);
}

/** Preserve unsupported limits as unknown. SFC with an offset is AGL, never MSL. */
export function airspaceLimit(properties: Record<string, unknown>, prefix: 'LOWER' | 'UPPER'): AirspaceLimit | null {
    const code = string(properties[`${prefix}_CODE`]), unit = string(properties[`${prefix}_UOM`]);
    const value = numeric(properties[`${prefix}_VAL`]), description = string(properties[`${prefix}_DESC`]);
    if (code === 'UNLTD' && prefix === 'UPPER') return { reference: 'UNL', value: 0, label: 'Unlimited' };
    if (!Number.isFinite(value) || value < -1500 || value > 100000) return null;
    const reference = unit === 'FL' && code === 'STD' && value >= 0 && value <= 1000 ? 'FL'
        : unit === 'FT' && code === 'MSL' ? 'MSL'
        : unit === 'FT' && (code === 'SFC' || code === 'AGL') && value >= 0 ? 'AGL' : null;
    if (!reference) return null;
    const label = reference === 'FL' ? `FL${String(value).padStart(3, '0')}` : reference === 'AGL' && value === 0 ? 'SFC'
        : `${value.toLocaleString('en-US')} ft ${reference}`;
    return { reference, value, label: `${label}${description === 'TNI' ? ' (exclusive)' : description === 'ANI' ? ' (above)' : ''}` };
}

export function normalizeAirspace(source: AirspaceSource): AirspaceVolume[] {
    const ids = new Set<string>(), objects = new Set<number>();
    let vertices = 0;
    return source.features.map(feature => {
        if (!isAirspaceFeature(feature)) throw new Error(`Invalid FAA airspace geometry or attributes: ${source.id}`);
        const p = feature.attributes, kind = source.id === 'Class_Airspace' ? string(p.CLASS) : 'SUA';
        if (!['B', 'C', 'D', 'SUA'].includes(kind) || source.id === 'Class_Airspace' && p.TYPE_CODE !== 'CLASS' ||
            !['0', '1'].includes(String(p.EXCLUSION))) throw new Error('Unsupported FAA airspace class or exclusion metadata');
        const id = `${source.id}:${string(p.GLOBAL_ID)}`;
        if (ids.has(id) || objects.has(Number(p.OBJECTID))) throw new Error(`Duplicate FAA airspace identity: ${id}`);
        ids.add(id); objects.add(Number(p.OBJECTID));
        let west = 180, east = -180, south = 90, north = -90;
        for (const ring of feature.geometry.rings) for (const [longitude, latitude] of ring) {
            if (++vertices > AIRSPACE_LIMITS.vertices) throw new Error(`FAA airspace exceeds the vertex limit: ${source.id}`);
            west = Math.min(west, longitude); east = Math.max(east, longitude);
            south = Math.min(south, latitude); north = Math.max(north, latitude);
        }
        // A dateline polygon conservatively spans the world in this coarse index.
        // The profile's exact intersection keeps its wrapped geometry and holes.
        if (east - west > 180) { west = -180; east = 180; }
        return { id, name: string(p.NAME), kind: kind as AirspaceVolume['kind'],
            type: kind === 'SUA' ? string(p.TYPE_CODE) || 'SUA' : `Class ${kind}`, sector: string(p.SECTOR),
            floor: airspaceLimit(p, 'LOWER'), ceiling: airspaceLimit(p, 'UPPER'), exclusion: String(p.EXCLUSION) === '1',
            schedule: [string(p.WKHR_CODE), string(p.WKHR_RMK), string(p.TIMESOFUSE)].filter(Boolean).join(' · '),
            remarks: string(p.REMARKS), bounds: [west, south, east, north], rings: feature.geometry.rings,
            attributes: p };
    });
}

export function isAirspaceSnapshot(value: unknown): value is AirspaceSnapshot {
    return isRecord(value) && value.schemaVersion === 1 && typeof value.checkedAt === 'string' &&
        Number.isFinite(Date.parse(value.checkedAt)) && Array.isArray(value.sources) && value.sources.length === AIRSPACE_SOURCES.length &&
        value.sources.every((source, i) => isRecord(source) && source.id === AIRSPACE_SOURCES[i].id &&
            source.url === AIRSPACE_SOURCES[i].url && Number.isSafeInteger(source.updatedAt) && Number(source.updatedAt) > 0 &&
            Number(source.updatedAt) <= Date.parse(String(value.checkedAt)) && Array.isArray(source.features) &&
            source.features.length > 0 && source.features.length <= AIRSPACE_LIMITS.records && source.features.every(isAirspaceFeature));
}
