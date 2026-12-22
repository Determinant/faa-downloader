import { airacCycleForDate, majorCycleEffectiveDate } from '../shared/faa-effective-date.ts';
const ENROUTE_GROUPS = new Set(['AWY', 'PFR', 'DP', 'STAR']);

/** CSV_README.pdf in FAA's CSV archives specifies a 56-day cadence for these
 * enroute groups. Change notices retain the previous major cycle's rows:
 * https://nfdc.faa.gov/webContent/28DaySub/2026-10-01/README.txt
 */
export function nasrGroupEffectiveDate(cycle: string, group: string): string {
    let effective: string;
    try { effective = airacCycleForDate(cycle).effectiveDate; }
    catch { throw new Error(`Unexpected NASR effective date: ${cycle}`); }
    if (effective !== cycle) throw new Error(`Unexpected NASR effective date: ${cycle}`);
    return ENROUTE_GROUPS.has(group) ? majorCycleEffectiveDate(cycle) : cycle;
}
