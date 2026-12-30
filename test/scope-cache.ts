import { type AnyNode, type Element, isTag } from "domhandler";
import { DomUtils, parseDocument } from "htmlparser2";
import { describe, expect, it } from "vitest";

import * as CSSselect from "../src/index.js";
import type { Adapter, CompiledQuery } from "../src/types.js";

describe(":scope with cached results and nested runs", () => {
    it.each([
        // An ancestor of the `span` after a costly test, whose results are cached.
        ":scope p:has(b) span",
        // `:here` is an alias of `:scope`.
        "main:has(:is(:here p:has(b) span))",
        // `:has()` itself caches results, too.
        ":has(:nth-child(1 of :scope))",
        ":has(:here)",
    ])("should follow changes of the context (%s)", (selector) => {
        const dom = parseDocument(
            "<main><div><p>x<b></b><span></span></p></div></main><aside></aside>",
        );
        const [main, aside] = dom.children as Element[];
        const [div] = main.children;
        const adapter: Adapter<AnyNode, Element> = { ...DomUtils, isTag };
        // Throws for the `undefined` of an emptied context.
        function equals(a: AnyNode, b: AnyNode) {
            return a.type === b.type && a === b;
        }

        for (const options of [
            { adapter },
            { adapter: { ...adapter, equals } },
        ]) {
            const context: AnyNode[] = [div];
            const query = CSSselect.compile<AnyNode, Element>(
                selector,
                {
                    ...options,
                    relativeSelector: false,
                    // `\6f` is an escaped `o`.
                    pseudos: { here: String.raw`:sc\6f pe` },
                },
                context,
            );
            function count() {
                return CSSselect.selectAll(query, dom).length;
            }

            expect(count()).toBe(1);
            context[0] = aside;
            expect(count()).toBe(0);
            context[0] = div;
            expect(count()).toBe(1);
            context.pop();
            expect(count()).toBe(0);
        }
    });

    it("should follow the scope when selectAll removes nested elements from the context", () => {
        const [wrap, aside] = parseDocument(
            "<div><main><b></b></main></div><aside></aside>",
        ).children as Element[];
        const context = [wrap, wrap.children[0], aside];
        const query = CSSselect.compile<AnyNode, Element>(
            ":has(:scope:is(div main) b)",
            { context },
        );

        expect(query(wrap)).toBe(true);
        CSSselect.selectAll("b", context);
        expect(context).toStrictEqual([wrap, aside]);
        expect(query(wrap)).toBe(false);
    });

    it("should keep the :has() anchor when a matcher runs the same query again", () => {
        const [main] = parseDocument(
            "<main><p><i></i></p><p><b></b></p></main>",
        ).children as Element[];
        const [first, second] = main.children as Element[];
        const query: CompiledQuery<Element> = CSSselect.compile<
            AnyNode,
            Element
        >(
            ":has(> :visit)",
            {
                pseudos: {
                    visit: ({ name }) =>
                        name === "b" || (name === "i" && query(second)),
                },
            },
            [main],
        );

        expect([query(first), query(second)]).toStrictEqual([true, true]);
    });

    it("should keep cached descendant results apart when the adapter runs the same query again", () => {
        const [main] = parseDocument("<main><article>x<b></b></article></main>")
            .children as Element[];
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

        expect([main, article, main].map(query)).toStrictEqual([
            true,
            false,
            true,
        ]);
    });

    it("should not read an unfinished cached result when the adapter runs the same query again", () => {
        const [main] = parseDocument("<main><p>x<b></b></p></main>")
            .children as Element[];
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
                        if (nested === undefined) {
                            nested = false;
                            nested = query(main);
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
        const handle = "#document" as unknown as Element;
        const adapter: Adapter<AnyNode, Element> = {
            ...DomUtils,
            isTag: (node): node is Element => node !== handle && isTag(node),
            getText: DomUtils.textContent,
            getParent(node) {
                const parent = DomUtils.getParent(node);
                return parent === dom ? handle : parent;
            },
        };
        const context: AnyNode[] = [handle];
        const query = CSSselect.compile<AnyNode, Element>(
            ":has(:is(:scope:contains(x) b))",
            { adapter, relativeSelector: false },
            context,
        );
        expect(query(main)).toBe(true);
        context[0] = null as unknown as AnyNode;
        expect(query(main)).toBe(false);
    });

    it("should not reuse descendant results of another :has() anchor with relativeSubselectors", () => {
        const [main] = parseDocument("<main><div><i><b></b></i></div></main>")
            .children as Element[];
        const [div] = main.children as Element[];
        const query = CSSselect.compile<AnyNode, Element>(
            ":has(:is(:scope:is(> i) b))",
            { relativeSubselectors: true },
            div.children,
        );

        expect([div, main, div].map(query)).toStrictEqual([true, false, true]);
    });
});
