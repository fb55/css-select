import { type AnyNode, type Element, isTag } from "domhandler";
import { DomUtils, parseDocument } from "htmlparser2";
import { describe, expect, it } from "vitest";

import * as CSSselect from "../src/index.js";
import type { Adapter, CompiledQuery } from "../src/types.js";

describe(":scope with cached results and nested runs", () => {
    it("should not reuse cached descendant results after the context changes", () => {
        const dom = parseDocument(
            '<div id="w"><div id="a"><p><b></b><span id="sa"></span></p></div><div id="b"><p><b></b><span id="sb"></span></p></div></div><div id="c"></div>',
        );
        const [wrapper, a, b, c] = CSSselect.selectAll<AnyNode, Element>(
            "#w, #a, #b, #c",
            dom,
        );
        const context = [a];
        const compiled = CSSselect.compile<AnyNode, Element>(
            ":scope p:has(b) span",
            {},
            context,
        );
        function ids() {
            return CSSselect.selectAll<AnyNode, Element>(compiled, dom).map(
                (element) => element.attribs["id"],
            );
        }

        expect(ids()).toStrictEqual(["sa"]);
        context[0] = b;
        expect(ids()).toStrictEqual(["sb"]);
        // Emptying the context and filling it again.
        context.pop();
        expect(ids()).toStrictEqual([]);
        context.push(a);
        expect(ids()).toStrictEqual(["sa"]);

        // Inside :has(), the same step depends on both the anchor and the context.
        const hasContext = [a];
        const hasCompiled = CSSselect.compile<AnyNode, Element>(
            "div:has(:scope p:has(b) span)",
            {},
            hasContext,
        );
        expect(hasCompiled(wrapper)).toBe(true);
        hasContext[0] = c;
        expect(hasCompiled(wrapper)).toBe(false);
        hasContext[0] = a;
        expect(hasCompiled(wrapper)).toBe(true);
        hasContext.pop();
        expect(hasCompiled(wrapper)).toBe(false);
        hasContext.push(a);
        expect(hasCompiled(wrapper)).toBe(true);
    });

    it.each([
        [true, true],
        [true, false],
        [false, true],
        [false, false],
    ])(
        "should keep the :has() anchor when a matcher runs the same query again (cacheResults: %s, relativeSubselectors: %s)",
        (cacheResults, relativeSubselectors) => {
            const dom = parseDocument(
                "<main><article><p><i></i></p></article><aside><p><b></b></p></aside></main>",
            );
            const [main] = dom.children as Element[];
            const [article, aside] = main.children as Element[];
            const query: CompiledQuery<Element> = CSSselect.compile<
                AnyNode,
                Element
            >(
                ":has(:not(:scope) > :visit)",
                {
                    cacheResults,
                    relativeSubselectors,
                    relativeSelector: false,
                    pseudos: {
                        visit: (node) =>
                            node.name === "b" ||
                            (node.name === "i" && query(aside)),
                    },
                },
                [main],
            );

            expect([query(article), query(aside)]).toStrictEqual([true, true]);
        },
    );

    it("should keep cached descendant results apart when the adapter runs the same query again", () => {
        const dom = parseDocument("<main><article>x<b></b></article></main>");
        const [main] = dom.children as Element[];
        const [article] = main.children as Element[];
        let isNested = false;
        const query: CompiledQuery<Element> = CSSselect.compile<
            AnyNode,
            Element
        >(
            ":has(:not(:scope):contains(x) b)",
            {
                relativeSelector: false,
                adapter: {
                    ...DomUtils,
                    isTag,
                    getText(node) {
                        if (node === article && !isNested) {
                            isNested = true;
                            query(article);
                            isNested = false;
                        }
                        return DomUtils.textContent(node);
                    },
                },
            },
            [main],
        );

        expect([
            query(main),
            query(article),
            query(main),
            query(article),
        ]).toStrictEqual([true, false, true, false]);
    });

    it("should not read an unfinished cached result when the adapter runs the same query again", () => {
        const dom = parseDocument(
            "<main><article><p>x<b></b></p></article></main>",
        );
        const [main] = dom.children as Element[];
        const [article] = main.children as Element[];
        let isCalled = false;
        let nested: boolean | undefined;
        const query: CompiledQuery<Element> = CSSselect.compile<
            AnyNode,
            Element
        >(
            ":has(* :is(:scope:contains(x) b))",
            {
                relativeSelector: false,
                adapter: {
                    ...DomUtils,
                    isTag,
                    getText(node) {
                        if (node === main && !isCalled) {
                            isCalled = true;
                            nested = query(article);
                        }
                        return DomUtils.textContent(node);
                    },
                },
            },
            [main],
        );

        expect([query(main), nested]).toStrictEqual([true, true]);
    });

    it("should not cache scope-dependent results for a Document that isn't an object", () => {
        const dom = parseDocument("<main><p>x<b></b></p></main>");
        const [main] = dom.children as Element[];
        const handle = "#document";
        function unwrap(node: AnyNode) {
            return (node as unknown) === handle ? dom : node;
        }
        const adapter: Adapter<AnyNode, Element> = {
            ...DomUtils,
            isTag: (node): node is Element =>
                (node as unknown) !== handle && isTag(node),
            getChildren: (node) => DomUtils.getChildren(unwrap(node)),
            getText: (node) => DomUtils.textContent(unwrap(node)),
            getParent: (node) => {
                const parent = DomUtils.getParent(node);
                return parent === dom ? (handle as unknown as Element) : parent;
            },
        };

        const context = [main, handle as unknown as AnyNode];
        const query = CSSselect.compile<AnyNode, Element>(
            ":has(:is(:scope:contains(x) b))",
            { adapter, relativeSelector: false },
            context,
        );
        expect(query(main)).toBe(true);
        // The handle becomes the first context node after compiling.
        context.reverse();
        expect(query(main)).toBe(true);
        context.pop();
        expect(query(main)).toBe(true);
        context[0] = null as unknown as AnyNode;
        expect(query(main)).toBe(false);
    });

    it("should follow the scope when selectAll removes nested elements from the context", () => {
        const [wrap, aside] = parseDocument(
            "<div><main><b></b></main></div><aside></aside>",
        ).children as Element[];
        const [main] = wrap.children;
        const context = [wrap, main, aside];
        const query = CSSselect.compile<AnyNode, Element>(
            ":has(:scope:is(div main) b)",
            { context },
        );

        expect(query(wrap)).toBe(true);
        CSSselect.selectAll("b", context);
        expect(context).toStrictEqual([wrap, aside]);
        expect(query(wrap)).toBe(false);
    });

    it.each([true, false])(
        "should not reuse descendant results of another :has() anchor with relativeSubselectors (cacheResults: %s)",
        (cacheResults) => {
            const dom = parseDocument("<main><div><i><b></b></i></div></main>");
            const [main] = dom.children as Element[];
            const [div] = main.children as Element[];
            const compiled = CSSselect.compile<AnyNode, Element>(
                ":has(:is(:scope:is(> i) b))",
                { relativeSubselectors: true, cacheResults },
                div.children,
            );

            expect([
                compiled(div),
                compiled(main),
                compiled(div),
            ]).toStrictEqual([true, false, true]);
        },
    );
});
