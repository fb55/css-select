import * as boolbase from "boolbase";
import { AttributeAction, parse, SelectorType } from "css-what";
import { type AnyNode, type Element, isTag } from "domhandler";
import * as DomUtils from "domutils";
import { parseDocument } from "htmlparser2";
import { describe, expect, it, vi } from "vitest";

import * as CSSselect from "../src/index.js";
import type { Adapter } from "../src/types.js";

const [dom] = parseDocument("<div id=foo><p>foo</p></div>")
    .children as Element[];
const [xmlDom] = parseDocument("<DiV id=foo><P>foo</P></DiV>", {
    xmlMode: true,
}).children as Element[];

const notYet = "not yet supported by css-select";

function range(length: number, start: number, step: number): number[] {
    return Array.from({ length }, (_, index) => start + index * step);
}

describe("API", () => {
    describe("removes duplicates", () => {
        it("between identical trees", () => {
            expect(CSSselect.selectAll("div", [dom, dom])).toHaveLength(1);
        });
        it("between a superset and subset", () => {
            expect(
                CSSselect.selectAll("p", [dom, dom.children[0]]),
            ).toHaveLength(1);
        });
        it("betweeen a subset and superset", () => {
            expect(
                CSSselect.selectAll("p", [dom.children[0], dom]),
            ).toHaveLength(1);
        });
    });

    describe("can be queried with more than a selector", () => {
        it("function in `is`", () => {
            expect(
                CSSselect.is(dom, (element) => element.attribs["id"] === "foo"),
            ).toBe(true);
        });

        it("parsed selector in `is`", () => {
            expect(
                CSSselect.is(dom, [
                    [
                        {
                            type: SelectorType.Attribute,
                            action: AttributeAction.Equals,
                            ignoreCase: false,
                            name: "id",
                            namespace: null,
                            value: "foo",
                        },
                    ],
                ]),
            ).toBe(true);
        });
        // Probably more cases should be added here
    });

    describe("selectAll", () => {
        it("should query array elements directly when they have no parents", () => {
            const divs = [dom];
            expect(CSSselect.selectAll("div", divs)).toStrictEqual(divs);
        });
        it("should query array elements directly when they have parents", () => {
            const ps = CSSselect.selectAll("p", [dom]);
            expect(CSSselect.selectAll("p", ps)).toStrictEqual(ps);
        });
        it("should support pseudos led by a traversal (#111)", () => {
            const [dom] = parseDocument(
                '<div><div class="foo">a</div><div class="bar">b</div></div>',
            ).children as Element[];
            const a = CSSselect.selectAll(".foo:has(+.bar)", dom);
            expect(a).toHaveLength(1);
            expect(a[0]).toStrictEqual(dom.children[0]);
        });

        const siblingCount = 200;
        const half = siblingCount / 2;

        it.each([
            [
                "the later siblings in document order",
                range(half, half, 1),
                range(half - 1, half + 1, 1),
            ],
            [
                "every other sibling in reverse order",
                range(half, siblingCount - 1, -2),
                range(half - 1, siblingCount - 2, -2),
            ],
        ])(
            "should read each sibling of the context a bounded number of times with %s",
            (_, contextIndexes, resultIndexes) => {
                const [div] = parseDocument(
                    `<div>${"<b></b>".repeat(siblingCount)}</div>`,
                ).children as Element[];
                const { children } = div;
                const context = contextIndexes.map((index) => children[index]);
                let reads = 0;
                div.children = new Proxy(children, {
                    get(target, key, receiver) {
                        reads++;
                        return Reflect.get(target, key, receiver);
                    },
                });

                expect(
                    CSSselect.selectAll("+ b", context).map((element) =>
                        children.indexOf(element),
                    ),
                ).toStrictEqual(resultIndexes);
                expect(reads).toBeLessThanOrEqual(10 * siblingCount);
            },
        );

        it("should keep the order of a `removeSubsets` that keeps the last of duplicates", () => {
            const [div] = parseDocument(
                `<div>${["a", "b", "c", "d", "e", "f"].map((id) => `<b id=${id}></b>`).join("")}</div>`,
            ).children as Element[];
            const { children } = div;
            const adapter: Adapter<AnyNode, Element> = {
                ...DomUtils,
                isTag,
                // The input has no nested nodes, so only duplicates are removed.
                removeSubsets: (nodes) =>
                    nodes.filter(
                        (node, index) => nodes.lastIndexOf(node) === index,
                    ),
            };

            expect(
                CSSselect.selectAll("+ b", [children[3], children[1]], {
                    adapter,
                }).map((element) => element.attribs["id"]),
            ).toStrictEqual(["c", "e"]);
        });

        it("should skip holes in an adapter's sibling list", () => {
            const [div] = parseDocument("<div><b></b><b></b><b></b></div>")
                .children as Element[];
            const [a, b, c] = div.children;
            const siblings: AnyNode[] = [];
            siblings[0] = a;
            siblings[2] = b;
            siblings[3] = c;
            const adapter: Adapter<AnyNode, Element> = {
                ...DomUtils,
                getSiblings: () => siblings,
                isTag,
            };

            expect(
                CSSselect.prepareContext([a, c], adapter, true),
            ).toStrictEqual([a, c, b]);
        });

        it("should not search a sibling list whose next siblings are all added", () => {
            const [div] = parseDocument(
                `<div>${"<b></b>text".repeat(siblingCount)}</div>`,
            ).children as Element[];
            const { children } = div;
            const elements = children.filter((node) => isTag(node));
            let reads = 0;
            const siblings = new Proxy(elements, {
                get(target, key, receiver) {
                    reads++;
                    return Reflect.get(target, key, receiver);
                },
            });
            // Text nodes get the element siblings, which do not list them.
            const adapter: Adapter<AnyNode, Element> = {
                ...DomUtils,
                getSiblings: () => siblings,
                isTag,
            };
            const texts = children.filter((node) => !isTag(node));

            expect(
                CSSselect.prepareContext(
                    [elements[0], ...texts],
                    adapter,
                    true,
                ).map((node) => children.indexOf(node)),
            ).toStrictEqual([
                0,
                ...range(siblingCount, 1, 2),
                ...range(siblingCount - 1, 2, 2),
            ]);
            expect(reads).toBeLessThanOrEqual(10 * siblingCount);
        });

        it("should extend a one-node context with many next siblings", () => {
            const [div] = parseDocument(
                `<div>${"<b></b>".repeat(200_000)}</div>`,
            ).children as Element[];
            const adapter: Adapter<AnyNode, Element> = {
                ...DomUtils,
                isTag,
                removeSubsets: (nodes) => nodes,
            };

            expect(() =>
                CSSselect.prepareContext(div.children[0], adapter, true),
            ).not.toThrow();
        });

        it("should accept document root nodes", () => {
            const document = parseDocument("<div id=foo><p>foo</p></div>");
            expect(
                CSSselect.selectAll(":contains(foo)", document),
            ).toHaveLength(2);
        });

        it("should search a non-element root's children and next siblings when a selector tests next siblings", () => {
            const document = parseDocument("<p>1</p><p>2</p>");
            expect(
                CSSselect.selectAll("p, :scope + p", document),
            ).toStrictEqual(document.children);

            const [first, text, second] =
                parseDocument("<p></p>text<p></p>").children;
            expect(
                CSSselect.selectAll(":scope + p", text, { context: first }),
            ).toStrictEqual([second]);
        });

        it("should support scoped selections relative to the root (#709)", () => {
            const document = parseDocument(`
                <div class="parent">
                    <div class="one"><p class="p1"></p></div>
                    <div class="two"><p class="p2"></p></div>
                    <div class="three"><p class="p3"></p></div>
                </div>`);

            const two = CSSselect.selectOne(".two", document);
            expect(
                CSSselect.selectOne(".parent .two .p2", two, {
                    relativeSelector: false,
                }),
            ).toMatchObject({
                attribs: { class: "p2" },
            });
            expect(
                CSSselect.selectOne(".parent .two .p3", two, {
                    relativeSelector: false,
                }),
            ).toBeNull();
        });

        it("should match a list of 20,000 selectors", () => {
            const document = parseDocument("<a></a><b></b>");
            expect(
                CSSselect.selectAll(`${"z,".repeat(20_000)}b`, document),
            ).toHaveLength(1);
        });

        it("should test a list's alternatives in order, up to the first match", () => {
            const seen: string[] = [];
            function record(name: string, isMatch: boolean) {
                return () => {
                    seen.push(name);
                    return isMatch;
                };
            }
            const pseudos = {
                a: record("a", false),
                b: record("b", true),
                c: record("c", true),
            };
            expect(CSSselect.is(dom, ":a, :b, :c", { pseudos })).toBe(true);
            expect(seen).toStrictEqual(["a", "b"]);
        });

        it("cannot query element within template context, but still query template itself", () => {
            const document = parseDocument(
                `<template><div><p id="insert"></p></div></template>`,
            );

            expect(CSSselect.selectAll("#insert", document)).toHaveLength(0);
            expect(CSSselect.selectOne("#insert", document)).toBeNull();
            expect(CSSselect.selectAll("template", document)).toHaveLength(1);
            expect(CSSselect.selectOne("template", document)).toBeTruthy();

            const options = { xmlMode: true };
            expect(
                CSSselect.selectAll("#insert", document, options),
            ).toHaveLength(1);
            expect(
                CSSselect.selectOne("#insert", document, options),
            ).toBeTruthy();
            expect(
                CSSselect.selectAll("template", document, options),
            ).toHaveLength(1);
            expect(
                CSSselect.selectOne("template", document, options),
            ).toBeTruthy();
        });
    });

    describe("errors", () => {
        it.each([":constructor", ":toString", ":constructor(div)"])(
            "should reject inherited pseudo name %s",
            (selector) => {
                expect(() => CSSselect.compile(selector)).toThrow(
                    "Unknown pseudo-class",
                );
                expect(() =>
                    CSSselect.compile(selector, { pseudos: {} }),
                ).toThrow("Unknown pseudo-class");
            },
        );

        it("should allow an own custom pseudo named constructor", () => {
            expect(
                CSSselect.is(dom, ":constructor", {
                    pseudos: { constructor: () => true },
                }),
            ).toBe(true);
        });

        it("should throw with a pseudo-element", () => {
            expect(() => CSSselect.compile("::after")).toThrow("not supported");
        });

        it("should throw an error if encountering a traversal-first selector with relative selectors disabled", () =>
            expect(() =>
                CSSselect.compile("> p", { relativeSelector: false }),
            ).toThrow(
                "Relative selectors are not allowed when the `relativeSelector` option is disabled",
            ));

        it("should throw with a column combinator", () => {
            expect(() => CSSselect.compile("foo || bar")).toThrow(notYet);
        });

        it("should throw with attribute namespace", () => {
            expect(() => CSSselect.compile("[foo|bar]")).toThrow(notYet);
            expect(() => CSSselect.compile("[|bar]")).not.toThrow();
            expect(() => CSSselect.compile("[*|bar]")).toThrow(notYet);
        });

        it("should throw with tag namespace", () => {
            expect(() => CSSselect.compile("foo|bar")).toThrow(notYet);
            expect(() => CSSselect.compile("|bar")).toThrow(notYet);
            expect(() => CSSselect.compile("*|bar")).toThrow(notYet);
        });

        it("should throw with universal selector", () => {
            expect(() => CSSselect.compile("foo|*")).toThrow(notYet);
            expect(() => CSSselect.compile("|*")).toThrow(notYet);
            expect(() => CSSselect.compile("*|*")).not.toThrow();
        });

        it("should throw if parameter is supplied for pseudo", () => {
            expect(() => CSSselect.compile(":any-link(test)")).toThrow(
                "doesn't have any arguments",
            );

            expect(() => CSSselect.compile(":only-child(test)")).toThrow(
                "doesn't have any arguments",
            );
        });

        it("should throw if parameter is supplied for user-provided pseudo", () =>
            expect(() =>
                CSSselect.compile(":foovalue(boo)", {
                    pseudos: { foovalue: "tag" },
                }),
            ).toThrow("doesn't have any arguments"));

        it("should throw if no parameter is supplied for user-provided pseudo", () =>
            expect(() =>
                CSSselect.compile(":foovalue", {
                    pseudos: {
                        foovalue(_element, data) {
                            return data != null;
                        },
                    },
                }),
            ).toThrow("requires an argument"));
    });

    describe("unsatisfiable and universally valid selectors", () => {
        it("in :not", () => {
            expect(CSSselect._compileUnsafe(":not(*)")).toBe(
                boolbase.falseFunc,
            );
            expect(CSSselect._compileUnsafe(":not(:nth-child(-1n-1))")).toBe(
                boolbase.trueFunc,
            );
            expect(CSSselect._compileUnsafe(":not(:not(:not(*)))")).toBe(
                boolbase.falseFunc,
            );
        });

        it("in :has", () => {
            const matches = CSSselect.selectAll(":has(*)", [dom]);
            expect(matches).toHaveLength(1);
            expect(matches[0]).toBe(dom);

            expect(CSSselect._compileUnsafe(":has(:nth-child(-1n-1))")).toBe(
                boolbase.falseFunc,
            );

            const matches2 = CSSselect.selectAll(
                "p:has(+ *)",
                parseDocument("<p><p>"),
            );
            expect(matches2).toHaveLength(1);
            expect(matches2[0]).toHaveProperty("tagName", "p");
        });

        it("in :is", () => {
            expect(CSSselect._compileUnsafe(":is(*)")).toBe(boolbase.trueFunc);
            expect(CSSselect._compileUnsafe(":is(:nth-child(-1n-1))")).toBe(
                boolbase.falseFunc,
            );
            expect(CSSselect._compileUnsafe(":is(:not(:not(*)))")).toBe(
                boolbase.trueFunc,
            );
            expect(CSSselect._compileUnsafe(":is(*, :scope)")).toBe(
                boolbase.trueFunc,
            );
        });

        it("should skip unsatisfiable", () =>
            expect(CSSselect._compileUnsafe("* :not(*) foo")).toBe(
                boolbase.falseFunc,
            ));

        it("should promote universally valid", () =>
            expect(CSSselect._compileUnsafe("*, foo")).toBe(boolbase.trueFunc));

        it("should respect case and root filters in tag lists", () => {
            const query = "p,span,DIV";
            expect(CSSselect.is(dom, query)).toBe(true);
            expect(CSSselect.is(dom, query, { xmlMode: true })).toBe(false);
            expect(
                CSSselect.is(dom, query, { rootFunc: boolbase.falseFunc }),
            ).toBe(false);
        });

        it("should promote `rootFunc`", () => {
            const rootFunction = vi.fn(); // Used as a function reference.
            expect(
                CSSselect._compileUnsafe(":is(*), foo", {
                    rootFunc: rootFunction,
                }),
            ).toBe(rootFunction);
        });

        it("should not modify `boolbase.falseFunc`", () => {
            expect(CSSselect.compile(":scope + :not(*)")).toBe(
                boolbase.falseFunc,
            );
            expect(boolbase.falseFunc).not.toHaveProperty(
                "shouldTestNextSiblings",
            );
        });

        it("should validate later alternatives after a universal selector", () => {
            expect(() => CSSselect.compile("*, :unmatched(foo)")).toThrow(
                "Unknown pseudo-class :unmatched",
            );
        });

        it("should expand next siblings when a universal selector shares a list with a sibling combinator", () => {
            const document = parseDocument("<p>1</p><p>2</p>");
            const [first, second] = document.children as Element[];

            expect(CSSselect.selectAll("*, :scope + p", first)).toStrictEqual([
                first,
                second,
            ]);
            expect(CSSselect.selectAll(":scope + p, *", first)).toStrictEqual([
                first,
                second,
            ]);
            expect(CSSselect.selectAll("*", first)).toStrictEqual([]);
            // A sibling alternative compiled to `falseFunc` adds no flag to a list that matches every element.
            expect(
                CSSselect.selectAll("*, :scope + :not(*)", first),
            ).toStrictEqual([]);
            // This `:has()` argument doesn't match every element, so it needs the original flag.
            expect(
                CSSselect.selectAll(
                    ":has(:is(:scope) + p, + :not(*))",
                    document,
                ),
            ).toStrictEqual([first]);

            const compiled = CSSselect.compile(
                "*, :scope + p",
                undefined,
                first,
            );
            expect(CSSselect.selectAll(compiled, first)).toStrictEqual([
                first,
                second,
            ]);

            const rootFunction = Object.freeze(
                (element: Element) => element === second,
            );
            expect(
                CSSselect.selectAll("*, :scope + p", first, {
                    rootFunc: rootFunction,
                }),
            ).toStrictEqual([second]);
        });

        it("should preserve predicate identity in nested selector lists", () => {
            const document = parseDocument("<div><p></p></div>");
            const [div] = document.children as Element[];
            function isDiv(element: AnyNode): boolean {
                return element === div;
            }

            expect(
                CSSselect.selectAll("div > p, :is(*, :scope + p)", document, {
                    rootFunc: isDiv,
                }),
            ).toStrictEqual([div]);
            expect(CSSselect._compileUnsafe("p:not(*, :scope + p)")).toBe(
                boolbase.falseFunc,
            );
        });
    });

    describe(":matches", () => {
        it("should select multiple elements", () => {
            let matches = CSSselect.selectAll(":matches(p, div)", [dom]);
            expect(matches).toHaveLength(2);
            matches = CSSselect.selectAll(":matches(div, :not(div))", [dom]);
            expect(matches).toHaveLength(2);
            matches = CSSselect.selectAll(
                ":matches(boo, baa, tag, div, foo, bar, baz)",
                [dom],
            );
            expect(matches).toHaveLength(1);
            expect(matches[0]).toBe(dom);
        });

        it("should support traversals", () => {
            let matches = CSSselect.selectAll(":matches(div p)", [dom]);
            expect(matches).toHaveLength(1);
            expect(matches[0].name).toBe("p");

            matches = CSSselect.selectAll(":matches(div > p)", [dom]);
            expect(matches).toHaveLength(1);
            expect(matches[0].name).toBe("p");

            matches = CSSselect.selectAll(":matches(p < div)", [dom]);
            expect(matches).toHaveLength(1);
            expect(matches[0].name).toBe("div");

            expect(() => CSSselect.selectAll(":matches(> p)", [dom])).toThrow(
                "`relativeSubselectors`",
            );

            matches = CSSselect.selectAll(":matches(> p)", [dom], {
                relativeSubselectors: true,
            });
            expect(matches).toHaveLength(1);
            expect(matches[0].name).toBe("p");

            matches = CSSselect.selectAll("div:has(:is(:scope p))", [dom]);
            expect(matches).toHaveLength(1);
            expect(matches[0].name).toBe("div");

            const [multiLevelDom] = parseDocument("<a><b><c><d>")
                .children as Element[];
            matches = CSSselect.selectAll(":is(* c)", multiLevelDom);
            expect(matches).toHaveLength(1);
            expect(matches[0].name).toBe("c");
        });

        it("should support alias :is", () => {
            let matches = CSSselect.selectAll(":is(p, div)", [dom]);
            expect(matches).toHaveLength(2);
            matches = CSSselect.selectAll(":is(div, :not(div))", [dom]);
            expect(matches).toHaveLength(2);
            matches = CSSselect.selectAll(
                ":is(boo, baa, tag, div, foo, bar, baz)",
                [dom],
            );
            expect(matches).toHaveLength(1);
            expect(matches[0]).toBe(dom);
        });

        it("should support alias :where", () => {
            let matches = CSSselect.selectAll(":where(p, div)", [dom]);
            expect(matches).toHaveLength(2);
            matches = CSSselect.selectAll(":where(div, :not(div))", [dom]);
            expect(matches).toHaveLength(2);
            matches = CSSselect.selectAll(
                ":where(boo, baa, tag, div, foo, bar, baz)",
                [dom],
            );
            expect(matches).toHaveLength(1);
            expect(matches[0]).toBe(dom);
        });
    });

    describe("parent selector (<)", () => {
        it("should select the right element", () => {
            const matches = CSSselect.selectAll("p < div", [dom]);
            expect(matches).toHaveLength(1);
            expect(matches[0]).toBe(dom);
        });
        it("should not select nodes without children", () => {
            const matches = CSSselect.selectAll("p < div", [dom]);
            expect(matches).toStrictEqual(CSSselect.selectAll("* < *", [dom]));
        });
    });

    describe("selectOne", () => {
        it("should select elements in traversal order", () => {
            expect(CSSselect.selectOne("p", [dom])).toBe(dom.children[0]);
            expect(CSSselect.selectOne(":contains(foo)", [dom])).toBe(dom);
        });
        it("should take shortcuts when applicable", () => {
            let match = CSSselect.selectOne(boolbase.falseFunc, {
                get length() {
                    throw new Error("Did not take shortcut");
                },
            });
            expect(match).toBeNull();
            match = CSSselect.selectOne("*", []);
            expect(match).toBeNull();
        });
        it("should properly handle root elements", () => {
            expect(CSSselect.selectOne("div:root", [dom])).toBe(dom);
            expect(CSSselect.selectOne("* > div", [dom])).toBeNull();
        });
    });

    describe("options", () => {
        const options = { xmlMode: true };
        it("should recognize xmlMode in :has and :not", () => {
            expect(CSSselect.is(xmlDom, "DiV:has(P)", options)).toBe(true);
            expect(CSSselect.is(xmlDom, "DiV:not(div)", options)).toBe(true);
            expect(
                CSSselect.is(xmlDom.children[0], "DiV:has(P) :not(p)", options),
            ).toBe(true);
        });

        it("should recognize contexts", () => {
            const div = CSSselect.selectAll("div", [dom]);
            const p = CSSselect.selectAll("p", [dom]);

            expect(CSSselect.selectOne("div", div, { context: div })).toBe(
                div[0],
            );
            expect(CSSselect.selectOne("div", div, { context: p })).toBe(null);
            expect(
                CSSselect.selectAll("p", div, { context: div }),
            ).toStrictEqual(p);
        });

        it("should not crash when siblings repeat", () => {
            const dom = parseDocument("<div></div>".repeat(51))
                .children as Element[];

            expect(
                CSSselect.selectAll("+div", dom, { context: dom }),
            ).toHaveLength(50);
        });

        it("should not revisit siblings for chained general sibling combinators", () => {
            const dom = parseDocument("<div></div>".repeat(100))
                .children as Element[];
            let nameCallCount = 0;
            const adapter = {
                ...DomUtils,
                isTag,
                getName(node: Element) {
                    nameCallCount++;
                    return DomUtils.getName(node);
                },
            };

            expect(
                CSSselect.selectAll("article ~ div ~ div", dom, { adapter }),
            ).toHaveLength(0);
            expect(nameCallCount).toBeLessThan(15_000);
        });

        it("should not reuse sibling results across anchors for aliased `:scope`", () => {
            const dom = parseDocument(
                '<div id="a"></div><b></b><c></c><div id="d"></div><c></c>',
            );

            expect(
                CSSselect.selectAll<AnyNode, Element>(
                    "div:has(~ :is(:anchor ~ b ~ c))",
                    dom,
                    { pseudos: { anchor: ":scope" } },
                ).map((element) => element.attribs["id"]),
            ).toStrictEqual(["a"]);
        });

        it("should support chained sibling combinators on primitive nodes", () => {
            const names = ["a", "b", "c"];
            const nodes = [0, 1, 2];
            const adapter: Adapter<number, number> = {
                isTag: (_node): _node is number => true,
                getName: (node) => names[node],
                getChildren: () => [],
                getParent: () => null,
                getSiblings: () => nodes,
                getAttributeValue: (node, name) =>
                    name === "id" ? names[node] : undefined,
                hasAttrib: () => false,
                getText: () => "",
                removeSubsets: (list) => list,
            };

            expect(
                CSSselect.selectAll("a ~ b ~ c", nodes, { adapter }),
            ).toStrictEqual([2]);
        });

        it("should support chained sibling combinators below a primitive root", () => {
            const elements = [{ name: "a" }, { name: "b" }, { name: "c" }];
            type Item = (typeof elements)[number];
            const adapter: Adapter<Item | "root", Item> = {
                isTag: (node): node is Item => typeof node === "object",
                getName: (node) => node.name,
                getChildren: (node) => (node === "root" ? elements : []),
                getParent: () => "root",
                getSiblings: () => elements,
                getAttributeValue: (node, name) =>
                    name === "id" ? node.name : undefined,
                hasAttrib: () => false,
                getText: () => "",
                removeSubsets: (list) => list,
            };

            expect(
                CSSselect.selectAll("a ~ b ~ c", "root", { adapter }),
            ).toStrictEqual([elements[2]]);
        });

        it("should not reuse sibling results across primitive `:has()` anchors", () => {
            type Item = number | { name: string; parent: number };
            const inner = [
                { name: "p", parent: 2 },
                { name: "b", parent: 2 },
                { name: "c", parent: 2 },
            ];
            const outer: Item[] = [2, { name: "b", parent: 1 }];
            function children(node: Item | "root"): Item[] {
                return node === "root"
                    ? [1]
                    : node === 1
                      ? outer
                      : node === 2
                        ? inner
                        : [];
            }
            function parentOf(node: Item) {
                return typeof node === "number"
                    ? node === 1
                        ? null
                        : 1
                    : node.parent;
            }
            const adapter: Adapter<Item | "root", Item> = {
                isTag: (node): node is Item => node !== "root",
                getName: (node) =>
                    typeof node === "number" ? "div" : node.name,
                getChildren: children,
                getParent: parentOf,
                getSiblings: (node) => {
                    if (node === "root") return [node];
                    const parent = parentOf(node);
                    return parent === null ? [node] : children(parent);
                },
                getAttributeValue: (node, name) =>
                    name === "id" && typeof node === "number"
                        ? String(node)
                        : undefined,
                hasAttrib: () => false,
                getText: () => "",
                removeSubsets: (list) => list,
            };

            expect(
                CSSselect.selectAll("div:has(:scope > p ~ b ~ c)", "root", {
                    adapter,
                }),
            ).toStrictEqual([2]);
        });

        it("should match chained siblings when `WeakRef` is not available", () => {
            // oxlint-disable-next-line unicorn/no-useless-undefined -- `stubGlobal` requires the value.
            vi.stubGlobal("WeakRef", undefined);
            try {
                const dom = parseDocument("<div><p></p><b></b><c></c></div>");
                expect(
                    CSSselect.selectAll("div:has(:scope > p ~ b ~ c)", dom),
                ).toHaveLength(1);
            } finally {
                vi.unstubAllGlobals();
            }
        });

        it("should read the whole context again when a compiled query is reused", () => {
            const [a, b, p, d] = parseDocument(
                "<a></a><b></b><p></p><div></div>",
            ).children as Element[];
            const context: AnyNode[] = [d, d];
            const query = CSSselect.compile<AnyNode, Element>(
                ":scope ~ p ~ div",
                {},
                context,
            );

            expect(query(d)).toBe(false);
            context[1] = b;
            expect(query(d)).toBe(true);
            expect(a).toBeDefined();
            expect(p).toBeDefined();
        });

        it("should not reuse sibling results when `:nth-child(... of S)` reads the context", () => {
            const dom = parseDocument(
                '<section><div id="x"></div><b></b><div id="y"></div><c></c></section>',
            );
            const options = { pseudos: { me: ":scope" } };
            function ids(selector: string, shouldCache: boolean) {
                return CSSselect.selectAll<AnyNode, Element>(selector, dom, {
                    ...options,
                    cacheResults: shouldCache,
                }).map((element) => element.attribs["id"]);
            }

            for (const selector of [
                "div:has(~ :is(:nth-child(1 of :scope) ~ b ~ c))",
                "div:has(~ :is(:nth-last-child(2 of :scope, b) ~ b ~ c))",
                "div:has(~ :is(:nth-child(1 of :me) ~ b ~ c))",
            ]) {
                expect(ids(selector, true)).toStrictEqual(ids(selector, false));
                expect(ids(selector, true)).toStrictEqual(["x"]);
            }
        });

        it("should cache results by default", () => {
            const [dom] = parseDocument('<div><p id="foo">bar</p></div>')
                .children as Element[];
            const selector = ":has(#bar) p";
            const query = CSSselect.compile(selector);

            expect(CSSselect.selectAll(query, [dom])).toHaveLength(0);
            (dom.childNodes[0] as Element).attribs["id"] = "bar";

            expect(CSSselect.selectAll(selector, [dom])).toHaveLength(1);
            // The query should be cached and the changed attribute should be ignored.
            expect(CSSselect.selectAll(query, [dom])).toHaveLength(0);
        });

        it("should skip cacheing results if asked to", () => {
            const [dom] = parseDocument('<div id="foo"><p>bar</p></div>')
                .children as Element[];
            const query = CSSselect.compile("#bar p", { cacheResults: false });

            expect(CSSselect.selectAll(query, [dom])).toHaveLength(0);
            dom.attribs["id"] = "bar";
            // The query should not be cached, the changed attribute should be picked up.
            expect(CSSselect.selectAll(query, [dom])).toHaveLength(1);
        });

        it("should pass options to sub-selectors", () => {
            expect(
                CSSselect.selectAll("div:is(DiV#FOO):not([ID]):foo", [dom], {
                    xmlMode: true,
                    lowerCaseTags: true,
                    quirksMode: true,
                    pseudos: { foo: "#fOO" },
                }),
            ).toHaveLength(1);
        });

        it("should respect lowerCaseTags: false when xmlMode is disabled", () => {
            const mixedCaseDom = parseDocument(
                "<svg><linearGradient></linearGradient></svg>",
                { lowerCaseTags: false },
            );

            expect(
                CSSselect.selectAll("linearGradient", mixedCaseDom, {
                    lowerCaseTags: false,
                }),
            ).toHaveLength(1);
            expect(
                CSSselect.selectAll("lineargradient", mixedCaseDom, {
                    lowerCaseTags: false,
                }),
            ).toHaveLength(0);
            expect(
                CSSselect.selectAll("svg:has(linearGradient)", mixedCaseDom, {
                    xmlMode: false,
                    lowerCaseTags: false,
                }),
            ).toHaveLength(1);
            expect(CSSselect.selectAll("SVG", mixedCaseDom)).toHaveLength(1);
            expect(
                CSSselect.selectAll("SVG", mixedCaseDom, {
                    xmlMode: true,
                    lowerCaseTags: true,
                }),
            ).toHaveLength(1);
        });

        it("should respect lowerCaseAttributeNames: false when xmlMode is disabled", () => {
            const mixedCaseDom = parseDocument(
                '<svg><linearGradient viewBox="0 0 10 10" type="TEXT"></linearGradient></svg><input TYPE="TEXT" lin\u{212A}="A">',
                { lowerCaseTags: false, lowerCaseAttributeNames: false },
            );

            expect(
                CSSselect.selectAll("[viewBox]", mixedCaseDom, {
                    lowerCaseAttributeNames: false,
                }),
            ).toHaveLength(1);
            expect(
                CSSselect.selectAll("[viewbox]", mixedCaseDom, {
                    lowerCaseAttributeNames: false,
                }),
            ).toHaveLength(0);
            expect(
                CSSselect.selectAll(
                    'svg:has([viewBox="0 0 10 10"])',
                    mixedCaseDom,
                    { xmlMode: false, lowerCaseAttributeNames: false },
                ),
            ).toHaveLength(1);
            expect(
                CSSselect.selectAll('[type="text"]', mixedCaseDom, {
                    lowerCaseAttributeNames: false,
                }),
            ).toHaveLength(1);
            expect(
                CSSselect.selectAll<AnyNode, Element>(
                    '[TYPE="text"]',
                    mixedCaseDom,
                    { lowerCaseAttributeNames: false },
                ).map((element) => element.name),
            ).toEqual(["input"]);
            expect(
                CSSselect.selectAll('[lin\u{212A}="a"]', mixedCaseDom, {
                    lowerCaseAttributeNames: false,
                }),
            ).toHaveLength(0);
            expect(
                CSSselect.selectAll('[TYPE="TEXT"]', mixedCaseDom, {
                    xmlMode: true,
                    lowerCaseAttributeNames: true,
                }),
            ).toHaveLength(1);
        });

        it("should not mutate parsed attribute selector names when lower-casing", () => {
            const mixedCaseDom = parseDocument(
                '<svg><linearGradient viewBox="0 0 10 10"></linearGradient></svg>',
                { lowerCaseTags: false, lowerCaseAttributeNames: false },
            );
            const parsed = parse("[viewBox]");

            expect(CSSselect.selectAll(parsed, mixedCaseDom)).toHaveLength(0);
            expect(
                CSSselect.selectAll(parsed, mixedCaseDom, {
                    lowerCaseAttributeNames: false,
                }),
            ).toHaveLength(1);
            expect(
                CSSselect.selectAll(parsed, mixedCaseDom, { xmlMode: true }),
            ).toHaveLength(1);
        });
    });

    describe("optional adapter methods", () => {
        it("should support prevElementSibling", () => {
            const adapter: Adapter<AnyNode, Element> = { ...DomUtils, isTag };
            delete adapter.prevElementSibling;

            const dom = parseDocument(`${"<p>foo".repeat(10)}<div>bar</div>`)
                .children as Element[];

            expect(
                CSSselect.selectAll("p + div", dom, { adapter }),
            ).toStrictEqual(CSSselect.selectAll("p + div", dom));
        });

        it("should support isHovered", () => {
            const dom = parseDocument("<p>foo".repeat(10))
                .children as Element[];

            const adapter = {
                ...DomUtils,
                isTag,
                isHovered: (element: Element) =>
                    element === dom[dom.length - 1],
            };

            const selection = CSSselect.selectAll("p:hover", dom, { adapter });
            expect(selection).toHaveLength(1);
            expect(selection[0]).toBe(dom[dom.length - 1]);
        });

        it("should not match any elements if `isHovered` is not defined", () => {
            const dom = parseDocument("<p>foo".repeat(10));
            expect(CSSselect.selectAll("p:hover", dom)).toHaveLength(0);
        });
    });
});
