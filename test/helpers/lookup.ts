import assert from 'node:assert/strict';

export function byId<T extends { id: string }>(items: readonly T[], id: string): T {
    const match = items.find(item => item.id === id);
    assert.ok(match, `Missing id ${id} in ${items.map(item => item.id).join(', ')}`);
    return match;
}
