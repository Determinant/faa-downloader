import xpath from 'xpath';
import { getElementChildren, normalizeWhitespace } from './xml-utils.ts';

const PARAGRAPH_NODE_NAMES = new Set([
    'P', 'P2', 'FP', 'FP-1', 'FP-2', 'FP-DASH', 'FP1-2', 'PSPACE'
]);

function getParagraphNodes(sectionNode) {
    return getElementChildren(sectionNode)
        .filter(node => PARAGRAPH_NODE_NAMES.has(node.nodeName));
}

function definitionTerm(paragraph, definitionSection) {
    if (!definitionSection) return '';
    let first = paragraph.firstChild;
    while (first && !normalizeWhitespace(first.textContent || '')) first = first.nextSibling;
    const plainSymbol = first?.nodeType === 3 && /^[A-Z]$/.test(normalizeWhitespace(first.textContent))
        && first.nextSibling?.nodeName === 'E' && ['52', '54'].includes(first.nextSibling.getAttribute('T'));
    if (!first || (!plainSymbol && (first.nodeType !== 1 || !['I', 'em', 'E'].includes(first.nodeName)))) return '';
    if (first.nodeName === 'E' && first.getAttribute('T') !== '03') return '';
    const term = normalizeWhitespace(first.textContent).replace(/[,:.—-]$/, '').trim();
    if (!term || /[!?;]$/.test(term) || /^notes?$/i.test(term)) return '';
    const text = normalizeWhitespace(paragraph.textContent);
    const tail = text.slice(term.length).trim();
    const definingVerb = /\s+(?:means?|includes?|defines?|has (?:the )?(?:same )?meaning|refers to|is|are|specifies|indicates|consists of)\b/i;
    const verb = definingVerb.exec(text.slice(term.length));
    if (verb) {
        const prefix = text.slice(0, term.length + verb.index);
        if (prefix === term || prefix === term + ':') return term;
        // Qualifiers belong to the definition body, e.g. "Approved, unless
        // used with reference to another person, means ...".
        const suffix = prefix.slice(term.length);
        if (/^,?\s*(?:with respect to|unless|as (?:defined|used|it applies)|in\b)[\s\S]*,$/i.test(suffix)) return term;
        // Some source terms are only partly italicized or contain separate
        // subscript nodes, e.g. "Synthetic vision" + " system means ...".
        if (prefix.startsWith(term)
            && /^(?:\s+[A-Za-z][A-Za-z-]*|\s*\([A-Za-z0-9 /-]+\)|[A-Z0-9][A-Za-z0-9/]*)$/.test(suffix)) return prefix;
    }
    const definitionHeading = /^(?:[:—-]\s*$|\.\s+(?:an?|the)\b)/i.test(tail);
    return definitionHeading ? term : '';
}

function classifyMarkerToken(token) {
    if (!token) return null;

    if (/^\d+$/.test(token)) {
        return { token, kind: 'num' };
    }
    if (/^[A-Z]+$/.test(token)) {
        if (token.length === 1) return { token, kind: 'upper' };
        if (token.length === 2 && token[0] === token[1]) return { token, kind: 'upper' };
        return null;
    }
    if (/^[a-z]+$/.test(token)) {
        if (/^[ivx]$/.test(token)) return { token, kind: 'ambig' };
        if (token.length === 1) return { token, kind: 'lower' };
        // A word such as "civil" uses only Roman digits but is not a numeral.
        if (/^m{0,3}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})$/.test(token)) {
            return { token, kind: 'roman' };
        }
        if (token.length === 2 && token[0] === token[1]) return { token, kind: 'lower' };
        return null;
    }

    return null;
}

function looksLikePhoneNumberTail(text) {
    const tail = normalizeWhitespace(text);
    return /^\d{3}[-\s]\d{4}\b/.test(tail);
}

function isLikelyParagraphListMarker({ token, kind, style, tail }) {
    const body = normalizeWhitespace(tail);
    if (kind === 'num') {
        if (token.length > 3) return false;
        // Avoid classifying phone-number prose such as "(202) 267-1000".
        if (token.length >= 3 && /^\d/.test(body)) return false;
        if (looksLikePhoneNumberTail(body)) return false;
    }

    // Dot/paren markers should be concise list tokens; avoid abbreviations.
    if (style === 'dot' && kind !== 'roman' && !/^\d+$/.test(token) && token.length > 2) {
        return false;
    }

    return true;
}

function parseParagraphMarkerSequence(text) {
    const raw = normalizeWhitespace(text);
    if (!raw) return null;

    const markers = [];
    let remainder = raw;

    while (true) {
        const match = remainder.match(/^(?:\(([A-Za-z0-9]+)\)|([A-Za-z0-9]+)[.)])/);
        if (!match) break;

        const token = match[1] || match[2];
        const style = match[1] ? 'paren' : 'dot';
        const marker = classifyMarkerToken(token);
        if (!marker) return markers.length ? { markers } : null;

        const after = remainder.slice(match[0].length);
        // Spaced compounds occur too, e.g. "(c) (1)" in § 91.146. Only
        // consume a new child marker, not a parenthetical in the body.
        const child = after.match(/^\s*\(([A-Za-z0-9]+)\)/)?.[1];
        const spacedChild = (child === '1' && ['lower', 'ambig'].includes(marker.kind))
            || (child === 'i' && marker.kind === 'num')
            || (child === 'A' && ['roman', 'ambig'].includes(marker.kind));
        const compound = after.startsWith('(') || (style === 'paren' && spacedChild)
            || (/^[A-Za-z0-9]+[.)]/.test(after) && !/^[A-Za-z]\.[A-Za-z]\./.test(remainder));
        const validBoundary = compound || /^(?:\s+|[—-]|$)/.test(after)
            || (style === 'paren' && /^\.(?:\s|$)/.test(after));
        if (!validBoundary) break;

        if (!isLikelyParagraphListMarker({ token, kind: marker.kind, style, tail: after })) {
            return markers.length ? { markers } : null;
        }

        markers.push({ ...marker, label: match[0] });
        if (!compound) break;
        remainder = after.trimStart();
    }

    return markers.length ? { markers } : null;
}

function isNextLowerToken(prevToken, token) {
    const a = (prevToken || '').toLowerCase();
    const b = (token || '').toLowerCase();
    if (!/^[a-z]$/.test(a) || !/^[a-z]$/.test(b)) return false;
    return b.charCodeAt(0) === a.charCodeAt(0) + 1;
}

function romanToInt(token) {
    const s = (token || '').toUpperCase();
    if (!/^[IVXLCDM]+$/.test(s)) return null;
    const values = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
    let total = 0;
    for (let i = 0; i < s.length; i++) {
        const cur = values[s[i]];
        const next = values[s[i + 1]] || 0;
        if (!cur) return null;
        if (cur < next) total -= cur;
        else total += cur;
    }
    return total;
}

function isNextRomanToken(prevToken, token) {
    const a = romanToInt(prevToken);
    const b = romanToInt(token);
    if (a === null || b === null) return false;
    return b === a + 1;
}

function resolveAmbiguousMarkerKind(token, stack, currentDepth) {
    const currentToken = (token || '').toLowerCase();
    const prevEntry = currentDepth > 0 ? stack[currentDepth - 1] : null;
    const prevKind = prevEntry ? prevEntry.kind : null;

    if (!prevEntry) return 'lower';

    // Numeric and Roman siblings introduce a Roman sub-list: (1) -> (i),
    // while a Roman sibling continues that same list: (ii) -> (iii).
    if (prevKind === 'num' || prevKind === 'roman') return 'roman';

    // A single i/v/x is ambiguous. Treat it as alphabetic only when it
    // actually continues the preceding alphabetic sequence, such as h -> i.
    // b -> i, c -> i, etc. are the common Roman-subparagraph form.
    if (prevKind === 'lower') {
        return isNextLowerToken(prevEntry.token, currentToken) ? 'lower' : 'roman';
    }

    if (prevKind === 'upper' || prevKind === 'italic-num' || prevKind === 'italic-roman') {
        // Common CFR pattern: (iv) ... (A) ... (B) ... then continue with (v).
        for (let i = currentDepth - 1; i >= 1; i--) {
            const ancestor = stack[i - 1];
            if (ancestor.kind !== 'roman') continue;
            if (isNextRomanToken(ancestor.token, currentToken) || ancestor.token.toLowerCase() === currentToken) {
                return 'roman';
            }
            break;
        }
    }

    return 'lower';
}

function rankForKind(kind, mode) {
    // CFR lists reuse numbers and Roman numerals in italics below (A).
    if (kind === 'italic-num') return 5;
    if (kind === 'italic-roman') return 6;
    if (kind === 'ambig') kind = 'lower';
    // Mode A: (a) -> (1) -> (i) -> (A)
    if (mode === 'lower-first') {
        if (kind === 'lower') return 1;
        if (kind === 'num') return 2;
        if (kind === 'roman') return 3;
        if (kind === 'upper') return 4;
        return 9;
    }

    // Mode B/default: (1) -> (a) -> (i) -> (A)
    if (kind === 'num') return 1;
    if (kind === 'lower') return 2;
    if (kind === 'roman') return 3;
    if (kind === 'upper') return 4;
    return 9;
}

function isItalicMarker(paragraph, token) {
    let node = paragraph.firstChild;
    if (node?.nodeType === 3 && /^\s*\(?\s*$/.test(node.textContent)) node = node.nextSibling;
    if (!node || !(node.nodeName === 'I' || node.nodeName === 'em'
        || (node.nodeName === 'E' && node.getAttribute('T') === '03'))) return false;
    const value = normalizeWhitespace(node.textContent);
    return value === token || value === '(' + token + ')';
}

function continuesRomanList(stack, token, previous, next) {
    return stack.some(item => item.kind === 'roman' && isNextRomanToken(item.token, token))
        || (next?.kind === 'roman' && isNextRomanToken(token, next.token))
        || (token === 'i' && next?.kind === 'upper')
        || /[:—-]$/.test(normalizeWhitespace(previous?.textContent || ''));
}

function advanceParagraphMarker(marker, state) {
    if (marker.kind === 'ambig') {
        marker = {
            ...marker,
            kind: resolveAmbiguousMarkerKind(marker.token, state.stack, state.currentDepth)
        };
    }

    const { stack } = state;
    const prevKind = state.currentDepth > 0 ? stack[state.currentDepth - 1].kind : null;
    if (!state.mode && prevKind) {
        if (prevKind === 'lower' && marker.kind === 'num') state.mode = 'lower-first';
        if (prevKind === 'num' && marker.kind === 'lower') state.mode = 'num-first';
    }

    const rank = rankForKind(marker.kind, state.mode);
    const prevRank = prevKind ? rankForKind(prevKind, state.mode) : null;

    let depth = 1;
    if (state.currentDepth === 0) {
        depth = 1;
    } else if (marker.kind === prevKind) {
        depth = state.currentDepth;
    } else {
        let sameKindDepth = 0;
        for (let i = state.currentDepth; i >= 1; i--) {
            if (stack[i - 1].kind === marker.kind) {
                sameKindDepth = i;
                break;
            }
        }

        if (sameKindDepth > 0 && rank <= prevRank) {
            depth = sameKindDepth;
        } else if (prevRank !== null && rank > prevRank) {
            depth = state.currentDepth + 1;
        } else {
            let ancestor = 0;
            for (let i = state.currentDepth; i >= 1; i--) {
                const ancestorRank = rankForKind(stack[i - 1].kind, state.mode);
                if (ancestorRank < rank) {
                    ancestor = i;
                    break;
                }
            }
            depth = ancestor + 1;
        }
    }

    state.stack.length = Math.max(0, depth - 1);
    state.stack.push({ kind: marker.kind, token: marker.token });
    state.currentDepth = Math.max(1, depth);
    return state.currentDepth;
}

function assignParagraphStructure(sectionOut) {
    const paragraphs = getParagraphNodes(sectionOut);
    const subject = normalizeWhitespace(xpath.select1('string(./SUBJECT)', sectionOut));
    let sectionDefinitionContext = /definitions?|terms used|abbreviations|symbols/i.test(subject);
    const newState = () => ({ stack: [], currentDepth: 0, mode: null });
    let state = newState();
    let definition = null;
    let definitionBlock = false;
    let definitionBlockKind = null;
    let previous = null;

    for (const [index, paragraph] of paragraphs.entries()) {
        paragraph.removeAttribute('LEVEL');
        paragraph.removeAttribute('MARKERS');
        paragraph.removeAttribute('DEFINITION-TERM');
        const text = normalizeWhitespace(paragraph.textContent);
        const parsed = parseParagraphMarkerSequence(text);
        const first = parsed?.markers[0];
        const next = first?.kind === 'ambig'
            ? parseParagraphMarkerSequence(paragraphs[index + 1]?.textContent || '')?.markers[0] : null;

        if (definition && parsed) {
            const parentKind = first.kind === 'ambig' ? 'lower' : first.kind;
            const continuesChild = definition.children.stack.some(item => item.kind === parentKind
                && (isNextLowerToken(item.token, first.token)
                    || (parentKind === 'num' && Number(first.token) > Number(item.token))));
            const resumesParent = !continuesChild
                && definition.parent.stack.some(item => item.kind === parentKind
                    && (isNextLowerToken(item.token, first.token)
                        || (parentKind === 'num' && Number(first.token) > Number(item.token))));
            // Check the saved outer sequence before interpreting i/v/x as
            // Roman. A continued Roman list or an explicit list introduction
            // still belongs to the term, even when the outer letter matches.
            const continuesRoman = first.kind === 'ambig'
                && continuesRomanList(definition.children.stack, first.token, previous, next);
            if (resumesParent && !continuesRoman) {
                first.kind = parentKind;
                state = definition.parent;
                definition = null;
                definitionBlock = false;
                // Mixed headings such as "Applicability and definitions" do
                // not keep later operational paragraphs inside this list.
                sectionDefinitionContext = false;
            } else if (first.kind === 'ambig' && (!definition.children.currentDepth || continuesRoman)) {
                first.kind = 'roman';
            }
        }

        const active = definition ? definition.children : state;
        if (first && isItalicMarker(paragraph, first.token)) {
            if (first.kind === 'num' && active.stack.some(item => item.kind === 'upper')) first.kind = 'italic-num';
            if (['roman', 'ambig'].includes(first.kind) && active.stack.some(item => item.kind === 'italic-num')) {
                first.kind = 'italic-roman';
            }
        }
        // After (h)(2), (i) can resume the alphabetic sequence or begin
        // (h)(2)(i). Look at the enclosing list and neighboring clauses.
        if (first?.kind === 'ambig' && active.stack.some(item => item.kind === 'lower'
            && isNextLowerToken(item.token, first.token))) {
            first.kind = continuesRomanList(active.stack, first.token, previous, next) ? 'roman' : 'lower';
        }
        const blockKind = first?.kind === 'ambig'
            ? resolveAmbiguousMarkerKind(first.token, state.stack, state.currentDepth) : first?.kind;
        if (!definition && blockKind === definitionBlockKind) definitionBlock = false;
        // Only a section heading or an explicit introduction establishes
        // definition context; ordinary prose containing "includes" cannot.
        const introduction = /^(?:\([A-Za-z0-9]+\)\s*)?(?:Definitions\b|For (?:the )?purposes? of (?:this|these)\b[\s\S]*[:—-]\s*$)/i.test(text);
        if (introduction) {
            definitionBlock = true;
            definitionBlockKind = blockKind || null;
        }
        const term = definitionTerm(paragraph, sectionDefinitionContext || definitionBlock);
        if (term) {
            paragraph.setAttribute('DEFINITION-TERM', term);
            if (!definition) {
                // Definitions following a numbered introduction belong to it,
                // e.g. the terms under § 61.1(b). Standalone lists start at 1.
                const parentDepth = previous ? Number(previous.getAttribute('LEVEL') || 0) : 0;
                definition = { level: parentDepth + 1, parent: state, children: newState() };
            }
            definition.children = newState();
            paragraph.setAttribute('LEVEL', String(definition.level));
            previous = paragraph;
            continue;
        }
        if (!parsed) {
            previous = paragraph;
            continue;
        }

        let depth = 1;
        for (const marker of parsed.markers) {
            depth = advanceParagraphMarker(marker, active);
        }
        paragraph.setAttribute('MARKERS', parsed.markers.map(marker => marker.label).join(' '));
        paragraph.setAttribute('LEVEL', String(depth + (definition ? definition.level : 0)));
        previous = paragraph;
    }
}

function splitInlineSubparagraph(pNode, outDoc) {
    const fullText = normalizeWhitespace(xpath.select1('string(.)', pNode));
    if (!pNode.hasAttribute('DEFINITION-TERM')) {
        if (!/^\([A-Za-z0-9]+\)/.test(fullText)) return false;
        if (!parseParagraphMarkerSequence(fullText)) return false;
    }

    const children = [];
    let child = pNode.firstChild;
    while (child) {
        children.push(child);
        child = child.nextSibling;
    }

    let splitNode = null;
    let splitOffset = null;

    const looksLikeCrossRefTail = tailText =>
        /^(?:of|to)\s+(?:this|that|the|paragraphs?|sections?|subparagraphs?|subsections?|part|parts|chapter|chapters|appendix|appendixes|sec\.?|§|§§|\()/i
            .test(normalizeWhitespace(tailText));
    const hasInlineSplitBoundary = prefixText => {
        const prefix = normalizeWhitespace(prefixText);
        if (!prefix) return false;
        // Inline markers should start a new clause/sentence, not a cross-reference
        // embedded in prose such as "paragraph (b)" or "through (4)".
        return /(?:[.:;!?]|[—-])(?:\s*(?:and|or))?$/i.test(prefix);
    };
    const textValue = node => {
        if (!node) return '';
        if (node.nodeType === 3 || node.nodeType === 4) return node.data || '';
        return xpath.select1('string(.)', node) || '';
    };
    const suffixFrom = (nodeIndex, offsetInNode) => {
        let text = '';
        const current = children[nodeIndex];
        if (current && (current.nodeType === 3 || current.nodeType === 4)) {
            text += (current.data || '').slice(Math.max(0, offsetInNode || 0));
        }
        for (let idx = nodeIndex + 1; idx < children.length; idx++) {
            text += textValue(children[idx]);
        }
        return text;
    };
    const prefixBefore = (nodeIndex, offsetInNode) => {
        let text = '';
        for (let idx = 0; idx < nodeIndex; idx++) {
            text += textValue(children[idx]);
        }
        if (offsetInNode > 0) {
            text += (children[nodeIndex].data || '').slice(0, offsetInNode);
        }
        return text;
    };
    const isLikelySplitMarkerToken = (token, tailText) => {
        const marker = classifyMarkerToken(token);
        if (!marker) return false;

        const tail = normalizeWhitespace(tailText);
        if (!tail || looksLikeCrossRefTail(tail)) return false;

        if (marker.kind === 'num') {
            // Inline subparagraph breaks are typically short list markers.
            if (token.length > 2) return false;
            if (/^\d/.test(tail)) return false;
            if (looksLikePhoneNumberTail(tail)) return false;
        }

        if (marker.kind === 'upper' && token.length > 1) return false;
        return true;
    };

    for (let i = 0; i < children.length; i++) {
        const n = children[i];
        if (n.nodeType !== 3) continue;
        const raw = n.data || '';
        const trimmed = raw.replace(/^\s+/, '');

        if (i > 0) {
            const lead = trimmed.match(/^\(([A-Za-z0-9]+)\)(?:\s+|[—-]\s*|$)/);
            if (lead) {
                const token = lead[1];
                const markerStart = raw.length - trimmed.length;
                const markerEnd = markerStart + lead[0].length;
                const tail = suffixFrom(i, markerEnd);
                if (isLikelySplitMarkerToken(token, tail) && hasInlineSplitBoundary(prefixBefore(i, markerStart))) {
                    splitNode = n;
                    splitOffset = markerStart;
                    break;
                }
            }
        }

        const startMarker = raw.match(/^\s*\([A-Za-z0-9]+\)(?:\s+|[—-]\s*|$)/);
        const scanFrom = startMarker ? startMarker[0].length : 0;
        const inlineRe = /(?:\s|[—-])\(([A-Za-z0-9]+)\)(?:\s+|[—-]\s*|$)/g;
        inlineRe.lastIndex = scanFrom;
        for (const inline of raw.matchAll(inlineRe)) {
            const token = inline[1];
            const markerStart = inline.index + inline[0].lastIndexOf('(');
            const markerEnd = markerStart + `(${token})`.length;
            const tail = suffixFrom(i, markerEnd);
            if (isLikelySplitMarkerToken(token, tail) && hasInlineSplitBoundary(prefixBefore(i, markerStart))) {
                splitNode = n;
                splitOffset = markerStart;
                break;
            }
        }
        if (splitNode) break;
    }

    if (!splitNode) return false;

    if (splitOffset !== null && splitOffset > 0 && splitOffset < splitNode.data.length) {
        const tail = splitNode.data.slice(splitOffset);
        splitNode.data = splitNode.data.slice(0, splitOffset);
        const tailNode = outDoc.createTextNode(tail);
        if (splitNode.nextSibling) {
            pNode.insertBefore(tailNode, splitNode.nextSibling);
        } else {
            pNode.appendChild(tailNode);
        }
        splitNode = tailNode;
    }

    const nextP = pNode.cloneNode(false);
    nextP.removeAttribute('LEVEL');
    nextP.removeAttribute('MARKERS');
    nextP.removeAttribute('DEFINITION-TERM');
    let node = splitNode;
    while (node) {
        const next = node.nextSibling;
        nextP.appendChild(node);
        node = next;
    }

    if (pNode.nextSibling) {
        pNode.parentNode.insertBefore(nextP, pNode.nextSibling);
    } else {
        pNode.parentNode.appendChild(nextP);
    }

    return true;
}

export function normalizeSectionParagraphStructure(sectionOut, outDoc) {
    assignParagraphStructure(sectionOut);
    // Keep scanning until no paragraph yields another split so newly inserted
    // sibling paragraphs are also normalized.
    let changed = true;
    while (changed) {
        changed = false;
        const paragraphs = getParagraphNodes(sectionOut);
        for (const paragraph of paragraphs) {
            if (splitInlineSubparagraph(paragraph, outDoc)) changed = true;
        }
    }

    assignParagraphStructure(sectionOut);
}
