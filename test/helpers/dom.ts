import assert from 'node:assert/strict';

/** Fail at the missing selector with its name, including in a jsdom window. */
export function element<T extends Element = HTMLElement>(root: ParentNode, selector: string): T {
    const match = root.querySelector<T>(selector);
    assert.ok(match, `Missing element: ${selector}`);
    return match;
}
