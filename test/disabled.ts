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
    it("should disable controls and fieldsets inside a disabled fieldset, but not their options", () => {
        const dom = parseDocument(
            '<fieldset disabled><input id="input"><div id="div"><fieldset id="inner"></fieldset><select id="select"><optgroup id="group"><option id="option"></option></optgroup></select></div></fieldset><fieldset id="outer"><input id="free"></fieldset>',
        );
        expect(ids(":disabled", dom)).toStrictEqual([
            "input",
            "inner",
            "select",
        ]);
        expect(ids(":enabled", dom)).toStrictEqual([
            "group",
            "option",
            "outer",
            "free",
        ]);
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

    it.each([
        ["nested elements", (n: number) => "<div><input>".repeat(n)],
        [
            "deep elements",
            (n: number) => "<div>".repeat(n) + "<input>".repeat(n),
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
            "input:disabled",
            parseDocument(html(n)),
            { adapter },
        );
        expect(disabled).toHaveLength(0);
        expect(reads).toBeLessThan(40 * n);
    });
});
