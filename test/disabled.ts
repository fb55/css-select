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

    it("should disable the options and optgroups of a disabled select", () => {
        const dom = parseDocument(
            '<select disabled id="select"><option id="option"></option><optgroup id="group"><option id="grouped"></option></optgroup></select><select id="other"><option id="free"></option></select>',
        );
        expect(ids(":disabled", dom)).toStrictEqual([
            "select",
            "option",
            "group",
            "grouped",
        ]);
        expect(ids(":enabled", dom)).toStrictEqual(["other", "free"]);
    });

    it.each([
        // Wrappers between a select, its optgroups and their options.
        [
            '<select disabled id="a"><div><option id="b"></option><optgroup id="c"><span><option id="d"></option></span></optgroup></div></select>',
            ["a", "b", "c", "d"],
        ],
        // A select follows its fieldset, but not from that fieldset's first legend.
        [
            '<fieldset disabled><legend><select id="x"><div><option id="x"></option></div></select></legend><select id="a"><div><option id="b"></option></div></select></fieldset>',
            ["a", "b"],
        ],
        // An option follows the nearest optgroup above it.
        [
            '<select id="x"><optgroup disabled id="a"><div><option id="b"></option><optgroup id="x"><option id="x"></option></optgroup></div></optgroup></select>',
            ["a", "b"],
        ],
        // Only the nearest select counts.
        [
            '<select disabled id="a"><div><select id="x"><option id="x"></option></select></div></select><select id="x"><div><select disabled id="b"><option id="c"></option></select></div></select>',
            ["a", "b", "c"],
        ],
        // Options outside the select's list of options keep their own state.
        [
            '<select disabled id="a"><div><datalist><option id="x"></option></datalist></div><optgroup id="b"><div><optgroup id="x"><option id="x"></option></optgroup></div></optgroup><div><svg><option id="x"></option></svg></div></select>',
            ["a", "b"],
        ],
        // `selectedcontent` takes an option out of the list, but not from under its optgroup.
        [
            '<select disabled id="a"><optgroup disabled id="b"><selectedcontent><option id="c"></option><selectedcontent><option id="d"></option></selectedcontent></selectedcontent></optgroup><selectedcontent><option id="x"></option><optgroup id="x"></optgroup></selectedcontent></select>',
            ["a", "b", "c", "d"],
        ],
    ])("should disable options and optgroups in %s", (html, disabled) => {
        expect(ids(":disabled", parseDocument(html))).toStrictEqual(disabled);
    });

    it("should match the rest of the selector", () => {
        const dom = parseDocument(
            '<select disabled id="x"><option id="x"></option><div><option id="a"></option><optgroup id="b"></optgroup></div><optgroup disabled id="x"><option id="x"></option></optgroup><option disabled id="x"></option></select>',
        );
        expect(ids(":disabled:is(div > *)", dom)).toStrictEqual(["a", "b"]);
    });

    it("should look for the select again with cacheResults off", () => {
        const dom = parseDocument(
            '<select disabled><div><div><option id="a"></option></div></div><optgroup disabled><selectedcontent><option id="b"></option></selectedcontent></optgroup></select><select></select>',
        );
        const [disabled, enabled] = dom.children as Element[];
        const [wrapper, group] = disabled.children as Element[];
        const query = CSSselect.compile<AnyNode, Element>("option:disabled", {
            cacheResults: false,
        });
        function matches() {
            return CSSselect.selectAll<AnyNode, Element>(query, dom).map(
                (element) => element.attribs["id"],
            );
        }

        expect(matches()).toStrictEqual(["a", "b"]);
        DomUtils.appendChild(enabled, wrapper);
        DomUtils.appendChild(enabled, group.children[0]);
        expect(matches()).toStrictEqual([]);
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

    it("should find a disabled fieldset above the search root with `relativeSubselectors`", () => {
        const dom = parseDocument(
            '<fieldset disabled><div id="root"><input id="input"><select><option id="option"></option></select></div></fieldset>',
        );
        const root = CSSselect.selectOne<AnyNode, Element>("#root", dom);
        expect(root).not.toBeNull();
        expect(
            ids(":disabled", root as Element, { relativeSubselectors: true }),
        ).toStrictEqual(["input", "option"]);
    });

    it("should find a disabled select above the search root", () => {
        const dom = parseDocument(
            '<select disabled><div id="root"><option id="option"></option></div></select>',
        );
        const root = CSSselect.selectOne<AnyNode, Element>("#root", dom);
        expect(root).not.toBeNull();
        expect(ids(":disabled", root as Element)).toStrictEqual(["option"]);
    });

    it("should disable siblings whose ancestors an earlier control checked", () => {
        const dom = parseDocument(
            '<fieldset disabled><div><div><div><input id="a"></div><div><input id="b"></div></div><div><div><input id="c"></div><div><input id="d"></div></div></div></fieldset>',
        );
        expect(ids(":disabled", dom)).toStrictEqual(["a", "b", "c", "d"]);
    });

    it.each([true, false])(
        "should check ancestors of an adapter with numeric nodes (cacheResults: %s)",
        (cacheResults) => {
            // Node 1 is a disabled fieldset, holding div 0, which holds input 2.
            const adapter: Adapter<number, number> = {
                isTag: (node): node is number => node >= 0,
                getAttributeValue: (): undefined => undefined,
                getChildren: (node) => [[2], [0], []][node],
                getName: (node) => ["div", "fieldset", "input"][node],
                getParent: (node) => [1, null, 0][node],
                getSiblings: (node) => [node],
                getText: () => "",
                hasAttrib: (node) => node === 1,
                removeSubsets: (nodes) => nodes,
            };

            expect(
                CSSselect.selectAll("input:disabled", [1], {
                    adapter,
                    cacheResults,
                }),
            ).toStrictEqual([2]);
        },
    );

    it.each([true, false])(
        "should find the select of an adapter with numeric nodes (cacheResults: %s)",
        (cacheResults) => {
            // Node 2 is a disabled select, holding div 1, which holds div 0, which holds option 3.
            const adapter: Adapter<number, number> = {
                isTag: (node): node is number => node >= 0,
                getAttributeValue: (): undefined => undefined,
                getChildren: (node) => [[3], [0], [1], []][node],
                getName: (node) => ["div", "div", "select", "option"][node],
                getParent: (node) => [1, 2, null, 0][node],
                getSiblings: (node) => [node],
                getText: () => "",
                hasAttrib: (node) => node === 2,
                removeSubsets: (nodes) => nodes,
            };

            expect(
                CSSselect.selectAll("option:disabled", [2], {
                    adapter,
                    cacheResults,
                }),
            ).toStrictEqual([3]);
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
        ["nested elements", "input", (n: number) => "<div><input>".repeat(n)],
        [
            "deep elements",
            "input",
            (n: number) => "<div>".repeat(n) + "<input>".repeat(n),
        ],
        [
            "deep options",
            "option",
            (n: number) => "<div>".repeat(n) + "<option>".repeat(n),
        ],
        [
            "options of a deep select",
            "option",
            (n: number) =>
                `${"<div>".repeat(n)}<select>${"<div>".repeat(n)}${"<option>".repeat(n)}`,
        ],
        [
            "options in nested selectedcontent elements",
            "option",
            (n: number) => "<selectedcontent><option></option>".repeat(n),
        ],
    ])("should read a bounded number of names with %s", (_, tag, html) => {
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
            `${tag}:disabled`,
            parseDocument(html(n)),
            { adapter },
        );
        expect(disabled).toHaveLength(0);
        expect(reads).toBeLessThan(40 * n);
    });
});
