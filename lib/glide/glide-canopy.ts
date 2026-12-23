import { buildFingerprint } from '../shared/build-cache.ts';
import { cachedGlideSource, glideFetchText } from './glide-download.ts';
import { downloadUserAgent, downloadFile } from '../shared/http-download.ts';
import { downloadGlideWindow, glideNativeWindow } from './glide-raster-download.ts';
import { inspectGlideRaster } from './glide-sources.ts';
import { gdalCommand } from '../shared/gdal.ts';
import type { Bounds, ResolvedAsset } from './glide-model.ts';

// Science TCC retains estimates on agricultural land. Processed NLCD TCC
// masks pasture/cropland to zero and cannot screen trees in those fields.
const ENDPOINT = 'https://imagery.geoplatform.gov/iipp/rest/services/Vegetation/USFS_EDW_Science_TCC_CONUS/ImageServer';
const ARCHIVES = 'https://data.fs.usda.gov/geodata/rastergateway/treecanopycover/';
export type GlideCanopyService = { year: number; revision: string;
    srs: string; origin: [number, number]; spacing: [number, number] } &
    ({ id: number } | { archive: string; member: string; etag: string });

type CanopyCatalog = {
    features: { attributes: { objectid: number; name: string; category: number; beginyear: number; endyear: number } }[];
    exceededTransferLimit?: boolean;
};
type RasterInfo = {
    pixelSizeX: number; pixelSizeY: number; bandCount: number; pixelType: string;
    extent: { xmin: number; ymin: number; xmax: number; ymax: number; spatialReference: { latestWkid?: number; wkid?: number } };
};

type ProjectionParameter = { id?: { authority: string; code: number }; value: number; unit: string };

function latestCanopy(catalog: CanopyCatalog) {
    const entries = catalog?.features?.map(feature => feature.attributes);
    if (catalog?.exceededTransferLimit || !entries?.length || entries.some(entry =>
        !entry || !Number.isSafeInteger(entry.objectid) || entry.category !== 1 ||
        !Number.isInteger(entry.beginyear) || entry.endyear !== entry.beginyear ||
        !/^science_tcc_conus_/i.test(entry.name ?? ''))) {
        throw new Error('Incomplete USFS Science tree-canopy catalog');
    }
    entries.sort((a, b) => b.beginyear - a.beginyear);
    const latest = entries[0];
    if (entries[1]?.beginyear === latest.beginyear || latest.beginyear < 2023 || latest.beginyear > new Date().getUTCFullYear()) {
        throw new Error('Expected a unique annual USFS Science tree-canopy raster');
    }
    return latest;
}

export function parseGlideCanopyService(catalog: CanopyCatalog, info: RasterInfo): GlideCanopyService {
    const latest = latestCanopy(catalog), extent = info?.extent;
    // Inspect the locked raster, not the service's Web Mercator display grid.
    if (info?.pixelSizeX !== 30 || info?.pixelSizeY !== 30 || info?.bandCount !== 1 || info?.pixelType !== 'U16' ||
        (extent?.spatialReference?.latestWkid ?? extent?.spatialReference?.wkid) !== 102008 ||
        ![extent?.xmin, extent?.ymin, extent?.xmax, extent?.ymax].every(Number.isFinite) ||
        extent.xmin >= extent.xmax || extent.ymin >= extent.ymax) {
        throw new Error('Expected USFS Science tree canopy on its original 30 m Albers grid');
    }
    return { id: latest.objectid, year: latest.beginyear, revision: buildFingerprint({ latest, info }),
        srs: 'ESRI:102008', origin: [extent.xmin + 15, extent.ymax - 15], spacing: [30, -30] };
}

// The public Science image service can require a token. The Forest Service
// also publishes unmasked annual Science data in a different native Albers grid.
async function discoverScienceArchive(): Promise<GlideCanopyService> {
    const page = await glideFetchText(`${ARCHIVES}index.php`);
    const files = [...page.matchAll(/docs\/(v(\d{4})-\d+)\/science_tcc_conus_\2_\1_wgs84\.zip/g)];
    const year = Math.max(...files.map(match => Number(match[2])));
    const latest = files.filter(match => Number(match[2]) === year);
    if (latest.length !== 1 || year < 2025 || year > new Date().getUTCFullYear()) {
        throw new Error('Expected one current USFS Science TCC CONUS archive');
    }
    const archive = ARCHIVES + latest[0][0];
    const metadata = await fetch(archive, { method: 'HEAD', signal: AbortSignal.timeout(30_000) });
    const etag = metadata.headers.get('etag');
    if (!metadata.ok || metadata.headers.get('accept-ranges') !== 'bytes' || !etag || !/^"[^"\r\n]+"$/.test(etag)) {
        throw new Error('USFS Science archive requires byte ranges and a strong ETag');
    }
    const member = `science_tcc_conus_wgs84_${latest[0][1]}_${year}0101_${year}1231.tif`;
    return { archive, member, etag, year, revision: buildFingerprint({ archive, member, etag }),
        srs: '+proj=aea +lat_1=29.5 +lat_2=45.5 +lat_0=23 +lon_0=-96 +datum=WGS84 +units=m +no_defs',
        origin: [0, 0], spacing: [30, -30] };
}

export async function discoverGlideCanopy(): Promise<GlideCanopyService> {
    const query = new URL(`${ENDPOINT}/query`);
    query.search = new URLSearchParams({ f: 'json', where: 'category=1',
        outFields: 'objectid,name,beginyear,endyear,category,resolution', returnGeometry: 'false' }).toString();
    const catalog = JSON.parse(await glideFetchText(query.href));
    if (catalog?.error?.code === 499) return discoverScienceArchive();
    const id = latestCanopy(catalog).objectid;
    return parseGlideCanopyService(catalog, JSON.parse(await glideFetchText(`${ENDPOINT}/${id}/info?f=json`)));
}

async function validateCanopy(candidate: string, [west, south, east, north]: Bounds, archive: boolean) {
    await inspectGlideRaster(candidate, 'canopy');
    const info = JSON.parse(await gdalCommand('gdalinfo', ['-json', '-noct', '-norat', candidate]));
    const crs = info.stac?.['proj:projjson'], conversion = crs?.conversion;
    const expected = [[8821, archive ? 23 : 40], [8822, -96], [8823, archive ? 29.5 : 20],
        [8824, archive ? 45.5 : 60], [8826, 0], [8827, 0]];
    const nativeCrs = crs?.base_crs?.id?.authority === 'EPSG' && crs.base_crs.id.code === (archive ? 4326 : 4269) &&
        conversion?.method?.id?.authority === 'EPSG' && conversion.method.id.code === 9822 &&
        conversion.parameters?.length === expected.length && expected.every(([code, value]) =>
            conversion.parameters.some((p: ProjectionParameter) => p.id?.authority === 'EPSG' && p.id.code === code &&
                p.value === value && p.unit === (code < 8826 ? 'degree' : 'metre')));
    if (!nativeCrs || info.size?.[0] !== (east - west) / 30 || info.size?.[1] !== (north - south) / 30 ||
        info.bands?.[0]?.type !== (archive ? 'Byte' : 'UInt16') || info.bands?.[0]?.noDataValue !== 255 ||
        !info.geoTransform?.every((value: number, i: number) =>
            Math.abs(value - [west, 30, 0, north, 0, -30][i]) < 1e-6)) {
        throw new Error('USFS canopy export changed pixel alignment, resolution, or numeric format');
    }
}

/** Existing numeric estimates only: no photographs, CV or national raster download. */
export async function downloadGlideCanopy(service: GlideCanopyService, bounds: Bounds,
    cache: string, refresh = false, command = gdalCommand): Promise<ResolvedAsset[]> {
    const window = await glideNativeWindow(bounds, service, cache), assets: ResolvedAsset[] = [];
    const description = { name: `USFS Science TCC ${service.year} (unmasked 30 m subset)`, date: `${service.year}-12-31`,
        revision: service.revision, attribution: 'USDA Forest Service Science Tree Canopy Cover; public domain' };
    if ('archive' in service) {
        return [await cachedGlideSource(cache, { kind: 'science-tcc-archive-v1', service, window },
            { ...description, url: service.archive }, 'tif', async file => {
                await downloadGlideWindow(command, service, window, file);
                await validateCanopy(file, window, true);
            }, refresh)];
    }
    const span = 4096 * 30;
    for (let north = window[3]; north > window[1]; north -= span) {
        for (let west = window[0]; west < window[2]; west += span) {
            const east = Math.min(west + span, window[2]), south = Math.max(north - span, window[1]);
            const width = Math.round((east - west) / 30), height = Math.round((north - south) / 30);
            const url = new URL(`${ENDPOINT}/exportImage`);
            url.search = new URLSearchParams({ f: 'image', bbox: [west, south, east, north].join(','),
                bboxSR: '102008', imageSR: '102008', size: `${width},${height}`, format: 'tiff',
                pixelType: 'U16', interpolation: 'RSP_NearestNeighbor', compression: 'LZ77',
                noData: '255', adjustAspectRatio: 'false', renderingRule: JSON.stringify({ rasterFunction: 'None' }),
                mosaicRule: JSON.stringify({ mosaicMethod: 'esriMosaicLockRaster', lockRasterIds: [service.id],
                    mosaicOperation: 'MT_FIRST' }) }).toString();
            assets.push(await cachedGlideSource(cache, { kind: 'science-tcc-v1', service, url: url.href }, {
                ...description, url: url.href
            }, 'tif', file => downloadFile(url.href, file, { userAgent: downloadUserAgent('glide'),
                validate: candidate => validateCanopy(candidate, [west, south, east, north], false)
            }).then(() => undefined), refresh));
        }
    }
    return assets;
}
