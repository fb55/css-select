import { type AnyNode, type Document, type Element, isTag } from "domhandler";
import * as DomUtils from "domutils";
import { parseDocument } from "htmlparser2";
import { describe, expect, it } from "vitest";

import * as CSSselect from "./index.js";
import type { Adapter, Options } from "./types.js";

/** The default adapter, counting the elements it checks and the nodes it reads. */
function countWork() {
    const work = { count: 0 };
    const adapter: Adapter<AnyNode, Element> = {
        ...DomUtils,
        isTag(node): node is Element {
            work.count++;
            return isTag(node);
        },
        getName(element) {
            work.count++;
            return DomUtils.getName(element);
        },
        getParent(element) {
            work.count++;
            return DomUtils.getParent(element);
        },
    };
    return { adapter, work };
}

/**
 * Put `html` inside `count` nested elements.
 * @param tag - Name of the elements.
 * @param count - Number of elements.
 * @param html - Content of the innermost element.
 */
function nest(tag: string, count: number, html = ""): string {
    return `<${tag}>`.repeat(count) + html + `</${tag}>`.repeat(count);
}

describe("reused answers", () => {
    it.each([
        ["h1 ~ p", "<p></p>".repeat(2000), 60_000],
        ["z b", nest("b", 1000), 40_000],
        // More than two combinators that test many elements.
        [`z${" ~ b".repeat(8)}`, "<b></b>".repeat(18), 4000],
        [`z${" b".repeat(8)}`, nest("b", 18), 7000],
    ])("should keep the work for `%s` linear", (selector, html, limit) => {
        const { adapter, work } = countWork();

        expect(
            CSSselect.selectAll(selector, parseDocument(html), { adapter }),
        ).toHaveLength(0);
        expect(work.count).toBeLessThan(limit);
    });

    it("should keep answers in `selectAll` for a compiled query with context elements and callbacks", () => {
        const { adapter, work } = countWork();
        const dom = parseDocument(nest("b", 1000));
        const context = DomUtils.getElementsByTagName("b", dom).slice(0, 2);
        const query = CSSselect.compile<AnyNode, Element>(
            "z b",
            { adapter, pseudos: {} },
            context,
        );

        expect(CSSselect.selectAll(query, dom, { adapter })).toHaveLength(0);
        expect(work.count).toBeLessThan(40_000);
    });

    it("should keep answers between direct calls of a query with `pseudos`", () => {
        const { adapter, work } = countWork();
        const query = CSSselect.compile<AnyNode, Element>("z b", {
            adapter,
            pseudos: {},
        });
        const dom = parseDocument(nest("b", 1000));

        expect(CSSselect.selectAll("b", dom).filter(query)).toHaveLength(0);
        expect(work.count).toBeLessThan(40_000);
    });

    it("should keep answers across a search that a pseudo-class runs", () => {
        const { adapter, work } = countWork();
        const small = parseDocument("<b></b>");
        const query = CSSselect._compileUnsafe<AnyNode, Element>(
            "section div div:inner p",
            {
                adapter,
                pseudos: {
                    inner: () => CSSselect.selectAll("b", small).length === 1,
                },
            },
        );
        const dom = parseDocument(nest("div", 50, "<p></p>".repeat(50)));

        expect(
            CSSselect.selectAll<AnyNode, Element>("p", dom).filter(query),
        ).toHaveLength(0);
        expect(work.count).toBeLessThan(200_000);
    });

    it("should test an ancestor that matches only once", () => {
        let calls = 0;
        const dom = parseDocument(
            `<main><div>${"<p></p>".repeat(20)}</div></main>`,
        );

        expect(
            CSSselect.selectAll("div:is(main > :open) p", dom, {
                pseudos: { open: () => ++calls > 0 },
            }),
        ).toHaveLength(20);
        expect(calls).toBe(1);
    });

    it("should keep answers apart for each element `:has()` checks", () => {
        const dom = parseDocument(
            nest("main", 3, `<div><p>${nest("u", 12, "<i></i>")}</p></div>`),
        );

        expect(
            CSSselect.selectAll<AnyNode, Element>(
                ":has(> * :is(p:nth-child(n of :scope > p) i))",
                dom,
            ),
        ).toStrictEqual(CSSselect.selectAll("div", dom));
    });
});

describe("nodes that moved", () => {
    it.each([1, 10])(
        "should skip a node at %s that has another parent",
        (index) => {
            const dom = parseDocument(
                `<h1></h1><div>${"<b></b>".repeat(12)}</div>`,
            );
            const [moved, div] = dom.children as Element[];
            div.children.splice(index, 0, moved);
            const { prevElementSibling: _, ...adapter } = {
                ...DomUtils,
                isTag,
            };

            expect(CSSselect.selectAll("h1 ~ b", dom)).toStrictEqual([]);
            expect(
                CSSselect.selectAll("h1 + b", dom, { adapter }),
            ).toStrictEqual([]);
        },
    );

    it("should keep a list without a parent apart from the children of its first element", () => {
        const items = "<b></b>".repeat(10);
        const { children } = parseDocument(
            `<div>${items}${items}</div>${items}<h1></h1>${items}`,
        );
        for (const node of children) node.parent = null;
        const following = children.slice(12) as Element[];
        const inner = DomUtils.getChildren(children[0]) as Element[];

        expect(
            [...following, ...inner].filter(CSSselect.compile("h1 ~ b")),
        ).toStrictEqual(following);
    });
});

describe("answers after a change", () => {
    it("should see a changed document in the next `selectAll`", () => {
        const dom = parseDocument(
            `<section>${nest("div", 20, "<p></p><p></p>")}</section>`,
        );
        const query = CSSselect.compile<AnyNode, Element>(".x p");

        expect(CSSselect.selectAll(query, dom)).toHaveLength(0);
        CSSselect.selectAll<AnyNode, Element>("div", dom)[2].attribs["class"] =
            "x";
        expect(CSSselect.selectAll(query, dom)).toHaveLength(2);
    });

    const members = new Set<AnyNode>();
    function isMember(element: AnyNode): boolean {
        return members.has(element);
    }

    it.each<[string, string, Options<AnyNode, Element>]>([
        [
            "state hook",
            "main:hover span",
            { adapter: { ...DomUtils, isTag, isHovered: isMember } },
        ],
        [
            "`rootFunc`",
            "main span",
            { relativeSelector: false, rootFunc: isMember },
        ],
    ])(
        "should ask a %s again on each call of a compiled query",
        (_, selector, options) => {
            const dom = parseDocument(
                `<main>${nest("div", 12, "<span></span>")}</main>`,
            );
            const [span] = CSSselect.selectAll<AnyNode, Element>("span", dom);
            const query = CSSselect.compile(selector, options);
            members.clear();
            const answers = [query(span), query(span)];
            members.add(dom.children[0]);
            answers.push(query(span));

            expect(answers).toStrictEqual([false, false, true]);
        },
    );

    it("should not let a pseudo-class reuse answers of another query with `cacheResults: false`", () => {
        const dom = parseDocument(
            `<main>${nest("div", 12, "<span></span>")}</main>`,
        );
        const [span] = CSSselect.selectAll<AnyNode, Element>("span", dom);
        const inner = CSSselect.compile<AnyNode, Element>("main span");
        const query = CSSselect.compile<AnyNode, Element>("span:inner", {
            cacheResults: false,
            pseudos: { inner: () => inner(span) && inner(span) },
        });
        const answers = [query(span)];
        (dom.children[0] as Element).name = "nav";
        answers.push(query(span));

        expect(answers).toStrictEqual([true, false]);
    });

    it("should notice when a context element is replaced between direct calls", () => {
        const dom = parseDocument(
            `<section></section><nav>${nest("div", 20, "<p></p>")}</nav>`,
        );
        const [section, nav] = dom.children;
        const [paragraph] = CSSselect.selectAll<AnyNode, Element>("p", dom);
        const context = [section];
        const query = CSSselect.compile<AnyNode, Element>(
            ":scope div p",
            {},
            context,
        );
        const answers = [query(paragraph), query(paragraph)];
        context[0] = nav;
        answers.push(query(paragraph));

        expect(answers).toStrictEqual([false, false, true]);
    });
});

describe("documents", () => {
    it.each<[string, (document: Document) => (element: Element) => boolean]>([
        [
            "a query whose context array is emptied",
            (document) => {
                const context = [...document.children];
                const query = CSSselect.compile<AnyNode, Element>(
                    "section:has(> .x p)",
                    {},
                    context,
                );
                query(context[0]);
                context.length = 0;
                return query;
            },
        ],
        [
            "a query that does not need its context array",
            (document) =>
                CSSselect.compile<AnyNode, Element>(".x p", {}, [document]),
        ],
        [
            "the context in the options of `_compileUnsafe`",
            (document) =>
                CSSselect._compileUnsafe(".x > p, .x ~ p, .x + p, .x p", {
                    context: document as AnyNode,
                }),
        ],
    ])("should not be kept in memory by %s", async (_, compile) => {
        function search() {
            const document = parseDocument(
                `<section>${nest("div", 12, "<p></p>".repeat(12))}</section>`,
            );
            const query = compile(document);
            for (const element of CSSselect.selectAll<AnyNode, Element>(
                "*",
                document,
            )) {
                query(element);
            }
            return { query, document: new WeakRef(document) };
        }
        const { query, document } = search();
        // Repeats, as V8 can hold a document a little longer.
        await expect
            .poll(() => {
                globalThis.gc?.();
                return document.deref() === undefined;
            })
            .toBe(true);
        expect(query).toBeTypeOf("function");
    });
});
