// xpath ships browser DOM types. These are the selectors used with xmldom here.
declare module 'xpath' {
    import type { Attr, Element, Node } from '@xmldom/xmldom';

    function select(query: `${string}/@${string}`, node: Node): Attr[];
    function select(query: string, node: Node): Element[];
    function select1(query: `string(${string})`, node: Node): string;
    function select1(query: string, node: Node): Element | undefined;

    const xpath: { select: typeof select; select1: typeof select1 };
    export default xpath;
}
