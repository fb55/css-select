import { type AnyNode, type Element, isTag } from "domhandler";
import { DomUtils, parseDocument } from "htmlparser2";
import { describe, expect, it } from "vitest";

import * as CSSselect from "../src/index.js";
import type { Adapter } from "../src/types.js";

describe(":selected", () => {
    it.each([
        [" +2px", ["d"]],
        ["1.5", ["a", "d"]],
        ["4294967296", ["a", "d"]],
    ])(
        "should match the first option only in a drop-down (size=%j)",
        (size, ids) => {
            const dom = parseDocument(
                `<select size="${size}"><option id="a"></option><option id="b"></option></select>
                <select size="${size}"><option id="c"></option><option id="d" selected></option></select>`,
            );
            for (const selector of ["option:selected", "option:checked"]) {
                expect(
                    CSSselect.selectAll<AnyNode, Element>(selector, dom).map(
                        (element) => element.attribs["id"],
                    ),
                ).toEqual(ids);
            }
        },
    );

    it.each([
        [
            "skip disabled options",
            '<option id="a" disabled></option><option id="b"></option>',
            ["b"],
        ],
        [
            "look inside optgroups",
            '<optgroup><option id="a"></option></optgroup><option id="b"></option>',
            ["a"],
        ],
        [
            "look inside other elements",
            '<div><option id="a"></option></div><option id="b"></option>',
            ["a"],
        ],
        [
            "skip the options of a disabled optgroup",
            '<optgroup disabled><option id="a"></option></optgroup><optgroup><option id="b"></option></optgroup>',
            ["b"],
        ],
        [
            "keep the last selected option, even if disabled",
            '<option id="a" selected></option><option id="b" disabled selected></option>',
            ["b"],
        ],
        [
            "keep only the last marked option across optgroups",
            '<optgroup><option id="a" selected></option></optgroup><optgroup disabled><option id="b" selected></option></optgroup>',
            ["b"],
        ],
        [
            "leave out options that are not in the select's list",
            '<div><datalist><option id="a" selected></option></datalist></div><optgroup><div><optgroup><option id="b" selected></option></optgroup></div></optgroup><div><select><option id="c"></option></select></div><div><option id="d"></option></div><option><div><option id="e" selected></option></div></option>',
            ["a", "b", "c", "d", "e"],
        ],
        [
            "skip SVG/MathML elements named option",
            '<svg><option id="a"></option></svg><math><option id="b"></option></math><option id="c"></option>',
            ["c"],
        ],
    ])("should %s", (_, options, ids) => {
        const dom = parseDocument(`<select>${options}</select>`);
        for (const selector of ["option:selected", "option:checked"]) {
            expect(
                CSSselect.selectAll<AnyNode, Element>(selector, dom).map(
                    (element) => element.attribs["id"],
                ),
            ).toEqual(ids);
        }
    });

    it("should use the whole select when searching inside an optgroup", () => {
        const dom = parseDocument(
            "<select><optgroup><option>A</option></optgroup><optgroup><option>B</option></optgroup></select>",
        );
        const groups = CSSselect.selectAll<AnyNode, Element>("optgroup", dom);
        for (const selector of [":selected", ":checked"]) {
            expect(
                groups.map(
                    (group) => CSSselect.selectAll(selector, [group]).length,
                ),
            ).toEqual([1, 0]);
        }
    });

    it("should read a select's options once to pick its default", () => {
        const dom = parseDocument(
            `<select><option disabled></option>${'<option id="a"></option>'.repeat(10)}</select>`,
        );
        const select = dom.children[0];
        let reads = 0;
        const adapter: Adapter<AnyNode, Element> = {
            ...DomUtils,
            isTag,
            getChildren(node) {
                if (node === select) reads++;
                return DomUtils.getChildren(node);
            },
        };

        expect(
            CSSselect.selectAll<AnyNode, Element>("option:selected", dom, {
                adapter,
            }).map((element) => element.attribs["id"]),
        ).toEqual(["a"]);
        // Once to find the options to test, once to pick the default.
        expect(reads).toBe(2);
    });

    it("should pick the default again with cacheResults off", () => {
        const dom = parseDocument(
            '<div><div><option id="a" selected></option></div></div><select><option id="b" disabled></option><option id="c"></option><option id="d"></option></select>',
        );
        const [wrapper, select] = dom.children as Element[];
        const option = DomUtils.getElementById("d", dom) as Element;
        const query = CSSselect.compile<AnyNode, Element>("option:selected", {
            cacheResults: false,
        });
        function ids() {
            return CSSselect.selectAll<AnyNode, Element>(query, dom).map(
                (element) => element.attribs["id"],
            );
        }

        expect(ids()).toEqual(["a", "c"]);
        DomUtils.prependChild(select, wrapper);
        option.attribs["selected"] = "";
        expect(ids()).toEqual(["d"]);
    });

    it("should find the select of nested options in linear time", () => {
        // Each `div` holds a deeper `div`, then an option.
        const depth = 500;
        const dom = parseDocument(
            `<select>${"<div>".repeat(depth)}${"<option></option></div>".repeat(depth)}</select>`,
        );
        let reads = 0;
        const adapter: Adapter<AnyNode, Element> = {
            ...DomUtils,
            isTag,
            getParent(node) {
                reads++;
                return DomUtils.getParent(node);
            },
        };

        expect(
            CSSselect.selectAll("option:selected", dom, { adapter }),
        ).toHaveLength(1);
        expect(reads).toBeLessThan(4 * depth);
    });

    it("should not walk up again for each selected option with cacheResults off", () => {
        const depth = 100;
        const dom = parseDocument(
            `<select>${"<div>".repeat(depth)}${"<option selected></option></div>".repeat(depth)}</select>`,
        );
        let reads = 0;
        const adapter: Adapter<AnyNode, Element> = {
            ...DomUtils,
            isTag,
            getParent(node) {
                reads++;
                return DomUtils.getParent(node);
            },
        };

        expect(
            CSSselect.selectAll("option:selected", dom, {
                adapter,
                cacheResults: false,
            }),
        ).toHaveLength(1);
        // Each option walks up once; reading the list adds no walks.
        expect(reads).toBeLessThan(depth * depth);
    });

    it("should find the select above a node that is not an object", () => {
        // An object select holds node 1, then node 2, then an object option.
        const select = { name: "select" };
        const option = { name: "option" };
        type Node = typeof select | number;
        const adapter: Adapter<Node, Node> = {
            isTag: (node): node is Node => typeof node !== "number" || node > 0,
            // oxlint-disable-next-line no-empty-function -- No node has attributes.
            getAttributeValue: () => {},
            getChildren: (node) =>
                node === select
                    ? [1]
                    : node === 1
                      ? [2]
                      : node === 2
                        ? [option]
                        : [],
            getName: (node) => (typeof node === "number" ? "div" : node.name),
            getParent: (node) =>
                node === option
                    ? 2
                    : node === 2
                      ? 1
                      : node === 1
                        ? select
                        : null,
            getSiblings: (node) => [node],
            getText: () => "",
            hasAttrib: () => false,
            removeSubsets: (nodes) => nodes,
        };

        expect(CSSselect.is(option, "option:selected", { adapter })).toBe(true);
    });

    it("should pick the default option of an adapter with numeric nodes", () => {
        // Node 0 is a select holding options 1 and 2.
        const adapter: Adapter<number, number> = {
            isTag: (node): node is number => node >= 0,
            // oxlint-disable-next-line no-empty-function -- No node has attributes.
            getAttributeValue: () => {},
            getChildren: (node) => (node === 0 ? [1, 2] : []),
            getName: (node) => (node === 0 ? "select" : "option"),
            getParent: (node) => (node === 0 ? null : 0),
            getSiblings: () => [1, 2],
            getText: () => "",
            hasAttrib: () => false,
            removeSubsets: (nodes) => nodes,
        };

        expect(
            CSSselect.selectAll("option:selected", [0], { adapter }),
        ).toEqual([1]);
    });
});
