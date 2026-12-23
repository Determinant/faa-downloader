import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
export const columns = 'OAS,VERIFIED STATUS,COUNTRY,STATE,CITY,LATDEC,LONDEC,DMSLAT,DMSLON,TYPE,QUANTITY,AGL,AMSL,LIGHTING,ACCURACY,MARKING,FAA STUDY,ACTION,JDATE'.split(',');
export const original = {
    OAS: '06-000001', 'VERIFIED STATUS': 'O', COUNTRY: 'US', STATE: 'CA',
    CITY: ' TEST CITY  ', LATDEC: '36.250000', LONDEC: '-116.750000',
    DMSLAT: '36 15 00.00N', DMSLON: '116 45 00.00W', TYPE: 'TOWER  ',
    QUANTITY: '1', AGL: '00000', AMSL: '-00166', LIGHTING: 'R', ACCURACY: ' 1A',
    MARKING: 'P', 'FAA STUDY': '2024AWP00001OE', ACTION: 'C', JDATE: '2024060 '
};
const csvValue = (value: string) => /[,"\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
export const record = (changes: Record<string, string> = {}) => {
    const row: Record<string, string> = { ...original, ...changes };
    return columns.map(column => csvValue(row[column])).join(',');
};
export const csv = (...rows: string[]) => `${columns.join(',')}\r\n${rows.join('\r\n')}\r\n`;
export async function setup(t: { after: (fn: () => Promise<void>) => void }) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'faa-obstacles-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    return { root, output: path.join(root, 'dist'), sourceFile: path.join(root, 'daily.zip'),
        csvFile: path.join(root, 'DOF.CSV'), destination: path.join(root, 'obstacles.geojson.gz') };
}
export async function archive(options: Awaited<ReturnType<typeof setup>>, contents: string, entry = 'DOF.CSV') {
    await fs.writeFile(path.join(options.root, entry), contents, 'latin1');
    await fs.rm(options.sourceFile, { force: true });
    await execFileAsync('zip', ['-q', options.sourceFile, entry], { cwd: options.root });
    return fs.readFile(options.sourceFile);
}
