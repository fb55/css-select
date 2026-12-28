import { parse } from "css-what";
import { type AnyNode, Document, Element, isTag } from "domhandler";
import { DomUtils, parseDocument } from "htmlparser2";
import { describe, expect, it } from "vitest";

import * as CSSselect from "../src/index.js";
import type { Adapter } from "../src/types.js";
import { parseDOM } from "./tools/helper.js";

const dom = parseDOM(
    "<div><p>In the end, it doesn't really Matter.</p><div>Indeed-that's a delicate matter.</div>",
) as Element[];

/**
 * Parse a document, keeping each template's content in a document below it,
 * as the parse5 adapter does.
 * @param html - Markup to parse.
 */
function parseTemplates(html: string): Document {
    const dom = parseDocument(html);

    for (const template of DomUtils.getElementsByTagName("template", dom)) {
        const content = new Document([]);

        while (template.firstChild) {
            DomUtils.appendChild(content, template.firstChild);
        }
        DomUtils.appendChild(template, content);
    }
    return dom;
}

// The previous pattern backtracked on long whitespace, taking minutes here.
it("should reject a long whitespace nth argument without backtracking", () => {
    expect(() =>
        CSSselect.compile(`:nth-child(${" ".repeat(350_000)})`),
    ).toThrow("n-th rule couldn't be parsed");
}, 2000);

describe(":icontains", () => {
    describe("ignore case", () => {
        it("should match full string", () => {
            let matches = CSSselect.selectAll(
                ":icontains(indeed-that's a delicate matter.)",
                dom,
            );
            expect(matches).toHaveLength(2);
            expect(matches).toStrictEqual([dom[0], dom[0].children[1]]);
            matches = CSSselect.selectAll(
                ":icontains(inDeeD-THAT's a DELICATE matteR.)",
                dom,
            );
            expect(matches).toHaveLength(2);
            expect(matches).toStrictEqual([dom[0], dom[0].children[1]]);
        });

        it("should match substring", () => {
            let matches = CSSselect.selectAll(":icontains(indeed)", dom);
            expect(matches).toHaveLength(2);
            expect(matches).toStrictEqual([dom[0], dom[0].children[1]]);
            matches = CSSselect.selectAll(":icontains(inDeeD)", dom);
            expect(matches).toHaveLength(2);
            expect(matches).toStrictEqual([dom[0], dom[0].children[1]]);
        });

        it("should match specific element", () => {
            let matches = CSSselect.selectAll("p:icontains(matter)", dom);
            expect(matches).toHaveLength(1);
            expect(matches).toStrictEqual([dom[0].children[0]]);
            matches = CSSselect.selectAll("p:icontains(mATter)", dom);
            expect(matches).toHaveLength(1);
            expect(matches).toStrictEqual([dom[0].children[0]]);
        });

        it("should match multiple elements", () => {
            let matches = CSSselect.selectAll(":icontains(matter)", dom);
            expect(matches).toHaveLength(3);
            expect(matches).toStrictEqual([
                dom[0],
                dom[0].children[0],
                dom[0].children[1],
            ]);
            matches = CSSselect.selectAll(":icontains(mATter)", dom);
            expect(matches).toHaveLength(3);
            expect(matches).toStrictEqual([
                dom[0],
                dom[0].children[0],
                dom[0].children[1],
            ]);
        });

        it("should match empty string", () => {
            const matches = CSSselect.selectAll(":icontains()", dom);
            expect(matches).toHaveLength(3);
            expect(matches).toStrictEqual([
                dom[0],
                dom[0].children[0],
                dom[0].children[1],
            ]);
        });

        it("should match quoted string", () => {
            let matches = CSSselect.selectAll(":icontains('')", dom);
            expect(matches).toHaveLength(3);
            expect(matches).toStrictEqual([
                dom[0],
                dom[0].children[0],
                dom[0].children[1],
            ]);
            matches = CSSselect.selectAll("p:icontains('matter')", dom);
            expect(matches).toHaveLength(1);
            expect(matches).toStrictEqual([dom[0].children[0]]);
            matches = CSSselect.selectAll('p:icontains("matter")', dom);
            expect(matches).toHaveLength(1);
            expect(matches).toStrictEqual([dom[0].children[0]]);
        });

        it("should match whitespace", () => {
            let matches = CSSselect.selectAll(":icontains( matter)", dom);
            expect(matches).toHaveLength(3);
            expect(matches).toStrictEqual([
                dom[0],
                dom[0].children[0],
                dom[0].children[1],
            ]);
            matches = CSSselect.selectAll(":icontains( mATter)", dom);
            expect(matches).toHaveLength(3);
            expect(matches).toStrictEqual([
                dom[0],
                dom[0].children[0],
                dom[0].children[1],
            ]);
        });
    });

    describe("no matches", () => {
        it("should not match", () => {
            const matches = CSSselect.selectAll("p:icontains(indeed)", dom);
            expect(matches).toHaveLength(0);
        });
    });
});

describe(":contains", () => {
    it.each([":contains(a\\a b)", ":icontains(A\\a B)"])(
        "%s uses the supplied adapter's text",
        (selector) => {
            const adapter: Adapter<AnyNode, Element> = { ...DomUtils, isTag };
            const dom = parseDocument("<p>a<br>b</p>");

            expect(CSSselect.selectOne(selector, dom, { adapter })).toBe(
                dom.children[0],
            );
        },
    );

    it.each([
        [":contains(ab)", "<p>a<br>b</p>", {}, ["p"]],
        [
            ":icontains(Z)",
            "<a>z<c><br><d><b>z</b></d></br></c></a>",
            { xmlMode: true },
            ["a", "c", "br", "d", "b"],
        ],
        [
            ":contains(needle)",
            "<a><![CDATA[needle]]></a>",
            { xmlMode: true },
            ["a"],
        ],
        [":icontains(σ)", "<a>Α<b>Σ</b></a>", { xmlMode: true }, ["a", "b"]],
        [
            ":icontains('\u{DC00}')",
            "<a>\u{D801}<b>\u{DC00}</b></a>",
            { xmlMode: true },
            ["b"],
        ],
    ])(
        "should match %j in %j by each element's own text",
        (selector, markup, options, names) => {
            const dom = parseDocument(markup, options);

            for (const shouldCacheResults of [true, false]) {
                expect(
                    CSSselect.selectAll<AnyNode, Element>(selector, dom, {
                        ...options,
                        cacheResults: shouldCacheResults,
                    }).map((element) => element.name),
                ).toStrictEqual(names);
            }
        },
    );

    it.each([
        [
            "<div><template><b>needle</b></template></div><p>needle</p>",
            ["html", "body", "p"],
            ["head", "body", "div", "p"],
            ["div"],
        ],
        [
            "<div><script>needle</script></div>",
            ["html", "body", "div", "script"],
            ["head", "body", "div", "script"],
            [],
        ],
    ])(
        "should match `textContent` without template content in %j",
        (markup, contains, children, notContains) => {
            const dom = parseTemplates(
                `<html><head></head><body>${markup}</body></html>`,
            );

            for (const shouldCacheResults of [true, false]) {
                function select(selector: string) {
                    return CSSselect.selectAll<AnyNode, Element>(
                        selector,
                        dom,
                        {
                            cacheResults: shouldCacheResults,
                        },
                    ).map((element) => element.name);
                }

                expect(select(":contains(needle)")).toStrictEqual(contains);
                expect(select(":contains(needle) > *")).toStrictEqual(children);
                expect(select("div:not(:icontains(NEEDLE))")).toStrictEqual(
                    notContains,
                );
            }
        },
    );

    it("should take a σ search's result from an ancestor that does not match", () => {
        let reads = 0;
        const adapter: Adapter<AnyNode, Element> = {
            ...DomUtils,
            isTag,
            getText(node) {
                reads++;
                return DomUtils.getText(node);
            },
        };

        expect(
            CSSselect.selectAll(
                ":icontains(σα)",
                parseDocument("<a>σ<b>x</b></a>"),
                {
                    adapter,
                },
            ),
        ).toHaveLength(0);
        expect(reads).toBe(1);
    });
});

describe("unmatched", () => {
    it("should throw on unknown pseudo-class (#741)", () => {
        expect(() => CSSselect.selectAll(":unmatched(foo)", dom)).toThrow(
            "Unknown pseudo-class :unmatched",
        );

        expect(() => CSSselect.selectAll(":unmatched(foo)", dom)).toThrow(
            "Unknown pseudo-class :unmatched",
        );

        expect(() => CSSselect.selectAll(":host-context(foo)", dom)).toThrow(
            "Unknown pseudo-class :host-context",
        );
    });
});

describe(":first-child", () => {
    it("should match", () => {
        const matches = CSSselect.selectAll(":first-child", dom);
        expect(matches).toHaveLength(2);
        expect(matches).toStrictEqual([dom[0], dom[0].children[0]]);
    });

    it("should work without `prevElementSibling`", () => {
        const adapter: Adapter<AnyNode, Element> = { ...DomUtils, isTag };
        delete adapter.prevElementSibling;

        const matches = CSSselect.selectAll(":first-child", dom, { adapter });
        expect(matches).toHaveLength(2);
        expect(matches).toStrictEqual([dom[0], dom[0].children[0]]);
    });
});

describe(":empty", () => {
    // Adopted from the example in https://www.w3.org/TR/selectors-4/#the-empty-pseudo

    it("should match", () => {
        const dom = parseDocument(`
            <p></p>
            <p>
            <p> </p>
            <p></p>
        `);
        const matches = CSSselect.selectAll("p:empty", dom);
        expect(matches).toHaveLength(4);
    });

    it("should not match", () => {
        const dom = parseDocument(`
            <div>text</div>
            <div><p></p></div>
            <div>&nbsp;</div>
            <div><p>bla</p></div>
            <div>this is not <p>:empty</p></div>
        `);
        const matches = CSSselect.selectAll("div:empty", dom);
        expect(matches).toHaveLength(0);
    });
});

describe(":has", () => {
    const preceding = '<div class="p" id="target"></div>';

    it.each([true, false])(
        "should check relative nested selectors against each :has anchor (cacheResults: %s)",
        (cacheResults) => {
            const dom = parseDocument(
                '<div id="outer"><main><div id="inner"><p></p></div></main></div>',
            );
            const options = { cacheResults, relativeSubselectors: true };

            for (const selector of [
                "div:has(:is(> p))",
                "div:has(:nth-child(1 of > p))",
            ]) {
                expect(
                    CSSselect.selectAll<AnyNode, Element>(
                        selector,
                        dom,
                        options,
                    ).map((element) => element.attribs["id"]),
                ).toStrictEqual(["inner"]);
            }
        },
    );

    it.each([true, false])(
        "should not reuse an ancestor's result if a relative nested selector has a combinator (cacheResults: %s)",
        (cacheResults) => {
            // `.x` is the outer `div`, so `.y` elements are `.x .y` only for it.
            const dom = parseDocument(
                '<div class="x y"><div id="inner" class="y"><span class="y"><i></i></span></div></div>',
            );
            const options = {
                cacheResults,
                relativeSubselectors: true,
                pseudos: { blocked: ".x .y" },
            };

            for (const selector of [
                "div:has(:not(:is(.x .y)) > i)",
                "div:has(:not(:blocked) > i)",
                "div:has(:not(:is(.x .y)) i)",
                "div:has(:not(:blocked) i)",
            ]) {
                expect(
                    CSSselect.selectAll<AnyNode, Element>(
                        selector,
                        dom,
                        options,
                    ).map((element) => element.attribs["id"]),
                ).toStrictEqual(["inner"]);
            }
        },
    );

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

    it("should reuse an ancestor's result if only a nested :has() has a combinator", () => {
        const dom = parseDocument(
            "<div><div><div><span><b></b></span></div></div></div>",
        );
        let calls = 0;
        const options = {
            relativeSubselectors: true,
            pseudos: { seen: () => ++calls > 0 },
        };

        expect(
            CSSselect.selectAll("div:has(span:seen:has(> a))", dom, options),
        ).toHaveLength(0);
        expect(calls).toBe(1);
    });

    it("should not parse the argument of a user-defined :nth-child", () => {
        const dom = parseDocument("<div><p></p></div>");
        const options = {
            relativeSubselectors: true,
            pseudos: {
                "nth-child": (element: Element, argument?: string | null) =>
                    element.name === "p" && argument === "1 of 50%",
            },
        };

        expect(
            CSSselect.selectAll<AnyNode, Element>(
                "div:has(:nth-child(1 of 50%))",
                dom,
                options,
            ),
        ).toHaveLength(1);
    });

    it("should reuse an ancestor's result when a function overrides a built-in alias with traversals", () => {
        const dom = parseDocument(
            "<div><div><div><button></button></div></div></div>",
        );
        let directCalls = 0;

        expect(
            CSSselect.selectAll("div:has(button:disabled)", dom, {
                relativeSubselectors: true,
                pseudos: {
                    disabled: () => {
                        directCalls++;
                        return false;
                    },
                },
            }),
        ).toHaveLength(0);
        expect(directCalls).toBe(1);

        let indirectCalls = 0;

        expect(
            CSSselect.selectAll("div:has(:enabled)", dom, {
                relativeSubselectors: true,
                pseudos: {
                    disabled: () => {
                        indirectCalls++;
                        return true;
                    },
                },
            }),
        ).toHaveLength(0);
        expect(indirectCalls).toBe(1);
    });

    it.each([
        {
            selector: ".p:has(+ .a:not(.b))",
            html: `${preceding}<div class="a b"></div>`,
            options: {},
            expected: false,
        },
        {
            selector: ".p:has(+ :is(.a))",
            html: `${preceding}<div class="a"></div>`,
            options: {},
            expected: true,
        },
        {
            selector: ".p:has(+ :is(.a))",
            html: `${preceding}<div class="a"></div>`,
            options: { relativeSubselectors: true },
            expected: false,
        },
        {
            selector: ".p:has(+ :nth-child(2 of .a))",
            html: `<i class="a"></i>${preceding}<i class="a"></i>`,
            options: {},
            expected: true,
        },
        {
            selector: ".p:has(:is(> .a))",
            html: '<div><div class="p" id="target"><b class="a"></b></div></div>',
            options: { relativeSubselectors: true },
            expected: true,
        },
        {
            selector: ".p:has(> .a:is(.x .a))",
            html: '<section class="x"><div class="p" id="target"><b class="a"></b></div></section>',
            options: {},
            expected: true,
        },
        {
            selector: ".p:has(:is(.x .a))",
            html: '<section class="x"><div class="p" id="target"><b class="a"></b></div></section>',
            options: { relativeSubselectors: true },
            expected: false,
        },
    ])(
        "should match selectors nested in $selector with $options",
        ({ selector, html, options, expected }) => {
            const document = parseDocument(html);
            const [target] = CSSselect.selectAll<AnyNode, Element>(
                "#target",
                document,
            );

            for (const isRelativeSelector of [true, false]) {
                expect(
                    CSSselect.is(target, selector, {
                        ...options,
                        relativeSelector: isRelativeSelector,
                    }),
                ).toBe(expected);
            }
        },
    );

    it.each([true, false])(
        "should not match the :has anchor with the first compound of its argument (cacheResults: %s)",
        (cacheResults) => {
            const [outer] = parseDocument(
                '<div class="c"><span class="b c"><input disabled></span></div>',
            ).children as Element[];
            const anchor = outer.children[0] as Element;

            for (const isRelative of [false, true]) {
                const options = {
                    cacheResults,
                    relativeSubselectors: isRelative,
                };
                const selector = ":has(:is(.c .b) :disabled)";
                expect(CSSselect.is(outer, selector, options)).toBe(true);
                expect(CSSselect.is(anchor, selector, options)).toBe(false);
                // Without a query scope, :scope matches :root (`outer`), not the :has anchor.
                expect(
                    CSSselect.is(anchor, ":has(:scope .c :disabled)", options),
                ).toBe(false);
                // Outside :has(), an explicit :scope with an array context keeps its inclusive descendant step.
                expect(
                    CSSselect.selectAll(
                        ":scope .c :disabled",
                        [anchor],
                        options,
                    ),
                ).toHaveLength(1);
            }
        },
    );

    it("should not reuse descendant results across :has anchors", () => {
        const dom = parseDocument(
            '<div class="a" id="outer"><div class="a" id="inner">x<b class="b"></b></div></div>',
        );

        for (const isRelative of [false, true]) {
            expect(
                CSSselect.selectAll<AnyNode, Element>(
                    ".a:has(.a:contains(x) .b)",
                    dom,
                    { relativeSubselectors: isRelative },
                ).map((element) => element.attribs["id"]),
            ).toStrictEqual(["outer"]);
        }
    });

    it("should keep descendant results of nested selectors across :has anchors", () => {
        const depth = 50;
        const dom = parseDocument(
            `${'<div class="x y">'.repeat(depth)}<i class="y">t</i>${"</div>".repeat(depth)}`,
        );
        let calls = 0;
        const adapter: Adapter<AnyNode, Element> = {
            ...DomUtils,
            isTag,
            getParent(node) {
                calls++;
                return DomUtils.getParent(node);
            },
        };

        expect(
            CSSselect.selectAll("div:has(> .y:is(.x:contains(zzz) .y))", dom, {
                adapter,
            }),
        ).toHaveLength(0);
        // `.x:contains(zzz)` does not depend on the anchor.
        expect(calls).toBeLessThan(2 * depth * depth);
    });

    it.each([true, false])(
        "should resolve explicit :scope inside :has() against the query scope, not the :has anchor (cacheResults: %s)",
        (cacheResults) => {
            const document = parseDocument(
                '<div id="m"><div class="a" id="s"><i class="a" id="i"><b class="b"></b></i></div></div>',
            );
            const [root, section, inner] = CSSselect.selectAll<
                AnyNode,
                Element
            >("#m, #s, #i", document);

            function isMatch(
                selector: string,
                scope: Element,
                element: Element,
            ) {
                return CSSselect.compile<AnyNode, Element>(
                    selector,
                    { xmlMode: false, relativeSelector: false, cacheResults },
                    scope,
                )(element);
            }

            expect(isMatch(":has(:scope .b)", inner, inner)).toBe(false);
            expect(isMatch(":has(:scope .b)", inner, section)).toBe(true);
            expect(isMatch(":has(:scope .b)", inner, root)).toBe(true);
            expect(isMatch(":has(> :scope)", inner, section)).toBe(true);
            expect(isMatch(":has(> :scope)", inner, root)).toBe(false);
            expect(isMatch(":has(.a :scope)", inner, root)).toBe(true);
            expect(isMatch(":has(.a :scope)", inner, section)).toBe(false);
            expect(isMatch(":has(:scope)", inner, section)).toBe(true);
            expect(isMatch(":has(:scope)", inner, inner)).toBe(false);

            // Without a query scope, :scope matches :root, which cannot be a descendant of any element.
            expect(
                CSSselect.compile<AnyNode, Element>(".a:has(:scope .b)", {
                    xmlMode: false,
                    cacheResults,
                })(section),
            ).toBe(false);
            expect(
                CSSselect.compile<AnyNode, Element>(":has(:scope)", {
                    xmlMode: false,
                    cacheResults,
                })(root),
            ).toBe(false);

            // Scoped queries never match the scope element itself via :has(:scope ...).
            for (const selector of [
                ":scope:has(:scope)",
                ":scope:has(:scope .b)",
                ":scope:has(> :scope)",
            ]) {
                expect(
                    CSSselect.selectAll(selector, [section], { cacheResults }),
                ).toStrictEqual([]);
            }
            expect(
                CSSselect.selectAll(":scope .a:has(:scope .b)", [root], {
                    cacheResults,
                }),
            ).toStrictEqual([]);
            expect(
                CSSselect.selectAll(".a:has(:scope .b)", document, {
                    cacheResults,
                }),
            ).toStrictEqual([]);
            // A Document context matches like :root in a nested :scope.
            expect(
                CSSselect.selectAll(".a:has(:is(:scope .b))", document, {
                    cacheResults,
                }),
            ).toStrictEqual([section, inner]);
            // A Document filled after compiling scopes its new root element.
            const lateDocument = parseDocument("");
            const lateQuery = CSSselect.compile<AnyNode, Element>(
                ".a:has(:is(:scope .b))",
                { cacheResults },
                [lateDocument],
            );
            const [lateRoot] = parseDocument(
                '<div class="a"><p class="b"></p></div>',
            ).children as Element[];
            DomUtils.appendChild(lateDocument, lateRoot);
            expect(lateQuery(lateRoot)).toBe(true);
            // A text or comment node as the context matches nothing.
            for (const node of parseDocument("<!--c-->t").children) {
                expect(
                    CSSselect.compile<AnyNode, Element>(
                        ".a:has(:is(:scope .b))",
                        { cacheResults },
                        [node],
                    )(section),
                ).toBe(false);
                expect(
                    CSSselect.compile<AnyNode, Element>(
                        ":scope",
                        { cacheResults },
                        [node],
                    )(root),
                ).toBe(false);
            }

            // Explicit :scope inside :is() within :has() still matches against the query scope.
            expect(isMatch(":has(:is(:scope .b))", inner, inner)).toBe(true);
            expect(isMatch(":has(:is(:scope .b))", section, inner)).toBe(true);
            expect(
                CSSselect.compile<AnyNode, Element>(".a:has(:is(:scope .b))", {
                    xmlMode: false,
                    cacheResults,
                })(section),
            ).toBe(true);

            /*
             * Leading sibling combinators with :scope test next siblings of the :has anchor,
             * while :scope + .c requires :scope to be a descendant of the :has anchor.
             */
            const siblingsDocument = parseDocument(
                '<div id="outer"><span id="first"></span><span id="second" class="c"></span><span id="third"></span></div>',
            );
            const [outer, first, second, third] = CSSselect.selectAll<
                AnyNode,
                Element
            >("#outer, #first, #second, #third", siblingsDocument);

            expect(isMatch(":has(+ :scope)", second, first)).toBe(true);
            expect(isMatch(":has(+ :scope)", third, first)).toBe(false);
            expect(isMatch(":has(~ :scope)", third, first)).toBe(true);
            expect(isMatch(":has(+ :scope)", first, first)).toBe(false);
            expect(isMatch(":has(:scope + .c)", first, outer)).toBe(true);
            expect(isMatch(":has(:scope + .c)", first, first)).toBe(false);
            // Mixed alternatives: a non-sibling :scope branch must not match a next sibling.
            expect(isMatch(":has(+ .missing, :scope)", second, first)).toBe(
                false,
            );
            expect(isMatch(":has(+ .missing, :scope)", first, outer)).toBe(
                true,
            );

            // Nested :has() preserves the outer query scope while keeping separate anchors.
            expect(isMatch(":has(> .a:has(> :scope))", inner, root)).toBe(true);
            expect(isMatch(":has(> .a:has(> :scope))", inner, section)).toBe(
                false,
            );

            // With relativeSubselectors enabled, explicit :scope still refers to the query scope.
            function isRelativeMatch(
                selector: string,
                scope: Element,
                element: Element,
            ) {
                return CSSselect.compile<AnyNode, Element>(
                    selector,
                    {
                        xmlMode: false,
                        relativeSelector: false,
                        relativeSubselectors: true,
                        cacheResults,
                    },
                    scope,
                )(element);
            }

            expect(isRelativeMatch(":has(:scope .b)", inner, inner)).toBe(
                false,
            );
            expect(isRelativeMatch(":has(:scope .b)", inner, section)).toBe(
                true,
            );
            expect(isRelativeMatch(":has(> :scope)", inner, section)).toBe(
                true,
            );
            expect(isRelativeMatch(":has(:is(:scope .b))", inner, inner)).toBe(
                true,
            );
            expect(
                isRelativeMatch(":has(:is(:scope .b))", section, inner),
            ).toBe(true);

            // Cached descendant results after expensive subselectors reset per :has anchor.
            const cachedDocument = parseDocument(
                '<div id="s"><i id="i">x<b class="b"></b></i></div>',
            );
            const [cachedSection, cachedInner] = CSSselect.selectAll<
                AnyNode,
                Element
            >("#s, #i", cachedDocument);
            const compiled = CSSselect.compile<AnyNode, Element>(
                ":has(:scope:contains(x) .b)",
                { relativeSelector: false, cacheResults },
                cachedInner,
            );
            expect(compiled(cachedSection)).toBe(true);
            expect(compiled(cachedInner)).toBe(false);
        },
    );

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

    it("should cache :has if applicable", () => {
        const dom = parseDocument(`
            <div>
                <div class="a">
                    <div class="b"></div>
                    <div class="c"></div>
                </div>
                <div class="d"></div>
            </div>
        `);
        const compiled = CSSselect.compile(":has(.a .b ~ .c)");

        expect(
            CSSselect.selectAll<AnyNode, Element>(compiled, dom),
        ).toHaveLength(1);

        (
            ((dom.childNodes[1] as Element).childNodes[1] as Element)
                .attribs as { class: string }
        ).class = "";

        // Should not find the element anymore
        expect(CSSselect.selectAll<AnyNode, Element>(".a", dom)).toHaveLength(
            0,
        );
        // But as we have cached the results in `compiled`, we should succeed here.
        expect(
            CSSselect.selectAll<AnyNode, Element>(compiled, dom),
        ).toHaveLength(1);
    });

    it("should not change the result when a parsed selector is reused", () => {
        const dom = parseDocument(
            '<div id="child"><span></span></div><div id="next"></div><p></p>',
        );

        for (const [selector, id] of [
            ["div:has(> span)", "child"],
            ["div:has(+ p)", "next"],
            ["div:has(span)", "child"],
        ]) {
            for (const isRelative of [false, true]) {
                const options = { relativeSubselectors: isRelative };
                const parsed = parse(selector);

                for (let run = 0; run < 3; run++) {
                    expect(
                        CSSselect.selectAll<AnyNode, Element>(
                            parsed,
                            dom,
                            options,
                        ).map((element) => element.attribs["id"]),
                    ).toStrictEqual([id]);
                }
            }
        }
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

describe(":enabled", () => {
    it("should match form-associated elements", () => {
        const dom = parseDocument(`
            <div>
                <input type="text">
                <button>Click</button>
                <select><option>A</option></select>
                <textarea></textarea>
                <fieldset></fieldset>
            </div>
        `);
        const matches = CSSselect.selectAll(":enabled", dom);
        // Input, button, select, option, textarea, fieldset
        expect(matches).toHaveLength(6);
    });

    it("should not match disabled elements", () => {
        const dom = parseDocument(
            "<input disabled><button disabled>X</button>",
        );
        expect(CSSselect.selectAll(":enabled", dom)).toHaveLength(0);
    });

    it("should not match non-form elements", () => {
        const dom = parseDocument("<div></div><span></span><p></p>");
        expect(CSSselect.selectAll(":enabled", dom)).toHaveLength(0);
    });
});

describe(":required", () => {
    it("should only match inputs that `required` applies to", () => {
        const dom = parseDocument(`
            <input id="text" required>
            <input id="checkbox" type="checkbox" required>
            <input id="file" type="FILE" required>
            <input id="unknown" type="bogus" required>
            <input id="hidden" type="Hidden" required>
            <input id="range" type="range" required>
            <input id="color" type="color" required>
            <input id="submit" type="submit" required>
            <input id="image" type="image" required>
            <input id="reset" type="reset" required>
            <input id="button" type="button" required>
            <select id="select" required></select>
            <textarea id="textarea"></textarea>
        `);

        expect(
            CSSselect.selectAll<AnyNode, Element>(":required", dom).map(
                (element) => element.attribs["id"],
            ),
        ).toEqual(["text", "checkbox", "file", "unknown", "select"]);
    });
});

describe("user-defined pseudo functions overriding built-in aliases", () => {
    it("should invoke a function override instead of the built-in alias", () => {
        const dom = parseDocument(
            '<button id="custom" data-disabled="1"></button><button id="native" disabled></button>',
        );
        const options = {
            pseudos: {
                disabled: (element: Element) =>
                    element.attribs["data-disabled"] === "1",
            },
        };

        expect(
            CSSselect.selectAll<AnyNode, Element>(
                ":disabled",
                dom,
                options,
            ).map((element) => element.attribs["id"]),
        ).toStrictEqual(["custom"]);

        expect(
            CSSselect.selectAll<AnyNode, Element>(":enabled", dom, options).map(
                (element) => element.attribs["id"],
            ),
        ).toStrictEqual(["native"]);
    });

    const linkOverrides = { link: () => true, "any-link": ":link" };

    it.each([
        { selector: "div:has(a:link)", pseudos: linkOverrides, ids: ["with"] },
        {
            selector: "div:has(a:any-link)",
            pseudos: linkOverrides,
            ids: ["with"],
        },
    ])(
        "should not follow the alias a function replaces in $selector",
        ({ selector, pseudos, ids }) => {
            const dom = parseDocument(
                '<div id="with"><a href="/a"></a></div><div id="without"></div>',
            );

            for (const isCacheResults of [true, false]) {
                expect(
                    CSSselect.selectAll<AnyNode, Element>(selector, dom, {
                        relativeSubselectors: true,
                        cacheResults: isCacheResults,
                        pseudos,
                    }).map((element) => element.attribs["id"]),
                ).toStrictEqual(ids);
            }
        },
    );

    it("should support parameterized function overrides on built-in aliases", () => {
        const dom = parseDocument(
            '<a id="a" href="/a" data-kind="custom"></a><a id="b" href="/b" data-kind="other"></a>',
        );
        const options = {
            pseudos: {
                link: (element: Element, kind?: string | null) =>
                    element.attribs["data-kind"] === kind,
            },
        };

        expect(
            CSSselect.selectAll<AnyNode, Element>(
                ":link(custom)",
                dom,
                options,
            ).map((element) => element.attribs["id"]),
        ).toStrictEqual(["a"]);

        expect(() => CSSselect.compile(":link", options)).toThrow(
            "Pseudo-class :link requires an argument",
        );

        expect(() =>
            CSSselect.compile(":disabled(foo)", {
                pseudos: {
                    disabled: (element: Element) => element.name === "button",
                },
            }),
        ).toThrow("Pseudo-class :disabled doesn't have any arguments");
    });
});

describe(":nth-child(An+B of S)", () => {
    it("should select odd elements matching selector", () => {
        const dom = parseDocument(`
            <div>
                <span class="a">1</span>
                <span>2</span>
                <span class="a">3</span>
                <span>4</span>
                <span class="a">5</span>
            </div>
        `);
        // Among .a elements (1st, 3rd, 5th spans), select odd (1st and 3rd .a)
        const matches = CSSselect.selectAll(":nth-child(odd of .a)", dom);
        expect(matches).toHaveLength(2);
    });

    it("should select the 2nd element matching selector", () => {
        const dom = parseDocument(`
            <ul>
                <li class="important">A</li>
                <li>B</li>
                <li class="important">C</li>
                <li>D</li>
                <li class="important">E</li>
            </ul>
        `);
        const matches = CSSselect.selectAll(":nth-child(2 of .important)", dom);
        expect(matches).toHaveLength(1);
    });

    it("should count position only among matching elements", () => {
        const dom = parseDocument(`
            <div>
                <span class="a">1</span>
                <span class="b">2</span>
            </div>
        `);
        // .b is the 2nd span overall, but 1st among .b elements
        const matches = CSSselect.selectAll(":nth-child(1 of .b)", dom);
        expect(matches).toHaveLength(1);
    });

    it("should work with :nth-last-child(An+B of S)", () => {
        const dom = parseDocument(`
            <div>
                <span class="a">1</span>
                <span>2</span>
                <span class="a">3</span>
                <span>4</span>
                <span class="a">5</span>
            </div>
        `);
        const matches = CSSselect.selectAll(":nth-last-child(1 of .a)", dom);
        expect(matches).toHaveLength(1);
    });

    it("should fall back to normal nth-child without 'of' clause", () => {
        const dom = parseDocument("<div><p>a</p><p>b</p><p>c</p></div>");
        const matches = CSSselect.selectAll(":nth-child(2)", dom);
        expect(matches).toHaveLength(1);
    });
});

describe(":nth-* with a formula that matches every index", () => {
    it(":nth-child(n) should match a detached element", () => {
        const element = new Element("div", {});
        expect(CSSselect.is(element, ":nth-child(n)")).toBe(true);
    });

    it("should match top-level elements of a fragment", () => {
        const dom = parseDocument("<p></p><span></span><p></p>");
        expect(CSSselect.selectAll(":nth-child(n)", dom)).toHaveLength(3);
    });
});

describe(":lang", () => {
    // Single fixture covering inheritance, override, and untagged elements.
    const langFixture = parseDocument(
        '<div lang="en"><p id="a">A</p><div lang="fr-BE"><p id="b">B</p></div></div><p id="c">C</p>',
    );

    it.each([
        // [selector, expected ids]
        [":lang(en)", ["a"]],
        [":lang(EN)", ["a"]],
        [":lang(fr)", ["b"]],
        [":lang(fr-BE)", ["b"]],
        [":lang(en, fr)", ["a", "b"]],
        [":lang(de)", []],
    ])("%s matches %j", (selector, expectedIds) => {
        const matches = CSSselect.selectAll<AnyNode, Element>(
            `p${selector}`,
            langFixture,
        );
        expect(matches.map((element) => element.attribs["id"])).toStrictEqual(
            expectedIds,
        );
    });

    it("should not match untagged elements", () => {
        expect(
            CSSselect.selectAll<AnyNode, Element>("p:lang(en)", langFixture),
        ).toHaveLength(1);
    });

    it("should use extended filtering", () => {
        const dom = parseDocument(
            '<p lang="de-DE">a</p><p lang="de-Latn-DE">b</p><p lang="de-Latn-DE-1996">c</p>',
        );
        expect(
            CSSselect.selectAll<AnyNode, Element>(":lang(de-DE)", dom),
        ).toHaveLength(3);
    });

    it("should support wildcard primary subtag", () => {
        const dom = parseDocument(
            '<p lang="de-CH">a</p><p lang="fr-CH">b</p><p lang="fr-FR">c</p>',
        );
        expect(
            CSSselect.selectAll<AnyNode, Element>(":lang(\\*-CH)", dom),
        ).toHaveLength(2);
    });

    it("should support xml:lang", () => {
        const dom = parseDocument('<div xml:lang="ja"><p>x</p></div>', {
            xmlMode: true,
        });
        expect(
            CSSselect.selectAll<AnyNode, Element>(":lang(ja)", dom),
        ).toHaveLength(2);
    });
});

/**
 * Returns which of `:read-only` and `:read-write` match an element in `html`.
 * @param html - Markup to parse.
 */
function matchedPseudos(html: string): string[] {
    const dom = parseDocument(html);
    return [":read-only", ":read-write"].filter(
        (pseudo) => CSSselect.selectOne(pseudo, dom) !== null,
    );
}

describe(":read-only and :read-write", () => {
    it("should match", () => {
        const dom = parseDocument(`
            <div>
                <input type="text" readonly>
                <input type="text">
                <input type="color" readonly>
                <input type="color">
                <textarea readonly></textarea>
                <textarea></textarea>
            </div>
        `);

        expect(
            CSSselect.selectAll<AnyNode, Element>(":read-only", dom),
        ).toHaveLength(2);

        expect(
            CSSselect.selectAll<AnyNode, Element>(":read-write", dom),
        ).toHaveLength(2);
    });

    // A missing or invalid `type` is the Text state, which `readonly` applies to.
    it.each(["", ' type="bogus"', ' type=""'])(
        "should treat <input%s> as a text control",
        (attributes) => {
            expect(matchedPseudos(`<input${attributes}>`)).toStrictEqual([
                ":read-write",
            ]);
            expect(
                matchedPseudos(`<input${attributes} readonly>`),
            ).toStrictEqual([":read-only"]);
        },
    );

    // Disabled controls are not mutable, so they are not read-write.
    it("should treat a disabled input as read-only", () => {
        expect(matchedPseudos("<input disabled>")).toStrictEqual([
            ":read-only",
        ]);
    });

    // https://html.spec.whatwg.org/multipage/input.html#input-type-attr-summary
    it("should match the default input type and exclude non-text types in XML mode", () => {
        const options = { xmlMode: true };
        const dom = parseDocument(
            `<form>
                <input id="editable" type="bogus"/>
                <input id="hidden" type="HIDDEN"/>
                <input id="range" type="RANGE"/>
                <input id="color" type="COLOR"/>
                <input id="checkbox" type="CHECKBOX"/>
                <input id="radio" type="RADIO"/>
                <input id="file" type="FILE"/>
                <input id="submit" type="SUBMIT"/>
                <input id="image" type="IMAGE"/>
                <input id="reset" type="RESET"/>
                <input id="button" type="BUTTON"/>
            </form>`,
            options,
        );
        expect(
            CSSselect.selectAll<AnyNode, Element>(
                ":read-write",
                dom,
                options,
            ).map((element) => element.attribs["id"]),
        ).toStrictEqual(["editable"]);
    });

    it("should treat a disabled textarea as read-only", () => {
        expect(matchedPseudos("<textarea></textarea>")).toStrictEqual([
            ":read-write",
        ]);
        expect(matchedPseudos("<textarea readonly></textarea>")).toStrictEqual([
            ":read-only",
        ]);
        expect(matchedPseudos("<textarea disabled></textarea>")).toStrictEqual([
            ":read-only",
        ]);
    });
});
