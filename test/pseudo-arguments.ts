import { describe, expect, it } from "vitest";
import * as CSSselect from "../src/index.js";

describe("pseudo-class arguments", () => {
    it.each([":contains", ":not"])(
        "should throw for %s without an argument",
        (selector) => {
            expect(() => CSSselect.compile(selector)).toThrow(
                `Pseudo-class ${selector} requires an argument`,
            );
        },
    );
});
