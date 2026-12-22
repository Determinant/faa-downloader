import type { Element, Node } from '@xmldom/xmldom';
import xpath from 'xpath';
import {
    parseXml,
    getPartNumberFromHeading,
    normalizePartNumber
} from './xml-transform.ts';
import { normalizeWhitespace } from './xml-utils.ts';

function sanitizeFileComponent(value: string) {
    return String(value || '')
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .replace(/-+/g, '-');
}

export function indexFarParts(farXml: string) {
    const partNodes: Element[] = xpath.select('//PART[not(RESERVED)]', parseXml(farXml));
    const usedBasenames = new Map<string, number>();

    return partNodes.map((partNode, index) => {
        const ear = normalizeWhitespace(xpath.select1('string(./EAR)', partNode));
        const heading = normalizeWhitespace(xpath.select1('string(./HD)', partNode));
        const partNumber = normalizePartNumber(ear) ||
            getPartNumberFromHeading(heading) ||
            String(index + 1);
        const cfrTitle = partNode.getAttribute('CFR-TITLE') || '';
        const agency = partNode.getAttribute('AGENCY') || '';
        const label = agency ? `${agency} — ${cfrTitle} CFR Part ${partNumber}` : ear || `Pt. ${partNumber}`;

        const base = `part-${sanitizeFileComponent(partNumber) || String(index + 1)}`;
        const seen = usedBasenames.get(base) || 0;
        usedBasenames.set(base, seen + 1);
        const contents: Element | undefined = xpath.select1('./CONTENTS', partNode);

        return {
            index,
            ear: ear || `Pt. ${partNumber}`,
            heading,
            partNumber,
            cfrTitle,
            agency,
            label,
            sourceDescription: partNode.getAttribute('SOURCE-DESCRIPTION') || '',
            basename: seen ? `${base}-${seen + 1}` : base,
            topSections: sections(contents),
            topSubjectGroups: subjectGroups(contents),
            subparts: elements(contents, './SUBPART').map(subpart => ({
                title: normalizeWhitespace(xpath.select1('string(./HD)', subpart)),
                sections: sections(subpart),
                subjgrps: subjectGroups(subpart)
            })),
            searchEntries: searchEntries(partNode, agency ? `${label} — ${heading}` : heading)
        };
    });
}

export function seqnumIdFromSectno(sectno: string) {
    return normalizeWhitespace(sectno)
        .replace(/\u2009/g, '')
        .replace(/[§\s]/g, '');
}

function elements(node: Element | undefined, selector: string): Element[] {
    return node ? xpath.select(selector, node) : [];
}

function sections(node: Element | undefined) {
    return elements(node, './SECTNO').map(sectNode => {
        const sectno = normalizeWhitespace(xpath.select1('string(.)', sectNode));
        const subject = normalizeWhitespace(xpath.select1('string(following-sibling::SUBJECT[1])', sectNode));
        return { sectno, subject };
    }).filter(item => item.sectno);
}

function subjectGroups(node: Element | undefined) {
    return elements(node, './SUBJGRP').map(group => ({
        title: normalizeWhitespace(xpath.select1('string(./HD)', group)),
        sections: sections(group)
    }));
}

function collectTextContent(node: Node, chunks: string[] = []) {
    if (node.nodeType === 3 || node.nodeType === 4) {
        if (node.nodeValue) chunks.push(node.nodeValue);
        return chunks;
    }
    let child = node.firstChild;
    while (child) {
        collectTextContent(child, chunks);
        child = child.nextSibling;
    }
    return chunks;
}

export type FarSearchEntry = ReturnType<typeof searchEntries>[number];

function searchEntries(part: Element, partHeading: string) {
    return elements(part, './/SECTION').flatMap(section => {
        const sectno = normalizeWhitespace(xpath.select1('string(./SECTNO)', section));
        if (!sectno) return [];
        return [{
            sectno,
            subject: normalizeWhitespace(xpath.select1('string(./SUBJECT)', section)),
            partHeading,
            subpart: normalizeWhitespace(xpath.select1('string(ancestor::SUBPART[1]/HD)', section)),
            subjectGroup: normalizeWhitespace(xpath.select1('string(ancestor::SUBJGRP[1]/HD)', section)),
            text: normalizeWhitespace(collectTextContent(section).join(' '))
        }];
    });
}
