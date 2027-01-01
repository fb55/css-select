import { type AnyNode, type Element, isTag } from "domhandler";
import { DomUtils, parseDocument } from "htmlparser2";
import { describe, expect, it } from "vitest";

import * as CSSselect from "../src/index.js";
import type { Adapter } from "../src/types.js";

describe(":selected", () => {
    it.each([
        // Only a drop-down selects its first option.
        ['<select size=" +2px"><option id="x"></select>', []],
        ['<select size="1.5"><option id="a"></select>', ["a"]],
        ['<select size="4294967296"><option id="a"></select>', ["a"]],
        // The first enabled option.
        [
            '<select><option id="x" disabled></option><optgroup disabled><option id="x"></optgroup><optgroup><option id="a"></optgroup><option id="x"></select>',
            ["a"],
        ],
        // The last marked option, also a disabled one or in a list box.
        [
            '<select size="2"><optgroup><option id="x" selected></optgroup><optgroup disabled><option id="a" disabled selected></optgroup></select>',
            ["a"],
        ],
        // Options that are not in the select's list keep their own mark.
        [
            '<select><div><datalist><option id="a" selected></option></datalist></div><optgroup><div><optgroup><option id="b" selected></option></optgroup></div></optgroup><div><select><option id="c"></option></select></div><div><option id="d"></option></div><option><div><option id="e" selected></option></div></option></select>',
            ["a", "b", "c", "d", "e"],
        ],
        [
            '<select><svg><option id="x"></option></svg><math><option id="x"></option></math><option id="a"></option></select>',
            ["a"],
        ],
    ])("should find the selected options in %s", (html, ids) => {
        const { children } = parseDocument(html);
        const [select] = children as Element[];

        for (const selector of ["[id]:selected", "[id]:checked"]) {
            // Searching each child of the select by itself finds the same options.
            for (const roots of [children, select.children]) {
                const matches = roots.flatMap((root) =>
                    CSSselect.selectAll<AnyNode, Element>(selector, [root]),
                );
                expect(matches.map((element) => element.attribs["id"])).toEqual(
                    ids,
                );
            }
        }
    });

    it("should pick the default again with cacheResults off", () => {
        const dom = parseDocument(
            '<div><div><option id="a" selected></option></div></div><select><option id="b"></option><option id="c"></option></select>',
        );
        const [wrapper, select] = dom.children as Element[];
        const query = CSSselect.compile<AnyNode, Element>("option:selected", {
            cacheResults: false,
        });
        function ids() {
            return CSSselect.selectAll<AnyNode, Element>(query, dom).map(
                (element) => element.attribs["id"],
            );
        }

        expect(ids()).toEqual(["a", "b"]);
        DomUtils.prependChild(select, wrapper);
        (select.children[2] as Element).attribs["selected"] = "";
        expect(ids()).toEqual(["c"]);
    });

    it.each([
        // The walk up and the choice are shared by all options.
        [true, 10],
        // Each option walks up and reads the list once.
        [false, 200],
    ])(
        "should read few nodes per nested option (cacheResults: %s)",
        (cacheResults, limit) => {
            const depth = 100;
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
                getChildren(node) {
                    reads++;
                    return DomUtils.getChildren(node);
                },
            };

            expect(
                CSSselect.selectAll("option:selected", dom, {
                    adapter,
                    cacheResults,
                }),
            ).toHaveLength(1);
            expect(reads).toBeLessThan(limit * depth);
        },
    );

    it("should support adapters with numbers as nodes", () => {
        // Each node holds the next one.
        const names = ["select", "div", "div", "option"];
        const adapter: Adapter<number, number> = {
            isTag: (node): node is number => node >= 0,
            getAttributeValue: (): undefined => undefined,
            getChildren: (node) => (node < 3 ? [node + 1] : []),
            getName: (node) => names[node],
            getParent: (node) => (node > 0 ? node - 1 : null),
            getSiblings: (node) => [node],
            getText: () => "",
            hasAttrib: () => false,
            removeSubsets: (nodes) => nodes,
        };

        expect(
            CSSselect.selectAll("option:selected", [0], { adapter }),
        ).toEqual([3]);
    });
});
