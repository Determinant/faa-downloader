import type { Artifact } from '../shared/publication.ts';
import type { CifpSource } from './cifp-source.ts';
import type { NasrGroup } from './nasr-source.ts';

type NasrSource = { group: NasrGroup; effectiveDate: string; url: string; filename: string; sha256: string };
export type NavigationProduct = Artifact & { id: string; [key: string]: unknown };
export type NavigationManifest = {
    schemaVersion: number; effectiveDate: string; generatedAt: string; source: string;
    sourceArchives: (NasrSource | CifpSource)[];
    products: NavigationProduct[];
};

export function withoutHistory({ generatedAt, products, ...edition }: NavigationManifest) {
    return { ...edition, products: products.filter(product => product.id !== 'route-history') };
}
