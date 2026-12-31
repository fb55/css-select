import { type AnyNode, type Element, isTag } from "domhandler";
import { DomUtils, parseDocument } from "htmlparser2";
import { describe, expect, it } from "vitest";

import * as CSSselect from "../src/index.js";
import type { Adapter } from "../src/types.js";

/**
 * Return the ids of elements with an `id` that match `selector`.
 * @param selector - Selector to match.
 * @param root - Root to search below.
 * @param options - Options for the query.
 */
function ids(
    selector: string,
    root: AnyNode,
    options?: CSSselect.Options<AnyNode, Element>,
): string[] {
    return CSSselect.selectAll<AnyNode, Element>(
        `[id]${selector}`,
        root,
        options,
    ).map((element) => element.attribs["id"]);
}

describe(":disabled", () => {
    it("should disable controls, fieldsets and the options of selects inside a disabled fieldset", () => {
        const dom = parseDocument(
            '<fieldset disabled><input id="input"><div id="div"><fieldset id="inner"></fieldset><select id="select"><optgroup id="group"><option id="option"></option></optgroup></select></div></fieldset><fieldset id="outer"><input id="free"></fieldset>',
        );
        expect(ids(":disabled", dom)).toStrictEqual([
            "input",
            "inner",
            "select",
            "group",
            "option",
        ]);
        expect(ids(":enabled", dom)).toStrictEqual(["outer", "free"]);
    });

    it("should disable options by their own attribute or a disabled optgroup parent", () => {
        const dom = parseDocument(
            '<select><optgroup disabled id="group"><option id="inherited"></option></optgroup><optgroup><option disabled id="own"></option></optgroup></select>',
        );
        expect(ids(":disabled", dom)).toStrictEqual([
            "group",
            "inherited",
            "own",
        ]);
    });

    it.each([
        // The options of a select, but not those of another one.
        [
            '<select disabled id="a"><option id="b"></option><optgroup id="c"><option id="d"></option></optgroup></select><select id="x"><option id="x"></option></select>',
            ["a", "b", "c", "d"],
        ],
        // A select in the first legend of a disabled fieldset is enabled.
        [
            '<fieldset disabled><legend><select id="x"><option id="x"></option></select></legend></fieldset>',
            [],
        ],
        // Other elements can wrap options and optgroups.
        [
            '<select disabled id="a"><div><option id="b"></option><optgroup id="c"><div><option id="d"></option></div></optgroup></div></select>',
            ["a", "b", "c", "d"],
        ],
        // The nearest optgroup counts, and one inside another keeps its own state.
        [
            '<select disabled id="a"><optgroup disabled id="b"><div><option id="c"></option><optgroup id="x"><option id="x"></option></optgroup></div></optgroup></select>',
            ["a", "b", "c"],
        ],
        // The nearest select counts.
        [
            '<select disabled id="a"><div><select id="x"><option id="x"></option></select></div></select><select id="x"><div><select disabled id="b"><option id="c"></option></select></div></select>',
            ["a", "b", "c"],
        ],
        // The options of a datalist, a selectedcontent, SVG/MathML or another option are not the select's.
        [
            '<select disabled id="a"><div><datalist><option id="x"></option></datalist><selectedcontent><option id="x"></option></selectedcontent><svg><option id="x"></option></svg><math><option id="x"></option></math></div><option id="b"><div><option id="x"></option></div></option></select>',
            ["a", "b"],
        ],
    ])("should disable options and optgroups in %s", (html, disabled) => {
        const dom = parseDocument(html);
        expect(ids(":disabled", dom)).toStrictEqual(disabled);
        expect(CSSselect.selectAll("p :disabled", dom)).toHaveLength(0);
    });

    it("should use a selector in `pseudos` instead of the built-in rules", () => {
        const dom = parseDocument('<option id="a"></option><input disabled>');
        const options = { pseudos: { disabled: "option" } };
        expect(ids(":disabled", dom, options)).toStrictEqual(["a"]);
    });

    it("should look for the select again with `cacheResults` off", () => {
        const dom = parseDocument(
            '<select disabled><div><p><option id="option"></option></p></div></select><select></select>',
        );
        const [disabled, enabled] = dom.children as Element[];
        const isDisabled = CSSselect.compile<AnyNode, Element>(":disabled", {
            cacheResults: false,
        });
        const wrapper = disabled.children[0] as Element;
        const option = CSSselect.selectOne<AnyNode, Element>(
            "option",
            dom,
        ) as Element;

        expect(isDisabled(option)).toBe(true);
        DomUtils.appendChild(enabled, wrapper);
        expect(isDisabled(option)).toBe(false);
    });

    it("should exempt only the first legend child", () => {
        const dom = parseDocument(
            '<fieldset disabled><div></div><legend><input id="first"></legend><legend><input id="second"></legend></fieldset>',
        );
        expect(ids(":disabled", dom)).toStrictEqual(["second"]);
    });

    it("should check each disabled fieldset ancestor", () => {
        const dom = parseDocument(
            '<fieldset disabled><legend><fieldset disabled id="inner"><legend><input id="exempt"></legend></fieldset></legend><fieldset disabled><legend><input id="outer"></legend></fieldset></fieldset>',
        );
        expect(ids(":disabled", dom)).toStrictEqual(["inner", "outer"]);
    });

    it("should find a disabled fieldset above the search root", () => {
        const dom = parseDocument(
            '<fieldset disabled><div id="root"><input id="input"></div></fieldset>',
        );
        const root = CSSselect.selectOne<AnyNode, Element>("#root", dom);
        expect(root).not.toBeNull();
        expect(ids(":disabled", root as Element)).toStrictEqual(["input"]);
    });

    it("should disable siblings whose ancestors an earlier control checked", () => {
        const dom = parseDocument(
            '<fieldset disabled><div><div><div><input id="a"></div><div><input id="b"></div></div><div><div><input id="c"></div><div><input id="d"></div></div></div></fieldset>',
        );
        expect(ids(":disabled", dom)).toStrictEqual(["a", "b", "c", "d"]);
    });

    it.each([
        ["fieldset", "input", true],
        ["fieldset", "input", false],
        ["select", "option", true],
        ["select", "option", false],
    ])(
        "should check ancestors of an adapter with numeric nodes (%s, %s, cacheResults: %s)",
        (outer, inner, cacheResults) => {
            // Node 1 is a disabled fieldset or select, holding div 0, which holds div 3 with node 2.
            const adapter: Adapter<number, number> = {
                isTag: (node): node is number => node >= 0,
                getAttributeValue: (): undefined => undefined,
                getChildren: (node) => [[3], [0], [], [2]][node],
                getName: (node) => ["div", outer, inner, "div"][node],
                getParent: (node) => [1, null, 3, 0][node],
                getSiblings: (node) => [node],
                getText: () => "",
                hasAttrib: (node) => node === 1,
                removeSubsets: (nodes) => nodes,
            };
            const options = {
                adapter,
                cacheResults,
                relativeSubselectors: true,
            };

            expect(
                CSSselect.selectAll(":disabled", [1], options),
            ).toStrictEqual([1, 2]);
            expect(
                CSSselect.selectAll(":has(:disabled)", [1], options),
            ).toStrictEqual([1, 0, 3]);
        },
    );

    it.each([true, false])(
        "should match `:has(:disabled)` on an adapter with numeric nodes (relativeSubselectors: %s)",
        (relativeSubselectors) => {
            // Node 0 is a div, holding input 1, which is disabled.
            const adapter: Adapter<number, number> = {
                isTag: (node): node is number => node >= 0,
                getAttributeValue: (): undefined => undefined,
                getChildren: (node) => [[1], []][node],
                getName: (node) => ["div", "input"][node],
                getParent: (node) => [null, 0][node],
                getSiblings: (node) => [node],
                getText: () => "",
                hasAttrib: (node) => node === 1,
                removeSubsets: (nodes) => nodes,
            };

            expect(
                CSSselect.selectAll(":has(:disabled)", [0], {
                    adapter,
                    relativeSubselectors,
                }),
            ).toStrictEqual([0]);
        },
    );

    it.each(["div", "selectedcontent"])(
        "should read a bounded number of names with functions as nodes in nested %s elements",
        (wrapper) => {
            // Node 0 is a select; nodes 1 to n are nested wrappers; the last one holds n options.
            const n = 100;
            const nodes = Array.from(
                { length: 2 * n + 1 },
                (_, id) => () => id,
            );
            let reads = 0;
            const adapter: Adapter<() => number, () => number> = {
                isTag: (node): node is () => number => node() >= 0,
                getAttributeValue: (): undefined => undefined,
                getChildren: (node) =>
                    node() < n
                        ? [nodes[node() + 1]]
                        : node() === n
                          ? nodes.slice(n + 1)
                          : [],
                getName(node) {
                    reads++;
                    return node() === 0
                        ? "select"
                        : node() > n
                          ? "option"
                          : wrapper;
                },
                getParent: (node) =>
                    node() === 0 ? null : nodes[Math.min(node() - 1, n)],
                getSiblings: (node) => [node],
                getText: () => "",
                hasAttrib: () => false,
                removeSubsets: (list) => list,
            };

            expect(
                CSSselect.selectAll("option:disabled", [nodes[0]], { adapter }),
            ).toHaveLength(0);
            expect(reads).toBeLessThan(40 * n);
        },
    );

    it.each([
        ["nested inputs", (n: number) => "<div><input>".repeat(n)],
        ["deep inputs", (n: number) => "<div>".repeat(n) + "<input>".repeat(n)],
        [
            "deep options",
            (n: number) => "<div>".repeat(n) + "<option>".repeat(n),
        ],
    ])("should read a bounded number of names with %s", (_, html) => {
        const n = 1000;
        let reads = 0;
        const adapter: Adapter<AnyNode, Element> = {
            ...DomUtils,
            isTag,
            getName(element) {
                reads++;
                return DomUtils.getName(element);
            },
        };

        const disabled = CSSselect.selectAll(
            ":disabled",
            parseDocument(html(n)),
            { adapter },
        );
        expect(disabled).toHaveLength(0);
        expect(reads).toBeLessThan(40 * n);
    });
});
