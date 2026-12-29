import { parse } from "css-what";
import { type AnyNode, Document, type Element, isTag } from "domhandler";
import { DomUtils, parseDocument } from "htmlparser2";
import { describe, expect, it } from "vitest";

import * as CSSselect from "../src/index.js";
import type { Adapter } from "../src/types.js";

describe(":scope and the context", () => {
    it("should not change a parsed selector compiled with an array context", () => {
        const dom = parseDocument('<div id="a"><p></p></div>');
        const [a] = CSSselect.selectAll<AnyNode, Element>("#a", dom);
        const token = parse(":scope div");

        // An array context lets `:scope div` match the context element itself.
        expect(CSSselect.compile(token, {}, [a])(a)).toBe(true);
        expect(CSSselect.compile(token, {}, [dom, a])(a)).toBe(true);
        expect(CSSselect.compile(token, {}, a)(a)).toBe(false);
    });

    it.each([
        [":scope html", []],
        [":is(:scope html)", []],
        [":nth-child(1 of :scope html)", []],
        [":alias", []],
        ["html:not(:scope html)", ["html"]],
        [":is(:scope body)", ["body"]],
    ])(
        "should not match the root element of a Document as its own descendant (%s)",
        (selector, expected) => {
            const dom = parseDocument("<html><body></body></html>");
            const page = parseDocument("<p></p>");
            const contexts = [dom, [dom], [dom, page], [dom, page.children[0]]];

            for (const context of contexts) {
                expect(
                    CSSselect.selectAll<AnyNode, Element>(selector, dom, {
                        context,
                        pseudos: { alias: ":scope html" },
                    }).map((element) => element.name),
                ).toStrictEqual(expected);
            }
        },
    );

    it("should match a custom `:scope` as its own descendant", () => {
        const dom = parseDocument("<div></div>");
        const options = { context: [dom], pseudos: { scope: "div" } };
        for (const selector of [":scope div", ":is(:scope div)"]) {
            expect(CSSselect.selectAll(selector, dom, options)).toHaveLength(1);
        }
    });

    it("should follow a replaced element in a one-element context", () => {
        const dom = parseDocument(
            '<div id="a"><p id="pa"></p></div><div id="b"><p id="pb"></p></div>',
        );
        const [a, b] = CSSselect.selectAll<AnyNode, Element>("#a, #b", dom);
        const context = [a];
        const compiled = CSSselect.compile<AnyNode, Element>(
            ":scope > p",
            {},
            context,
        );
        function ids() {
            return CSSselect.selectAll<AnyNode, Element>(compiled, dom).map(
                (element) => element.attribs["id"],
            );
        }

        expect(ids()).toStrictEqual(["pa"]);
        context[0] = b;
        expect(ids()).toStrictEqual(["pb"]);
    });

    it.each([true, false])(
        "should match the root element of the Document in the context (cacheResults: %s)",
        (cacheResults) => {
            const html =
                '<div class="a" id="r"><div class="a" id="m"><p class="b"></p></div></div>';
            const documentA = parseDocument(html);
            const documentB = parseDocument(html);
            const [rootA, middleA] = CSSselect.selectAll<AnyNode, Element>(
                "#r, #m",
                documentA,
            );
            const [rootB, middleB] = CSSselect.selectAll<AnyNode, Element>(
                "#r, #m",
                documentB,
            );
            const elements = [rootA, middleA, rootB, middleB];
            function matches(isMatch: (element: AnyNode) => boolean) {
                return elements.filter((element) => isMatch(element));
            }

            for (const [selector, inA, inB, mixed] of [
                [":scope", [rootA], [middleB], [rootA, middleB]],
                [
                    ".a:has(:is(:scope .b))",
                    [rootA, middleA],
                    [rootB, middleB],
                    elements,
                ],
            ]) {
                for (const [node, expected] of [
                    [middleB, inB],
                    [documentA, inA],
                ] as const) {
                    const query = CSSselect.compile<AnyNode, Element>(
                        selector as string,
                        { cacheResults },
                        [node],
                    );
                    expect(matches(query)).toStrictEqual(expected);
                }

                // A Document next to an element, replaced by an element later.
                const nodes: AnyNode[] = [documentA, middleB];
                const mixedQuery = CSSselect.compile<AnyNode, Element>(
                    selector as string,
                    { cacheResults },
                    nodes,
                );
                expect(matches(mixedQuery)).toStrictEqual(mixed);
                const elementsOnly = matches(
                    CSSselect.compile<AnyNode, Element>(
                        selector as string,
                        { cacheResults },
                        [middleA, middleB],
                    ),
                );
                expect(elementsOnly).toContain(middleA);
                nodes[0] = middleA;
                expect(matches(mixedQuery)).toStrictEqual(elementsOnly);
            }
        },
    );

    it("should compare a Document parent with the adapter's equals", () => {
        const html = '<div id="r"></div>';
        const [rootA] = parseDocument(html).children;
        const documentA = rootA.parent as Document;
        const [rootB] = parseDocument(html).children;
        const [outside] = parseDocument("<i></i>").children;
        // `getParent` wraps a Document in a new node on each call.
        const originals = new WeakMap<AnyNode, AnyNode>();
        const adapter: Adapter<AnyNode, Element> = {
            ...DomUtils,
            isTag,
            getParent(node) {
                const parent = DomUtils.getParent(node);
                if (!(parent instanceof Document)) return parent;
                const wrapper = new Document(parent.children);
                originals.set(wrapper, parent);
                return wrapper;
            },
            equals: (a, b) =>
                (originals.get(a) ?? a) === (originals.get(b) ?? b),
        };

        for (const context of [[documentA], [outside, documentA]]) {
            const compiled = CSSselect.compile<AnyNode, Element>(
                ":scope",
                { adapter },
                context,
            );
            expect([compiled(rootA), compiled(rootB)]).toStrictEqual([
                true,
                false,
            ]);
        }
    });

    it("should follow the context through :nth-child(of S) and aliases", () => {
        const dom = parseDocument(
            '<div id="w"><section id="s">x<span></span></section></div><p id="o"></p>',
        );
        const [wrapper, section, outside] = CSSselect.selectAll<
            AnyNode,
            Element
        >("#w, #s, #o", dom);

        for (const shouldCacheResults of [true, false]) {
            const options = {
                cacheResults: shouldCacheResults,
                relativeSelector: false,
                pseudos: { here: ":scope", selected: ":scope" },
            };

            for (const selector of [
                // The :has() result cache.
                ":has(:nth-child(1 of :scope))",
                ":has(:here)",
                // A built-in alias reaching an overridden pseudo.
                ":has(:checked)",
                // The cached descendant step inside :has().
                ":has(> :nth-child(1 of :scope):contains(x) span)",
                ":has(> :here:contains(x) span)",
                ":has(> :checked:contains(x) span)",
            ]) {
                const context = [outside];
                const compiled = CSSselect.compile<AnyNode, Element>(
                    selector,
                    options,
                    context,
                );
                expect(compiled(wrapper)).toBe(false);
                context[0] = section;
                expect(
                    CSSselect.compile<AnyNode, Element>(
                        selector,
                        options,
                        context,
                    )(wrapper),
                ).toBe(true);
                expect(
                    compiled(wrapper),
                    `${selector} (cacheResults: ${shouldCacheResults})`,
                ).toBe(true);
            }
        }
    });

    it("should follow the context through a custom alias that escapes :scope", () => {
        const dom = parseDocument(
            '<div id="w"><section id="s">x<span></span></section></div><p id="o"></p>',
        );
        const [wrapper, section, outside] = CSSselect.selectAll<
            AnyNode,
            Element
        >("#w, #s, #o", dom);
        // `\6f` is `o`, so the alias is `:scope` without the word in it.
        const options = {
            relativeSelector: false,
            pseudos: Object.defineProperty({}, "here", {
                value: String.raw`:sc\6f pe`,
            }),
        };

        for (const selector of [
            ":has(:here)",
            ":has(> :here:contains(x) span)",
        ]) {
            const context = [outside];
            const compiled = CSSselect.compile<AnyNode, Element>(
                selector,
                options,
                context,
            );
            expect(compiled(wrapper)).toBe(false);
            context[0] = section;
            expect(compiled(wrapper)).toBe(true);
        }
    });

    it("should not read the parents of elements when the scope is an element", () => {
        const dom = parseDocument(`<div>${"<p></p>".repeat(10)}</div>`);
        const [root] = dom.children as Element[];
        let parentReads = 0;
        const compiled = CSSselect.compile<AnyNode, Element>(
            ":scope",
            {
                adapter: {
                    ...DomUtils,
                    isTag,
                    getParent(node) {
                        // Compiling reads the parent of the context node.
                        if (node !== root) parentReads++;
                        return DomUtils.getParent(node);
                    },
                },
            },
            [root],
        );

        for (const element of root.children) compiled(element);
        expect(parentReads).toBe(0);
    });

    it("should resolve :scope in an alias or in `of S` inside :has() against the query scope", () => {
        const dom = parseDocument('<div id="s"><i></i></div>');
        const [div] = dom.children as Element[];
        function ids(
            selector: string,
            options: CSSselect.Options<AnyNode, Element> = {},
        ) {
            return CSSselect.selectAll<AnyNode, Element>(selector, dom, {
                ...options,
                context: div.children,
                pseudos: { here: ":scope" },
            }).map((element) => element.attribs["id"]);
        }

        expect(ids(":has(> :scope)")).toStrictEqual(["s"]);
        for (const selector of [
            ":has(> :here)",
            ":has(> :nth-child(1 of :scope))",
        ]) {
            expect(ids(selector, { relativeSelector: false })).toStrictEqual([
                "s",
            ]);
            // Only a written `:scope` keeps the added scope off, as before.
            expect(ids(selector)).toStrictEqual([]);
        }
    });

    it("should read as many parents with several context elements as with one", () => {
        const depth = 50;
        const dom = parseDocument(
            `<body><div>${"<div><span></span>".repeat(depth)}${"</div>".repeat(depth)}</div><div></div></body>`,
        );
        // Context elements below the root get the added `:scope`.
        const [top, other] = (dom.children[0] as Element).children as Element[];
        function parentReads(context: Element[]) {
            let count = 0;
            CSSselect.selectAll<AnyNode, Element>(
                "div:has(> i) span",
                context,
                {
                    context,
                    adapter: {
                        ...DomUtils,
                        isTag,
                        getParent(node) {
                            count++;
                            return DomUtils.getParent(node);
                        },
                    },
                },
            );
            return count;
        }

        expect(parentReads([top, other])).toBeLessThanOrEqual(
            2 * parentReads([top]),
        );
    });

    it("should match nothing once a one-element context is emptied, also with a custom equals", () => {
        const dom = parseDocument("<section><i></i></section>");
        const [section] = dom.children as Element[];
        const [inner] = section.children as Element[];
        const context = [inner];
        const query = CSSselect.compile<AnyNode, Element>(
            ":has(> :scope)",
            {
                relativeSelector: false,
                adapter: {
                    ...DomUtils,
                    isTag,
                    equals: (a, b) => a.type === b.type && a === b,
                },
            },
            context,
        );

        expect(query(section)).toBe(true);
        context.pop();
        expect(query(section)).toBe(false);
        context.push(inner);
        expect(query(section)).toBe(true);
    });

    it("should not read the context for each `:scope` when compiling", () => {
        const dom = parseDocument(`<body>${"<p></p>".repeat(40)}</body>`);
        function tagChecks(size: number) {
            let count = 0;
            const selector = Array.from(
                { length: size },
                (_, index) => `:scope > a${index}`,
            ).join(", ");
            CSSselect.compile<AnyNode, Element>(
                selector,
                {
                    adapter: {
                        ...DomUtils,
                        isTag(node): node is Element {
                            count++;
                            return isTag(node);
                        },
                    },
                },
                (dom.children[0] as Element).children.slice(0, size),
            );
            return count;
        }

        expect(tagChecks(40)).toBeLessThanOrEqual(2 * tagChecks(20) + 2);
    });

    it("should not read the context when its first element matches `:scope`", () => {
        const dom = parseDocument(`<html>${"<p></p>".repeat(64)}</html>`);
        const [root] = dom.children as Element[];
        function tagChecks(size: number) {
            let count = 0;
            const result = CSSselect.selectOne<AnyNode, Element>(
                ":scope",
                dom,
                {
                    adapter: {
                        ...DomUtils,
                        isTag(node): node is Element {
                            count++;
                            return isTag(node);
                        },
                    },
                    context: [root, ...root.children.slice(0, size)],
                },
            );
            expect(result).toBe(root);
            return count;
        }

        expect(tagChecks(64)).toBe(tagChecks(8));
    });

    it("should compile nested `of S` arguments in linear time", () => {
        const dom = parseDocument("<div><p></p></div>");
        const [div] = dom.children as Element[];
        // Counts the lookups of user pseudo-classes while compiling.
        function lookups(depth: number) {
            let count = 0;
            const pseudos = new Proxy(
                { x: () => true },
                {
                    get(target, key, receiver) {
                        count++;
                        return Reflect.get(target, key, receiver);
                    },
                    has(target, key) {
                        count++;
                        return Reflect.has(target, key);
                    },
                    getOwnPropertyDescriptor(target, key) {
                        count++;
                        return Reflect.getOwnPropertyDescriptor(target, key);
                    },
                },
            );
            let selector = "b";
            for (let level = 0; level < depth; level++) {
                selector = `:has(:nth-child(1 of ${selector}):x c)`;
            }
            CSSselect.compile(selector, { pseudos }, div.children);
            return count;
        }

        expect(lookups(40)).toBeLessThanOrEqual(2 * lookups(20) + 2);
    });

    it("should keep :scope descendants strict inside :has()", () => {
        // `:scope span` needs a span inside the scope, not the scope itself.
        const root = parseDocument("<span><b></b></span>").children[0];
        expect(
            CSSselect.compile<AnyNode, Element>(
                parse(":has(:is(:scope span b))"),
                {},
                [root],
            )(root),
        ).toBe(false);
        const html = parseDocument(
            "<html><head></head><body><b></b></body></html>",
        ).children[0];
        expect(
            CSSselect.selectAll(":scope:has(:is(:scope html b)) b", [html]),
        ).toHaveLength(0);
        expect(
            CSSselect.selectAll(":scope:has(:is(:scope body b)) b", [html]),
        ).toHaveLength(1);
    });

    it("should keep the :has() anchor when the user defines :scope", () => {
        const dom = parseDocument('<div id="d"><p></p></div>');
        function ids(selector: string, isScope: (element: Element) => boolean) {
            return CSSselect.selectAll<AnyNode, Element>(selector, dom, {
                pseudos: { scope: isScope },
            }).map((element) => element.attribs["id"]);
        }

        expect(ids("div:has(> p)", () => false)).toStrictEqual(["d"]);
        expect(
            ids("div:has(> :scope)", (element) => element.name === "p"),
        ).toStrictEqual(["d"]);
    });

    it("should anchor a parsed :has() argument that starts with a descendant combinator", () => {
        const dom = parseDocument('<div id="d"><a></a></div>');
        const selector = parse(":has(b)");
        const [[, descendant, a]] = parse("b a");
        // Parsing never starts a `:has()` argument with a descendant combinator.
        Object.assign(selector[0][0], { data: [[descendant, a]] });

        expect(
            CSSselect.selectAll<AnyNode, Element>(selector, dom).map(
                (element) => element.attribs["id"],
            ),
        ).toStrictEqual(["d"]);
    });
});
