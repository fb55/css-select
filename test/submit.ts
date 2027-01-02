import type { AnyNode, Element } from "domhandler";
import { parseDocument } from "htmlparser2";
import { describe, expect, it } from "vitest";

import * as CSSselect from "../src/index.js";

describe(":submit", () => {
    // A missing or invalid `type` makes a button a submit button.
    it.each([
        "<button></button>",
        '<button type=""></button>',
        '<button type="bogus"></button>',
        '<button type="submit"></button>',
        '<button type="submit" command="show-modal" commandfor="a"></button>',
        '<input type="submit">',
    ])("should match %s", (html) => {
        expect(
            CSSselect.selectAll(":submit", parseDocument(html)),
        ).toHaveLength(1);
    });

    it.each([
        '<button type="button"></button>',
        '<button type="RESET"></button>',
        '<button command="show-modal"></button>',
        '<button commandfor="a"></button>',
        "<input>",
        '<input type="image">',
        '<a type="submit"></a>',
    ])("should not match %s", (html) => {
        expect(
            CSSselect.selectAll(":submit", parseDocument(html)),
        ).toHaveLength(0);
    });

    it("should ignore the case of the excluded types in XML mode", () => {
        const options = { xmlMode: true };
        const dom = parseDocument(
            '<form><button type="BUTTON"/><button type="Reset"/><button/></form>',
            options,
        );
        expect(CSSselect.selectAll(":submit", dom, options)).toHaveLength(1);
    });

    it("should ignore the case of `submit` in XML mode", () => {
        const options = { xmlMode: true };
        const dom = parseDocument(
            '<form><input type="SUBMIT"/><button type="SUBMIT" command="show-modal"/></form>',
            options,
        );
        expect(CSSselect.selectAll(":submit", dom, options)).toHaveLength(2);
    });

    it("should not match a button without a valid type directly in a select", () => {
        // The XML parser keeps the nesting; in HTML, htmlparser2 closes the `select` here.
        const dom = parseDocument(
            '<select><button id="auto"/><button id="bad" type="bad"/><button id="submit" type="submit"/><span><button id="wrapped"/></span></select>',
            { xmlMode: true },
        );
        expect(
            CSSselect.selectAll<AnyNode, Element>(":submit", dom).map(
                (element) => element.attribs["id"],
            ),
        ).toStrictEqual(["submit", "wrapped"]);
    });
});
