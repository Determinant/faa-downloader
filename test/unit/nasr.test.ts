import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCsvRecords, parseCsvRows } from '../../lib/shared/csv.ts';
import { buildNasrProducts, type NasrInput } from '../../lib/nav/nasr.ts';
import { nasrGroupEffectiveDate } from '../../lib/nav/nasr-cycle.ts';
import { assertSafeZipEntry } from '../../lib/shared/zip.ts';
import {
    csv, preferredHeaders, preferredSegmentHeaders, routeRow, segmentRow,
    frequencyHeaders, frequencyRow, recordCsv, preferredRouteInput
} from '../helpers/nasr-fixtures.ts';

test('CSV parser handles quoted commas, escaped quotes, and embedded newlines', () => {
    const source = '"one","two"\r\n"a","comma, quote ""and"" newline\nkept"\r\n';
    assert.deepEqual(parseCsvRows(source), [
        ['one', 'two'],
        ['a', 'comma, quote "and" newline\nkept']
    ]);
    assert.deepEqual(parseCsvRecords(source), [
        { one: 'a', two: 'comma, quote "and" newline\nkept' }
    ]);
});

test('ZIP entry validation rejects traversal and pattern matching', () => {
    assert.doesNotThrow(() => assertSafeZipEntry('APT_BASE.csv'));
    for (const entry of ['../APT_BASE.csv', '/APT_BASE.csv', 'APT*.csv', '-APT_BASE.csv']) {
        assert.throws(() => assertSafeZipEntry(entry), /ZIP entry|Unsafe ZIP/);
    }
});

test('NASR normalization classifies VFR waypoints within the complete fixes product', () => {
    const effective = '2026/09/03';
    const products = buildNasrProducts({
        ...preferredRouteInput(),
        airports: csv(
            [
                'EFF_DATE', 'SITE_NO', 'SITE_TYPE_CODE', 'ARPT_ID', 'ICAO_ID', 'ARPT_NAME',
                'CITY', 'STATE_CODE', 'COUNTRY_CODE', 'FACILITY_USE_CODE', 'ARPT_STATUS',
                'LAT_DECIMAL', 'LONG_DECIMAL', 'ELEV', 'TWR_TYPE_CODE', 'CHART_NAME', 'NOTAM_ID'
            ],
            [
                [effective, '00001.', 'A', 'PAO', 'KPAO', 'PALO ALTO', 'PALO ALTO', 'CA',
                    'US', 'PU', 'O', '37.4611', '-122.115', '6.8', 'ATCT', 'SAN FRANCISCO', 'PAO'],
                [effective, '00001.', 'H', 'HPAO', '', 'PALO ALTO HELIPORT', 'PALO ALTO', 'CA',
                    'US', 'PR', 'O', '37.462', '-122.116', '7', '', 'SAN FRANCISCO', '']
            ]
        ),
        runways: csv(
            [
                'EFF_DATE', 'SITE_NO', 'SITE_TYPE_CODE', 'RWY_ID', 'RWY_LEN', 'RWY_WIDTH',
                'SURFACE_TYPE_CODE'
            ],
            [
                [effective, '00001.', 'A', '13/31', 2443, 70, 'ASPH'],
                [effective, '00001.', 'H', 'H1', 50, 50, 'CONC']
            ]
        ),
        runwayEnds: csv(
            ['EFF_DATE', 'SITE_NO', 'SITE_TYPE_CODE', 'RWY_ID', 'RWY_END_ID',
                'TRUE_ALIGNMENT', 'RIGHT_HAND_TRAFFIC_PAT_FLAG'],
            [
                [effective, '00001.', 'A', '13/31', '13', 140, 'Y'],
                [effective, '00001.', 'A', '13/31', '31', 320, 'N'],
                [effective, '00001.', 'H', 'H1', 'H1', '', ''],
                [effective, 'unrelated', 'A', '13/31', '13', 999, 'Y']
            ]
        ),
        fixes: csv(
            [
                'EFF_DATE', 'FIX_ID', 'ICAO_REGION_CODE', 'STATE_CODE', 'COUNTRY_CODE',
                'LAT_DECIMAL', 'LONG_DECIMAL', 'FIX_USE_CODE', 'CHARTS'
            ],
            [
                [effective, 'VPABC', 'K2', 'CA', 'US', '37.5', '-122.5', 'VFR  ', 'SECTIONAL'],
                [effective, 'VPLUC', 'K1', 'WY', 'US', '43.8', '-110.5', 'WP   ', 'SPECIAL IAP']
            ]
        ),
        navaids: csv(
            [
                'EFF_DATE', 'NAV_ID', 'NAV_TYPE', 'NAME', 'CITY', 'STATE_CODE', 'COUNTRY_CODE',
                'LAT_DECIMAL', 'LONG_DECIMAL', 'NAV_STATUS', 'FREQ'
            ],
            [
                [effective, 'MB', 'NDB', 'JEPOT', 'MANISTEE', 'MI', 'US', '44.27', '-86.25',
                    'OPERATIONAL IFR', '245'],
                [effective, 'MB', 'NDB', 'OLSTE', 'SAGINAW', 'MI', 'US', '43.53', '-84.08',
                    'OPERATIONAL IFR', '278']
            ]
        ),
        airways: csv(
            ['EFF_DATE', 'REGULATORY', 'AWY_LOCATION', 'AWY_ID', 'UPDATE_DATE', 'AIRWAY_STRING'],
            [
                [effective, 'Y', 'C', 'V25', '2026/08/01', 'SNS ENI'],
                [effective, 'N', 'C', 'V25', '2026/08/02', 'OAK SFO']
            ]
        ),
        airwaySegments: csv(
            [
                'EFF_DATE', 'REGULATORY', 'AWY_LOCATION', 'AWY_ID', 'POINT_SEQ', 'FROM_POINT',
                'FROM_PT_TYPE', 'TO_POINT', 'MAG_COURSE', 'MAG_COURSE_DIST',
                'MIN_ENROUTE_ALT', 'MAX_AUTH_ALT', 'AWY_SEG_GAP_FLAG'
            ],
            [
                [effective, 'Y', 'C', 'V25', 10, 'SNS', 'VOR', 'ENI', '321.5', '92.4',
                    '5000', '17500', 'N'],
                [effective, 'N', 'C', 'V25', 10, 'OAK', 'VOR', 'SFO', '270', '11',
                    '3000', '17500', 'Y']
            ]
        )
    });

    assert.equal(products.effectiveDate, '2026-09-03');
    assert.equal(products.airports.features.length, 2);
    assert.equal(new Set(products.airports.features.map(feature => feature.id)).size, 2);
    assert.equal(products.airports.features[0].properties.longestRunwayFt, 2443);
    assert.deepEqual(products.airports.features[0].properties.runways, [{
        id: '13/31',
        lengthFt: 2443,
        widthFt: 70,
        surface: 'ASPH',
        ends: [
            { id: '13', trueHeadingDeg: 140, trafficPattern: 'right' },
            { id: '31', trueHeadingDeg: 320, trafficPattern: 'left' }
        ]
    }]);
    assert.equal(products.airports.features[1].properties.longestRunwayFt, 50);
    assert.deepEqual(products.airports.features[1].properties.runways, [{
        id: 'H1',
        lengthFt: 50,
        widthFt: 50,
        surface: 'CONC',
        ends: [{ id: 'H1' }]
    }]);
    assert.equal(products.airports.features[0].properties.towered, true);
    assert.equal(products.fixes.features.length, 2);
    assert.equal(products.fixes.features[0].properties.kind, 'vfr-waypoint');
    assert.equal(products.fixes.features[0].properties.ident, 'VPABC');
    assert.equal(products.fixes.features[1].properties.kind, 'fix');
    assert.equal(products.navaids.features.length, 2);
    assert.equal(new Set(products.navaids.features.map(feature => feature.id)).size, 2);
    assert.equal(products.navaids.features[0].properties.frequency, '245');
    assert.equal(products.airways.airways.length, 2);
    assert.equal(new Set(products.airways.airways.map(airway => airway.id)).size, 2);
    assert.equal(products.airways.airways[0].regulatory, true);
    assert.deepEqual(products.airways.airways[0].points, ['SNS', 'ENI']);
    assert.equal((products.airways.airways[0].segments as any[])[0].meaFt, 5000);
    assert.equal((products.airways.airways[0].segments as any[])[0].gap, false);
    assert.equal(products.airways.airways[1].regulatory, false);
    assert.deepEqual(products.airways.airways[1].points, ['OAK', 'SFO']);
    assert.equal((products.airways.airways[1].segments as any[])[0].meaFt, 3000);
    assert.equal((products.airways.airways[1].segments as any[])[0].gap, true);
});

test('VOR station declination retains published east/west alignment and never treats missing variation as zero', () => {
    const cases: Array<[string | number, string, string, number | undefined]> = [
        [15, 'E', 'VOR/DME', 15], [10, 'W', 'VORTAC', -10], [0, '', 'VOR', 0],
        [0, 'INVALID', 'VOR', undefined], [15, 'INVALID', 'VOR', undefined],
        ['', 'E', 'VOR', undefined], [15, '', 'VOR', undefined],
        [181, 'E', 'VOR', undefined], [-15, 'E', 'VOR', undefined],
        [15, 'E', 'NDB', undefined], [15, 'E', 'VOT', undefined],
    ];
    for (const [degrees, hemisphere, type, expected] of cases) {
        const products = buildNasrProducts(preferredRouteInput({ navaids: recordCsv([
            'EFF_DATE', 'NAV_ID', 'NAV_TYPE', 'LAT_DECIMAL', 'LONG_DECIMAL', 'MAG_VARN', 'MAG_VARN_HEMIS'
        ], [{ EFF_DATE: '2026/09/03', NAV_ID: 'TEST', NAV_TYPE: type, LAT_DECIMAL: 37, LONG_DECIMAL: -122,
            MAG_VARN: degrees, MAG_VARN_HEMIS: hemisphere }]) }));
        assert.equal(products.navaids.features[0].properties.stationDeclinationDeg, expected);
    }
});

test('NASR frequency input rejects empty records, missing columns, and invalid effective dates', () => {
    for (const [frequencies, expected] of [
        [recordCsv(frequencyHeaders, []), /FRQ.csv contains no frequency records/],
        [recordCsv(frequencyHeaders.filter(field => field !== 'FREQ_USE'), [frequencyRow]), /FRQ.csv is missing FREQ_USE/],
        [recordCsv(frequencyHeaders.filter(field => field !== 'EFF_DATE'), [frequencyRow]), /missing EFF_DATE/],
        [recordCsv(frequencyHeaders, [{ ...frequencyRow, EFF_DATE: ' ' }]), /missing or mismatched effective date/],
        [recordCsv(frequencyHeaders, [{ ...frequencyRow, EFF_DATE: '2026/08/06' }]), /one effective date/]
    ] as const) {
        assert.throws(() => buildNasrProducts(preferredRouteInput({ frequencies })), expected);
    }
});

test('terminal radios are additive properties and preserve the airport records accepted by older PWAs', () => {
    const input = preferredRouteInput({ airports: recordCsv(
        ['EFF_DATE', 'SITE_NO', 'SITE_TYPE_CODE', 'ARPT_ID', 'STATE_CODE', 'COUNTRY_CODE', 'LAT_DECIMAL', 'LONG_DECIMAL'],
        [{ EFF_DATE: '2026/09/03', SITE_NO: '00001.', SITE_TYPE_CODE: 'A', ARPT_ID: 'SBA', STATE_CODE: 'CA',
            COUNTRY_CODE: 'US', LAT_DECIMAL: 34.4278, LONG_DECIMAL: -119.84 }]) });
    const legacy = buildNasrProducts(input);
    const frequencies = recordCsv(frequencyHeaders, [frequencyRow,
        ...['CD/P', 'APCH/P', 'DEP/P', 'APCH/P DEP/P'].map(FREQ_USE => ({ ...frequencyRow, FREQ: '124.3', FREQ_USE })),
        { ...frequencyRow, FACILITY_TYPE: 'RCAG', FACILITY: 'TEST RCAG', ARTCC_OR_FSS_ID: 'ZOA', FREQ: '127.95', FREQ_USE: 'TEST RCAG' }]);
    const updated = buildNasrProducts({ ...input, frequencies });
    const { terminalFrequencies, centerFrequencies, ...originalProperties } = updated.airports.features[0].properties;
    assert.deepEqual(originalProperties, legacy.airports.features[0].properties);
    assert.deepEqual((terminalFrequencies as { type: string }[]).map(record => record.type),
        ['CLEARANCE', 'APPROACH', 'DEPARTURE', 'APPROACH/DEPARTURE']);
    assert.equal('terminalFrequencies' in legacy.airports.features[0].properties, false);
    assert.deepEqual(centerFrequencies, [{ type: 'CENTER', frequencyMHz: 127.95, use: 'TEST RCAG', facilityId: 'ZOA' }]);
    assert.equal('centerFrequencies' in legacy.airports.features[0].properties, false);
    assert.deepEqual(updated.coverage.FRQ, { sourceRows: 6, exportedRows: 6, excludedRows: 0 });
});

test('required NASR tables reject missing schemas, empty input and undated rows before projection', () => {
    const valid = preferredRouteInput();
    assert.throws(() => buildNasrProducts({ ...valid, airports: valid.airports.replace('LAT_DECIMAL', 'BAD_LATITUDE') }), /missing LAT_DECIMAL/);
    for (const key of Object.keys(valid) as (keyof NasrInput)[]) {
        if (key !== 'preferredRouteSegments') assert.throws(() => buildNasrProducts({ ...valid,
            [key]: valid[key].split('\r\n')[0] + '\r\n' }), /contains no/);
        assert.throws(() => buildNasrProducts({ ...valid, [key]: valid[key].replaceAll('2026/09/03', '') }), /effective date/);
    }
});

test('NASR change notices accept the current 56-day airway and preferred-route edition', () => {
    const input = preferredRouteInput();
    for (const key of ['airports', 'runways', 'runwayEnds', 'frequencies', 'fixes', 'navaids'] as const) {
        input[key] = input[key].replaceAll('2026/09/03', '2026/10/01');
    }
    const products = buildNasrProducts(input);
    assert.equal(products.effectiveDate, '2026-10-01');
    assert.equal(products.airways.metadata.effectiveDate, '2026-10-01');
    assert.equal(products.preferredRoutes.metadata.effectiveDate, '2026-10-01');
    const previous = buildNasrProducts(preferredRouteInput());
    assert.deepEqual(products.airways.airways, previous.airways.airways);
    assert.deepEqual(products.preferredRoutes.routes, previous.preferredRoutes.routes);

    for (const key of ['airways', 'airwaySegments', 'preferredRoutes', 'preferredRouteSegments'] as const) {
        for (const date of ['2026/07/09', '2026/08/06', '2026/10/01', '2026/10/29', '']) {
            assert.throws(() => buildNasrProducts({ ...input,
                [key]: input[key].replace('2026/09/03', date) }), /effective date/);
        }
    }
    for (const key of ['airports', 'runways', 'runwayEnds', 'frequencies', 'fixes', 'navaids'] as const) {
        assert.throws(() => buildNasrProducts({ ...input,
            [key]: input[key].replace('2026/10/01', '2026/09/03') }), /effective date/);
    }
    const nextMajor = Object.fromEntries(Object.entries(input).map(([key, value]) =>
        [key, value.replaceAll('2026/10/01', '2026/10/29')])) as NasrInput;
    assert.throws(() => buildNasrProducts(nextMajor), /effective date/);
});

test('NASR group editions advance on major cycles, including across calendar years', () => {
    for (const [cycle, enroute] of [
        ['2026-08-06', '2026-07-09'],
        ['2026-09-03', '2026-09-03'],
        ['2026-10-01', '2026-09-03'],
        ['2026-10-29', '2026-10-29'],
        ['2026-12-24', '2026-12-24'],
        ['2027-01-21', '2026-12-24'],
        ['2027-02-18', '2027-02-18']
    ]) {
        for (const group of ['APT', 'FRQ', 'FIX', 'NAV']) assert.equal(nasrGroupEffectiveDate(cycle, group), cycle);
        for (const group of ['AWY', 'PFR', 'DP', 'STAR']) assert.equal(nasrGroupEffectiveDate(cycle, group), enroute);
    }
    for (const cycle of ['2026-09-04', '2026-02-30', 'bad-date']) {
        assert.throws(() => nasrGroupEffectiveDate(cycle, 'AWY'), /Unexpected NASR effective date/);
    }
});

test('excluded NASR points and dependent rows remain accounted for with source row identities', () => {
    const valid = preferredRouteInput();
    const data = buildNasrProducts({ ...valid, airports: valid.airports.replace('"37"', '""') });
    assert.equal(data.airports.features.length, 0);
    assert.deepEqual(data.coverage.APT_BASE, { sourceRows: 1, exportedRows: 0, excludedRows: 1 });
    assert.equal(data.excluded.find(row => row.table === 'APT_BASE')?.reason, 'unavailable-coordinates');
    assert.equal(data.coverage.APT_RWY.excludedRows, 1);
    assert.equal(data.coverage.APT_RWY_END.excludedRows, 1);
    for (const ledger of Object.values(data.coverage)) assert.equal(ledger.exportedRows + ledger.excludedRows, ledger.sourceRows);
});

test('preferred routes retain directional variants, coded restrictions, NAR fields, and ordered segments', () => {
    const products = buildNasrProducts(preferredRouteInput({
        preferredRoutes: recordCsv(preferredHeaders, [
            routeRow,
            { ...routeRow, ROUTE_NO: 5, DESIGNATOR: 'SBAQ13', ALT_DESCRIP: 'J110M90',
                ROUTE_STRING: 'HENER FIM V186 DARTS' },
            { ...routeRow, PFR_TYPE_CODE: 'L', DESIGNATOR: '', AIRCRAFT: 'PROPS LESS THAN 210 KTS IAS',
                HOURS: '1100-0400', ROUTE_DIR_DESCRIP: 'EAST FLOW' },
            { ...routeRow, ORIGIN_ID: 'SMO', DSTN_ID: 'SBA' },
            { EFF_DATE: routeRow.EFF_DATE, ORIGIN_ID: 'ALLEX', DSTN_ID: 'ALLRY', PFR_TYPE_CODE: 'NAR',
                ROUTE_NO: 1, NAR_TYPE: 'COMMON', INLAND_FAC_FIX: 'ALLEX', COASTAL_FIX: 'ALLRY',
                DESTINATION: 'ANDREWS', ROUTE_STRING: 'ALLEX ALLRY' }
        ]),
        preferredRouteSegments: recordCsv(preferredSegmentHeaders, [
            { ...segmentRow, SEGMENT_SEQ: 10, SEG_VALUE: 'CMA', SEG_TYPE: 'NAVAID',
                NAV_TYPE: 'VOR/DME', NEXT_SEG: 'VNY' },
            { ...segmentRow, ROUTE_NO: 5, SEG_VALUE: 'HENER', NEXT_SEG: 'FIM' },
            { ...segmentRow, PFR_TYPE_CODE: 'L', SEG_VALUE: 'LOWRT', NEXT_SEG: '' },
            segmentRow
        ])
    }));
    const { preferredRoutes } = products;
    assert.equal(products.airways.type, 'ZLayerAirways');
    assert.equal(preferredRoutes.type, 'ZLayerPreferredRoutes');
    assert.equal(preferredRoutes.metadata.effectiveDate, '2026-09-03');
    assert.equal(preferredRoutes.metadata.source, 'FAA 28-day NASR subscription');
    const [first, second, low, reverse, nar] = preferredRoutes.routes;
    assert.equal(new Set(preferredRoutes.routes.map(route => route.id)).size, 5);
    assert.equal(first.id, 'preferred-route:SBA:SMO:TEC:4');
    assert.equal(first.originId, 'SBA');
    assert.equal(first.destinationId, 'SMO');
    assert.equal(first.originCity, 'SANTA BARBARA');
    assert.equal(first.destinationState, 'CA');
    assert.equal(first.originCountry, 'US');
    assert.equal(first.routeType, 'TEC');
    assert.equal(first.routeNumber, 4);
    assert.equal(first.area, 'SBA TO SMO');
    assert.equal(first.altitude, 'PQ70');
    assert.equal(first.route, 'KWANG CMA VNY V186 DARTS');
    assert.equal(first.designator, 'SBAQ12');
    assert.equal(Object.hasOwn(first, 'aircraft'), false);
    assert.deepEqual(first.segments, [
        { sequence: 5, value: 'KWANG', type: 'FIX', state: 'CA', country: 'US',
            icaoRegion: 'K2', next: 'CMA' },
        { sequence: 10, value: 'CMA', type: 'NAVAID', state: 'CA', country: 'US',
            icaoRegion: 'K2', navaidType: 'VOR/DME', next: 'VNY' }
    ]);
    assert.equal(second.altitude, 'J110M90');
    assert.equal((second.segments as any[])[0].value, 'HENER');
    assert.equal((low.segments as any[])[0].value, 'LOWRT');
    assert.equal(low.aircraft, 'PROPS LESS THAN 210 KTS IAS');
    assert.equal(low.hours, '1100-0400');
    assert.equal(low.direction, 'EAST FLOW');
    assert.equal(reverse.id, 'preferred-route:SMO:SBA:TEC:4');
    assert.deepEqual(reverse.segments, []);
    assert.equal(nar.narType, 'COMMON');
    assert.equal(nar.inlandFix, 'ALLEX');
    assert.equal(nar.coastalFix, 'ALLRY');
    assert.equal(nar.narDestination, 'ANDREWS');
    assert.deepEqual(nar.segments, []);
});

test('preferred routes reject ambiguous joins and mismatched cycles', () => {
    const routes = (rows: Record<string, string | number>[]) => ({
        preferredRoutes: recordCsv(preferredHeaders, rows)
    });
    const segments = (rows: Record<string, string | number>[]) => ({
        preferredRouteSegments: recordCsv(preferredSegmentHeaders, rows)
    });
    const cases: [Partial<NasrInput>, RegExp][] = [
        [routes([]), /no preferred routes/],
        [routes([routeRow, routeRow]), /duplicate/],
        [routes([{ ...routeRow, DSTN_ID: '' }]), /invalid route identity/],
        [routes([{ ...routeRow, ROUTE_NO: 'bad' }]), /invalid route identity/],
        [segments([{ ...segmentRow, ROUTE_NO: 5 }]), /no parent route/],
        [segments([segmentRow, segmentRow]), /duplicate segment sequence/],
        [segments([{ ...segmentRow, SEGMENT_SEQ: '' }]), /invalid segment/],
        [segments([{ ...segmentRow, SEG_VALUE: '' }]), /invalid segment/],
        [routes([{ ...routeRow, EFF_DATE: '' }]), /missing or mismatched effective date/],
        [segments([{ ...segmentRow, EFF_DATE: '  ' }]), /missing or mismatched effective date/],
        [{ preferredRoutes: recordCsv(preferredHeaders.filter(header => header !== 'EFF_DATE'), [routeRow]) },
            /missing EFF_DATE/],
        [{ preferredRouteSegments: recordCsv(preferredSegmentHeaders.filter(header => header !== 'EFF_DATE'), [segmentRow]) },
            /missing EFF_DATE/],
        [routes([{ ...routeRow, EFF_DATE: '2026/08/06' }]), /PFR_BASE.csv.*mismatched effective date/],
        [segments([{ ...segmentRow, EFF_DATE: '2026/08/06' }]), /PFR_SEG.csv.*mismatched effective date/]
    ];
    for (const [overrides, error] of cases) {
        assert.throws(() => buildNasrProducts(preferredRouteInput(overrides)), error);
    }
});

test('airport regional association preserves the responsible ARTCC independently of radio assignments', () => {
    const frequencies = recordCsv(frequencyHeaders, [{ ...frequencyRow, FACILITY_TYPE: 'RCAG',
        FACILITY: 'TEST RCAG', ARTCC_OR_FSS_ID: 'ZOA', FREQ: '127.95', FREQ_USE: 'TEST RCAG' }]);
    for (const responsibleArtcc of ['ZLA', 'ZAN', 'ZHN', ' ZLA ', '', ' ', undefined]) {
        const airport = { EFF_DATE: '2026/09/03', SITE_NO: '00001.', SITE_TYPE_CODE: 'A', ARPT_ID: 'SBA',
            STATE_CODE: 'CA', COUNTRY_CODE: 'US', LAT_DECIMAL: 34.4278, LONG_DECIMAL: -119.84,
            ...(responsibleArtcc === undefined ? {} : { RESP_ARTCC_ID: responsibleArtcc }) };
        const products = buildNasrProducts(preferredRouteInput({
            airports: recordCsv(Object.keys(airport), [airport]), frequencies
        }));
        const properties = products.airports.features[0].properties;
        assert.equal(properties.responsibleArtcc, responsibleArtcc?.trim() || undefined);
        assert.equal(Object.hasOwn(properties, 'responsibleArtcc'), Boolean(responsibleArtcc?.trim()));
        assert.deepEqual(properties.centerFrequencies,
            [{ type: 'CENTER', frequencyMHz: 127.95, use: 'TEST RCAG', facilityId: 'ZOA' }]);
        assert.equal(properties.firId, undefined, 'an ARTCC does not establish a FIR alias');
    }
});
