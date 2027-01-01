import type { AnyNode, Element } from "domhandler";
import { parseDocument } from "htmlparser2";
import { describe, expect, it } from "vitest";

import * as CSSselect from "../src/index.js";

describe(":reset", () => {
    it.each([false, true])(
        "selects reset inputs and buttons (xmlMode=%s)",
        (xmlMode) => {
            const options = { xmlMode };
            const dom = parseDocument(
                '<form><input type="RESET"/><button type="Reset"></button><a type="reset"></a><button type="submit"></button></form>',
                options,
            );
            const matches = CSSselect.selectAll<AnyNode, Element>(
                ":reset",
                dom,
                options,
            );
            expect(matches.map((element) => element.name)).toStrictEqual([
                "input",
                "button",
            ]);
        },
    );
});
