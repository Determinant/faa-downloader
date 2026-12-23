import { buildFingerprint, isRecord, readJson, readCachedJson, recordCachedJson } from '../shared/build-cache.ts';
import { digest, validBounds } from './glide-delivery.ts';
import { GLIDE_RULES, GLIDE_VERSION, ALL_RASTER_ROLES, OPTIONAL_VECTOR_ROLES, VECTOR_ROLES, type GlideChunk, type ResolvedRegion } from './glide-model.ts';

/** Bump deliberately when changed analysis semantics make saved results invalid.
 * Performance-only edits do not invalidate checkpoints or change public v1. */
export const GLIDE_ANALYSIS_REVISION = 3;
// Advance independently when the optimistic cover or terrain prechecks change.
const PRECHECK_REVISION = 1;

export function glideAnalysisIdentity(analysisRevision = GLIDE_ANALYSIS_REVISION): string {
    // Hash explicit metadata to retain the existing snapshot/receipt format.
    // No source files participate in this identity.
    return buildFingerprint({ version: GLIDE_VERSION, analysisRevision });
}

/** Only pre-search checks (cover presence and terrain rejections) still
 * have revision 1 semantics. Never promote an older candidate or search miss. */
export function glideAnalysisProfiles(rastersOnly = false) {
    const current = { implementation: glideAnalysisIdentity(rastersOnly ? PRECHECK_REVISION : GLIDE_ANALYSIS_REVISION), rules: GLIDE_RULES };
    if (!rastersOnly) return [current];
    const { areaSimplificationM: _, ...previousRules } = GLIDE_RULES;
    return GLIDE_VERSION === 1 && PRECHECK_REVISION === 1 &&
        buildFingerprint(GLIDE_RULES) === '5c75a8e1a70f4f52e0d65bc281f8551d9353b79ef24f512cf91836cecfcae868' ?
        [current, { implementation: 'cd4afcbc8f991234b98e8a43cb16343d21963f53818cfe9a6bb5e9f236c051e9', rules: previousRules }] : [current];
}

/** Only evidence dates used by cover reconciliation affect screening. All
 * source dates still belong in provenance. legacyDates permits an exact, verified
 * adoption of checkpoints written before irrelevant dates were omitted. */
export function glideSourceIdentity(region: ResolvedRegion, rastersOnly = false, legacyDates = false) {
    return { bounds: region.bounds, coverageBounds: region.coverageBounds,
        sources: Object.fromEntries([...ALL_RASTER_ROLES, ...OPTIONAL_VECTOR_ROLES, ...(rastersOnly ? [] : VECTOR_ROLES)].map(role =>
            [role, (region.sources[role] ?? []).map(({ sha256, bytes, date, obstacleSource, buildingSource, roadSource, groundSource }) =>
                ({ sha256, bytes, date: legacyDates || ['landcover', 'canopy', 'fineLandcover', 'ground'].includes(role) ? date : undefined,
                    obstacleSource, buildingSource, roadSource, groundSource }))])) };
}

/** Current key first, then only explicitly compatible historical formats. */
export function glideAnalysisInputs(region: ResolvedRegion, versions: readonly string[], rastersOnly = false) {
    const dates = rastersOnly ? [false, true] : [false];
    const fingerprints = [...new Set(glideAnalysisProfiles(rastersOnly).flatMap(profile => dates.map(legacyDates =>
        buildFingerprint({ version: GLIDE_VERSION, ...profile, versions, ...glideSourceIdentity(region, rastersOnly, legacyDates) }))))];
    return (chunk: GlideChunk) => fingerprints.map(fingerprint => rastersOnly ?
        { groundFingerprint: fingerprint, chunk } : { regionFingerprint: fingerprint, chunk, analysisRevision: GLIDE_ANALYSIS_REVISION });
}

/** A grid ID names a bucket, not the analyzed part of it. Old receipts can
 * still show geometry in preview, but cannot establish coverage by themselves. */
export async function glideCheckpointReceipt(file: string) {
    const receipt = await readJson(`${file}.build.json`);
    if (!isRecord(receipt) || receipt.schemaVersion !== 1 || !digest(receipt.inputSha256) || !digest(receipt.outputSha256)) return;
    const { inputSha256, outputSha256, inputs } = receipt;
    if (inputs === undefined) return { inputSha256, outputSha256 };
    if (!isRecord(inputs) || buildFingerprint(inputs) !== inputSha256 || !isRecord(inputs.chunk) ||
        !validBounds(inputs.chunk.bounds) || typeof inputs.chunk.id !== 'string') return;
    const ground = digest(inputs.groundFingerprint);
    if (ground === digest(inputs.regionFingerprint) || !ground && !Number.isInteger(inputs.analysisRevision)) return;
    return { inputSha256, outputSha256, id: inputs.chunk.id, bounds: inputs.chunk.bounds,
        ground, analysisRevision: inputs.analysisRevision };
}

/** Called under the build lock. Promote verified legacy receipts without
 * rewriting completed analysis. Missing, changed or corrupt inputs are misses. */
export async function readGlideAnalysis<T>(file: string, inputs: readonly Record<string, unknown>[]): Promise<T | undefined> {
    const keys = inputs.map(buildFingerprint);
    const receiptFile = `${file}.build.json`, receipt = await readJson(receiptFile);
    if (!isRecord(receipt) || typeof receipt.inputSha256 !== 'string' || !keys.includes(receipt.inputSha256)) return;
    const value = await readCachedJson<T>(file, receiptFile, receipt.inputSha256);
    if (value !== undefined && (receipt.inputSha256 !== keys[0] || buildFingerprint(receipt.inputs ?? null) !== keys[0])) {
        await recordCachedJson(file, receiptFile, inputs[0]);
    }
    return value;
}
