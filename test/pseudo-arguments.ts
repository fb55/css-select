import { describe, expect, it } from "vitest";

import * as CSSselect from "../src/index.js";

describe("pseudo-class arguments", () => {
    it.each([
        ":contains",
        ":icontains",
        ":lang",
        ":nth-child",
        ":nth-last-child",
        ":nth-of-type",
        ":nth-last-of-type",
        ":is",
        ":matches",
        ":where",
        ":not",
        ":has",
    ])("should throw for %s without an argument", (selector) => {
        expect(() => CSSselect.compile(selector)).toThrow(
            `Pseudo-class ${selector} requires an argument`,
        );
    });

    it.each(["root", "scope", "hover", "active", "visited"])(
        "should throw for :%s with an argument",
        (name) => {
            for (const argument of ["(1)", "()"]) {
                expect(() => CSSselect.compile(`:${name}${argument}`)).toThrow(
                    `Pseudo-class :${name} doesn't have any arguments`,
                );
            }
        },
    );
});
