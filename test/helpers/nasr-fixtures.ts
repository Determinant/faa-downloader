import type { NasrInput } from '../../lib/nav/nasr.ts';

export function csv(headers: string[], rows: Array<Array<string | number>>): string {
    const quote = (value: string | number) => `"${String(value).replaceAll('"', '""')}"`;
    return [headers, ...rows].map(row => row.map(quote).join(',')).join('\r\n') + '\r\n';
}

export const preferredHeaders = [
    'EFF_DATE', 'ORIGIN_ID', 'ORIGIN_CITY', 'ORIGIN_STATE_CODE', 'ORIGIN_COUNTRY_CODE',
    'DSTN_ID', 'DSTN_CITY', 'DSTN_STATE_CODE', 'DSTN_COUNTRY_CODE', 'PFR_TYPE_CODE', 'ROUTE_NO',
    'SPECIAL_AREA_DESCRIP', 'ALT_DESCRIP', 'AIRCRAFT', 'HOURS', 'ROUTE_DIR_DESCRIP', 'DESIGNATOR',
    'NAR_TYPE', 'INLAND_FAC_FIX', 'COASTAL_FIX', 'DESTINATION', 'ROUTE_STRING'
];
export const preferredSegmentHeaders = [
    'EFF_DATE', 'ORIGIN_ID', 'DSTN_ID', 'PFR_TYPE_CODE', 'ROUTE_NO', 'SEGMENT_SEQ', 'SEG_VALUE',
    'SEG_TYPE', 'STATE_CODE', 'COUNTRY_CODE', 'ICAO_REGION_CODE', 'NAV_TYPE', 'NEXT_SEG'
];
export const routeRow = {
    EFF_DATE: '2026/09/03', ORIGIN_ID: 'SBA', ORIGIN_CITY: 'SANTA BARBARA', ORIGIN_STATE_CODE: 'CA',
    ORIGIN_COUNTRY_CODE: 'US', DSTN_ID: 'SMO', DSTN_CITY: 'SANTA MONICA', DSTN_STATE_CODE: 'CA',
    DSTN_COUNTRY_CODE: 'US', PFR_TYPE_CODE: 'TEC', ROUTE_NO: 4,
    SPECIAL_AREA_DESCRIP: 'SBA TO SMO', ALT_DESCRIP: 'PQ70', DESIGNATOR: 'SBAQ12',
    ROUTE_STRING: 'KWANG CMA VNY V186 DARTS'
};
export const segmentRow = {
    EFF_DATE: '2026/09/03', ORIGIN_ID: 'SBA', DSTN_ID: 'SMO', PFR_TYPE_CODE: 'TEC', ROUTE_NO: 4,
    SEGMENT_SEQ: 5, SEG_VALUE: 'KWANG', SEG_TYPE: 'FIX', STATE_CODE: 'CA', COUNTRY_CODE: 'US',
    ICAO_REGION_CODE: 'K2', NEXT_SEG: 'CMA'
};
export const frequencyHeaders = [
    'EFF_DATE', 'FACILITY_TYPE', 'SERVICED_FACILITY', 'SERVICED_SITE_TYPE',
    'SERVICED_STATE', 'SERVICED_COUNTRY', 'FREQ', 'FREQ_USE', 'FACILITY', 'FAC_NAME', 'ARTCC_OR_FSS_ID',
    'TOWER_OR_COMM_CALL', 'PRIMARY_APPROACH_RADIO_CALL'
];
export const frequencyRow = {
    EFF_DATE: '2026/09/03', FACILITY_TYPE: 'ATCT', SERVICED_FACILITY: 'SBA',
    SERVICED_SITE_TYPE: 'AIRPORT', SERVICED_STATE: 'CA', SERVICED_COUNTRY: 'US',
    FREQ: '119.7', FREQ_USE: 'LCL/P'
};
export function recordCsv(headers: string[], rows: Record<string, string | number>[]): string {
    return csv(headers, rows.map(row => headers.map(header => row[header] ?? '')));
}
export function preferredRouteInput(overrides: Partial<NasrInput> = {}): NasrInput {
    const date = { EFF_DATE: '2026/09/03' };
    const point = { ...date, LAT_DECIMAL: 37, LONG_DECIMAL: -122 };
    const table = (row: Record<string, string | number>) => recordCsv(Object.keys(row), [row]);
    return {
        airports: table({ ...point, SITE_NO: '00001.', SITE_TYPE_CODE: 'A', ARPT_ID: 'SBA' }),
        runways: table({ ...date, SITE_NO: '00001.', SITE_TYPE_CODE: 'A', RWY_ID: '13/31' }),
        runwayEnds: table({ ...date, SITE_NO: '00001.', SITE_TYPE_CODE: 'A', RWY_ID: '13/31', RWY_END_ID: '13' }),
        fixes: table({ ...point, FIX_ID: 'TESTF', FIX_USE_CODE: 'WP' }),
        frequencies: recordCsv(frequencyHeaders, [frequencyRow]),
        navaids: table({ ...point, NAV_ID: 'TESTN', NAV_TYPE: 'VOR' }),
        airways: table({ ...date, REGULATORY: 'Y', AWY_LOCATION: 'C', AWY_ID: 'V1' }),
        airwaySegments: table({ ...date, REGULATORY: 'Y', AWY_LOCATION: 'C', AWY_ID: 'V1', POINT_SEQ: 1, FROM_POINT: 'TESTN', FROM_PT_TYPE: 'VOR', TO_POINT: '' }),
        preferredRoutes: recordCsv(preferredHeaders, [routeRow]),
        preferredRouteSegments: recordCsv(preferredSegmentHeaders, [segmentRow]),
        ...overrides
    };
}
