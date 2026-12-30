import type { AnyNode, Element } from "domhandler";
import { parseDocument } from "htmlparser2";
import { describe, expect, it } from "vitest";

import * as CSSselect from "../src/index.js";

describe("aliases with `relativeSubselectors`", () => {
    it("should read a built-in alias against the whole document", () => {
        const option = CSSselect.selectOne<AnyNode, Element>(
            "option",
            parseDocument("<optgroup disabled><option></option></optgroup>"),
        ) as Element;
        expect(
            CSSselect.selectAll(":disabled", [option], {
                relativeSubselectors: true,
            }),
        ).toStrictEqual([option]);
    });

    it("should read a string in `pseudos` from the root inside a built-in alias", () => {
        const select = CSSselect.selectOne<AnyNode, Element>(
            "select",
            parseDocument(
                "<select><option></option><option></option></select>",
            ),
        ) as Element;
        expect(
            CSSselect.selectAll(":checked", select, {
                relativeSubselectors: true,
                pseudos: { selected: "> option" },
            }),
        ).toStrictEqual(select.children);
    });
});

describe(":reset", () => {
    it("matches reset inputs and buttons, not unrelated type attributes", () => {
        const dom = parseDocument(
            '<link type="reset"><input type="RESET"><button type="reset"></button><a type="reset"></a>',
        );
        const matches = CSSselect.selectAll<AnyNode, Element>(":reset", dom);
        expect(matches.map((element) => element.name)).toEqual([
            "input",
            "button",
        ]);
    });

    it("matches mixed-case reset types in XML mode like :submit", () => {
        const options = { xmlMode: true };
        const dom = parseDocument(
            '<form><button type="Reset"/><input type="RESET"/><a type="reset"/></form>',
            options,
        );
        const matches = CSSselect.selectAll<AnyNode, Element>(
            ":reset",
            dom,
            options,
        );
        expect(matches.map((element) => element.name)).toEqual([
            "button",
            "input",
        ]);
    });
});
