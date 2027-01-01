import type { AnyNode, Element } from "domhandler";
import { parseDocument } from "htmlparser2";
import { describe, expect, it } from "vitest";

import * as CSSselect from "../src/index.js";

it("should match inputs with a missing, empty or text type with :text", () => {
    const document = parseDocument(
        '<input><input type=""><input type="text"><input type="password">',
    );
    expect(CSSselect.selectAll(":text", document)).toStrictEqual(
        document.children.slice(0, 3),
    );
});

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
