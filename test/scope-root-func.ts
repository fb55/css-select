import type { AnyNode, Element } from "domhandler";
import { parseDocument } from "htmlparser2";
import { expect, it } from "vitest";

import { selectAll } from "../src/index.js";

it("calls rootFunc only after the Document root qualifies as an ancestor", () => {
    const doc = parseDocument("<html><body></body></html>");
    const calls: string[] = [];
    const matches = selectAll<AnyNode, Element>(":scope *", doc, {
        context: [doc],
        rootFunc(element) {
            calls.push(element.name);
            return calls.length === 1;
        },
    });
    expect(matches.map((element) => element.name)).toEqual(["body"]);
    expect(calls).toEqual(["html"]);
});
