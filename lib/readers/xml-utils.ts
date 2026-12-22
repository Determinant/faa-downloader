import type { Element } from '@xmldom/xmldom';

export function normalizeWhitespace(value: string | null | undefined) {
    return (value || '').replace(/\s+/g, ' ').trim();
}

export function getElementChildren(node: Element) {
    const children: Element[] = [];
    let child = node.firstChild;
    while (child) {
        if (child.nodeType === 1) children.push(child as Element);
        child = child.nextSibling;
    }
    return children;
}

export function escapeRegExp(value: string) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
