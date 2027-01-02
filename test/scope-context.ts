import { parse, type Selector } from "css-what";
import { type AnyNode, Document, type Element, isTag } from "domhandler";
import { DomUtils, parseDocument } from "htmlparser2";
import { describe, expect, it } from "vitest";

import * as CSSselect from "../src/index.js";
import type { CompiledQuery } from "../src/types.js";

type Options = CSSselect.Options<AnyNode, Element>;

/**
 * Return the ids of the elements that match `selector`.
 * @param selector - Selector to match.
 * @param root - Where to search.
 * @param options - Options for the query.
 */
function ids(
    selector: string | Selector[][],
    root: AnyNode,
    options?: Options,
): string[] {
    return CSSselect.selectAll<AnyNode, Element>(selector, root, options).map(
        (element) => element.attribs["id"],
    );
}

describe(":scope and the context", () => {
    it.each<[selector: string, scope: string | null, expected: string[]]>([
        [":has(:scope .b)", "i", ["m", "s"]],
        [":has(.a :scope)", "i", ["m"]],
        // Below `:scope`, the element `:has()` checks may be inside the scope.
        [":has(:is(:scope .b))", "s", ["m", "s", "i"]],
        [":has(> .a:has(> :scope))", "i", ["m"]],
        [":has(+ .missing, :scope)", "u", ["m", "s"]],
        // Without a scope, it is the root.
        [".a:has(:is(:scope .b))", null, ["s", "i"]],
    ])(
        "should resolve `:scope` in `%s` against the scope `%s`",
        (selector, scope, expected) => {
            const dom = parseDocument(
                '<div id="m"><div class="a" id="s"><i class="a" id="i"><b class="b"></b></i><u id="u"></u></div></div>',
            );
            const context = scope
                ? (DomUtils.getElementById(scope, dom) as Element)
                : dom;
            for (const cacheResults of [true, false]) {
                for (const relativeSubselectors of [true, false]) {
                    expect(
                        ids(selector, dom, {
                            context,
                            cacheResults,
                            relativeSubselectors,
                            relativeSelector: false,
                        }).filter(Boolean),
                    ).toStrictEqual(expected);
                }
            }
        },
    );

    it.each([
        ["html:not(:scope html)", ["html"]],
        [":is(:scope body)", ["body"]],
    ])(
        "should not match the root element of a Document as its own descendant (%s)",
        (selector, expected) => {
            const dom = parseDocument("<html><body></body></html>");
            const page = parseDocument("<p></p>");

            for (const context of [dom, [dom], [dom, page.children[0]]]) {
                expect(
                    CSSselect.selectAll<AnyNode, Element>(selector, dom, {
                        context,
                        pseudos: { unrelated: "p" },
                    }).map((element) => element.name),
                ).toStrictEqual(expected);
            }
        },
    );

    it("should match the root element of a Document that is filled after compiling", () => {
        const dom = parseDocument("");
        const query = CSSselect.compile<AnyNode, Element>(":scope", {}, [dom]);
        const [div] = parseDocument("<div></div>").children as Element[];

        DomUtils.appendChild(dom, div);
        expect(query(div)).toBe(true);
    });

    it("should match nothing if the context is a text or comment node", () => {
        const { children } = parseDocument("t<!--c--><div></div>");
        for (const node of children.slice(0, 2)) {
            expect(CSSselect.compile(":scope", {}, [node])(children[2])).toBe(
                false,
            );
        }
    });

    it("should match a custom `:scope` as its own descendant", () => {
        const dom = parseDocument("<div></div>");
        expect(
            CSSselect.selectAll(":scope div", dom, {
                context: [dom],
                pseudos: { scope: "div" },
            }),
        ).toHaveLength(1);
    });

    it("should not change a parsed selector", () => {
        const dom = parseDocument(
            '<div id="a"><span></span></div><div id="b"></div><p></p>',
        );
        for (const [selector, id] of [
            ["div:has(> span)", "a"],
            ["div:has(+ p)", "b"],
        ]) {
            const parsed = parse(selector);
            expect(ids(parsed, dom)).toStrictEqual([id]);
            expect(ids(parsed, dom)).toStrictEqual([id]);
        }
    });

    it("should not change a parsed selector compiled with an array context", () => {
        const [a, b] = parseDocument("<div></div><p></p>").children;
        const token = parse(":scope div");

        // An array context lets `:scope div` match a context element itself.
        expect(CSSselect.compile(token, {}, [a])(a)).toBe(true);
        expect(CSSselect.compile(token, {}, [b, a])(a)).toBe(true);
        expect(CSSselect.compile(token, {}, a)(a)).toBe(false);
    });

    it("should compare the nodes of the context with the adapter's equals", () => {
        const [rootA, rootB] = [0, 1].map(
            () => parseDocument('<div id="r"></div>').children[0],
        );
        const [outside] = parseDocument("<i></i>").children;
        const documentA = rootA.parent as Document;
        // `getParent` wraps a Document in a new node on each call.
        const originals = new WeakMap<AnyNode, AnyNode>();
        const adapter: Options["adapter"] = {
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

        const copy = rootA.cloneNode();
        originals.set(copy, rootA);

        for (const context of [[copy], [documentA], [outside, documentA]]) {
            const query = CSSselect.compile(":scope", { adapter }, context);
            expect([rootA, rootB].map((root) => query(root))).toStrictEqual([
                true,
                false,
            ]);
        }
    });

    it("should resolve `:scope` in an alias inside `:has()` against the query scope", () => {
        const dom = parseDocument('<div id="s"><i></i></div>');
        const options = {
            context: (dom.children[0] as Element).children,
            pseudos: { here: ":scope" },
        };

        expect(
            ids(":has(> :here)", dom, { ...options, relativeSelector: false }),
        ).toStrictEqual(["s"]);
        // Only a written `:scope` keeps the added scope off.
        expect(ids(":has(> :here)", dom, options)).toStrictEqual([]);
    });

    it("should keep `:scope` descendants strict inside `:has()`", () => {
        const [html] = parseDocument(
            "<html><body><b></b></body></html>",
        ).children;
        expect(
            CSSselect.selectAll(":scope:has(:is(:scope html b))", [html]),
        ).toHaveLength(0);
        expect(
            CSSselect.selectAll(":scope:has(:is(:scope body b))", [html]),
        ).toHaveLength(1);
    });

    it("should keep the `:has()` anchor when the user defines `:scope`", () => {
        const dom = parseDocument('<div id="d"><p></p></div>');
        expect(
            ids("div:has(> p)", dom, { pseudos: { scope: () => false } }),
        ).toStrictEqual(["d"]);
        expect(
            ids("div:has(> :scope)", dom, {
                pseudos: { scope: (element) => element.name === "p" },
            }),
        ).toStrictEqual(["d"]);
    });

    it("should anchor a parsed `:has()` argument that starts with a descendant combinator", () => {
        const dom = parseDocument('<div id="d"><a></a></div>');
        const selector = parse(":has(b)");
        const [[, descendant, a]] = parse("b a");
        // Parsing never starts a `:has()` argument with a descendant combinator.
        Object.assign(selector[0][0], { data: [[descendant, a]] });

        expect(ids(selector, dom)).toStrictEqual(["d"]);
    });

    it("should call `rootFunc` only after the root of a Document qualifies as an ancestor", () => {
        const dom = parseDocument("<html><body></body></html>");
        const calls: string[] = [];
        CSSselect.selectAll<AnyNode, Element>(":scope *", dom, {
            context: [dom],
            rootFunc: (element) => calls.push(element.name) === 1,
        });
        expect(calls).toStrictEqual(["html"]);
    });

    it("should read the context and the parents only when needed", () => {
        const dom = parseDocument(`<html>${"<p></p>".repeat(64)}</html>`);
        const [html] = dom.children as Element[];
        let tagChecks = 0;
        let parentReads = 0;
        const adapter: Options["adapter"] = {
            ...DomUtils,
            isTag(node): node is Element {
                tagChecks++;
                return isTag(node);
            },
            getParent(node) {
                parentReads++;
                return DomUtils.getParent(node);
            },
        };
        const list = Array.from(html.children, (_, i) => `:scope > a${i}`);

        // Compiling reads the context once, not for each `:scope`.
        CSSselect.compile(list.join(","), { adapter }, html.children);
        expect(tagChecks).toBeLessThan(200);

        // The first element of the context matches, so the others aren't read.
        let query = CSSselect.compile(":scope", { adapter }, [
            html,
            ...html.children,
        ]);
        tagChecks = 0;
        expect(query(html)).toBe(true);
        expect(tagChecks).toBeLessThan(5);

        // An element as the scope needs no parents.
        query = CSSselect.compile(":scope", { adapter }, html);
        parentReads = 0;
        for (const element of html.children) query(element);
        expect(parentReads).toBe(0);
    });

    it("should compile nested `of S` arguments in linear time", () => {
        const [div] = parseDocument("<div><p></p></div>").children as Element[];
        let lookups = 0;
        const pseudos = new Proxy(
            { x: () => true },
            {
                getOwnPropertyDescriptor(target, key) {
                    lookups++;
                    return Reflect.getOwnPropertyDescriptor(target, key);
                },
            },
        );
        let selector = "b";
        for (let level = 0; level < 10; level++) {
            selector = `:has(:nth-child(1 of ${selector}):x c)`;
        }
        CSSselect.compile(selector, { pseudos }, div.children);
        expect(lookups).toBeLessThan(100);
    });

    it.each([
        ":has(:nth-child(1 of :scope))",
        // `:here` is an alias of `:scope`.
        ":has(:here)",
        "main:has(:is(:here p:has(b) span))",
    ])("should follow changes of the context (%s)", (selector) => {
        const dom = parseDocument(
            "<main><div><p>x<b></b><span></span></p></div></main><aside></aside>",
        );
        const [main, aside] = dom.children as Element[];
        const [div] = main.children;
        const adapter: CSSselect.Options<AnyNode, Element>["adapter"] = {
            ...DomUtils,
            isTag,
        };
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

    it("should not reuse descendant results of another :has() anchor with relativeSubselectors", () => {
        const [main] = parseDocument("<main><div><i><b></b></i></div></main>")
            .children as Element[];
        const [div] = main.children as Element[];
        const query = CSSselect.compile<AnyNode, Element>(
            ":has(:is(:scope:is(> i) b))",
            { relativeSubselectors: true },
            div.children,
        );

        expect(
            CSSselect.selectAll(query, main.parent as AnyNode),
        ).toStrictEqual([div]);
    });

    it("should keep nested nodes of the context", () => {
        const [main] = parseDocument("<main><p><b></b></p></main>")
            .children as Element[];
        const context = [main, ...main.children];

        expect(
            CSSselect.selectAll<AnyNode, Element>(":has(:scope b)", context),
        ).toStrictEqual([main]);
        expect(context).toHaveLength(2);
    });
});
