import * as boolbase from "boolbase";
import { AttributeAction, SelectorType } from "css-what";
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
        it("should read an array context a bounded number of times for `:scope`", () => {
            const count = 2000;
            const [div] = parseDocument(
                `<div>${"<p><b></b></p>".repeat(count)}</div>`,
            ).children as Element[];
            let reads = 0;
            const context = new Proxy(div.children, {
                get(target, key, receiver) {
                    reads++;
                    return Reflect.get(target, key, receiver);
                },
            });

            expect(CSSselect.selectAll("> b", div, { context })).toHaveLength(
                count,
            );
            // Scans read the context up to 64 times before a set is used.
            expect(reads).toBeLessThanOrEqual(100 * count);
        });
        it("should match `:scope` against the context as `removeSubsets` leaves it", () => {
            const [div, section] = parseDocument(
                `<div><b id=outer></b><p><b id=inner></b></p>${"<i></i>".repeat(100)}</div><section><b></b></section>`,
            ).children as Element[];
            const context = [div, ...(div.children as Element[])];
            const inner = (div.children[1] as Element).children[0] as Element;
            const query = CSSselect.compile("> b", undefined, context);

            // Misses read the whole context; after 64 of them, a set is used.
            for (let index = 0; index < 100; index++) {
                expect(query(section.children[0] as Element)).toBe(false);
            }
            expect(query(inner)).toBe(true);
            // `selectAll` drops the nested nodes from the context before testing.
            expect(
                CSSselect.selectAll(query, context).map(
                    (element) => element.attribs["id"],
                ),
            ).toStrictEqual(["outer"]);
            expect(query(inner)).toBe(false);
        });
        it("should find NaN and holes in a long context for `:scope` as `includes` does", () => {
            const context: unknown[] = Array.from({ length: 64 }, () => ({}));
            context.push(Number("NaN"));
            // A hole, which `includes` reads as `undefined`.
            context.length++;
            const query = CSSselect._compileUnsafe<unknown, unknown>(
                ":scope",
                undefined,
                context,
            );

            expect(query(Number("NaN"))).toBe(true);
            expect(query(undefined)).toBe(true);
        });
        it("should scan a long context afresh for `:scope` once its length changes", () => {
            const [other, ...items] = CSSselect.selectAll(
                "i",
                parseDocument("<i></i>".repeat(101)),
            );
            let reads = 0;
            const context = new Proxy(items, {
                get(target, key, receiver) {
                    // Count the indexed slots read.
                    if (typeof key === "string" && !Number.isNaN(Number(key))) {
                        reads++;
                    }
                    return Reflect.get(target, key, receiver);
                },
            });
            const query = CSSselect.compile(":scope", undefined, context);

            // Misses read the whole context; after 64 of them, a set is used.
            for (let index = 0; index < 100; index++) {
                expect(query(other)).toBe(false);
            }
            items.pop();
            reads = 0;
            expect(query(items[0])).toBe(true);
            expect(reads).toBe(1);
        });
        it("should use the current scope members in a new query", () => {
            const [other, ...context] = CSSselect.selectAll(
                "i",
                parseDocument("<i></i>".repeat(101)),
            );
            const query = CSSselect.compile(":scope", undefined, context);
            for (let index = 0; index < 65; index++) query(other);

            context[0] = other;
            expect(CSSselect.compile(":scope", undefined, context)(other)).toBe(
                true,
            );
        });
        it("should support pseudos led by a traversal (#111)", () => {
            const [dom] = parseDocument(
                '<div><div class="foo">a</div><div class="bar">b</div></div>',
            ).children as Element[];
            const a = CSSselect.selectAll(".foo:has(+.bar)", dom);
            expect(a).toHaveLength(1);
            expect(a[0]).toStrictEqual(dom.children[0]);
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
            const record = (name: string, isMatch: boolean) => () => {
                seen.push(name);
                return isMatch;
            };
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

        it("should promote `rootFunc`", () => {
            const rootFunction = vi.fn(); // Used as a function reference.
            expect(
                CSSselect._compileUnsafe(":is(*), foo", {
                    rootFunc: rootFunction,
                }),
            ).toBe(rootFunction);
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
