import { parse, SelectorType, stringify } from "css-what";
import { describe, expect, it } from "vitest";
import { canReadContext, sortRules } from "./selectors.js";

/**
 * Sorts the rules of a selector and turns it back into a string.
 *
 * Note that the order of the rules might not be legal, and the resulting
 * string might not be parseable again.
 * @param selector Selector to sort
 * @returns Sorted selector, which might not be a valid selector anymore.
 */
function parseSortStringify(selector: string): string {
    const parsed = parse(selector);

    for (const token of parsed) {
        sortRules(token);
    }

    return stringify(parsed);
}

describe("sortRules", () => {
    it("should move tag selectors last", () => {
        expect(parseSortStringify("div[class]:empty")).toBe(":empty[class]div");
    });

    it("should move universal selectors last", () => {
        expect(parseSortStringify("*[class]")).toBe("[class]*");
    });

    it("should sort attribute selectors", () => {
        expect(
            parseSortStringify(
                ".foo#bar[foo=bar][foo^=bar][foo$=bar][foo!=bar][foo=bar i][foo!=bar s]",
            ),
        ).toBe(
            '.foo#bar[foo="bar" i][foo^="bar"][foo$="bar"][foo!="bar"][foo!="bar" s][foo="bar"]',
        );
    });

    it("should sort pseudo selectors", () => {
        expect(
            parseSortStringify(
                ":not(:empty):empty:contains(a):icontains(a):has(div):is(div):is(foo bar):is([foo])",
            ),
        ).toBe(
            ":contains(a):icontains(a):has(div):is(foo bar):not(:empty):empty:is([foo]):is(div)",
        );
    });

    it("should support traversals", () => {
        expect(
            parseSortStringify("div > *:empty[foo] + [bar=foo i]:is(div)"),
        ).toBe('div > :empty[foo]* + [bar="foo" i]:is(div)');
    });

    it("should sort long selectors in a linear number of reads and writes", () => {
        const compound = "[a][b]".repeat(100) + ":empty:root".repeat(100);
        const [tokens] = parse(`${compound} > ${compound}`);
        let reads = 0;
        let writes = 0;
        const counted = new Proxy(tokens, {
            get(target, key, receiver) {
                reads++;
                return Reflect.get(target, key, receiver);
            },
            set(target, key, value) {
                writes++;
                return Reflect.set(target, key, value);
            },
        });

        sortRules(counted);

        expect(reads).toBeLessThan(40 * tokens.length);
        expect(writes).toBeLessThan(20 * tokens.length);
        const sorted = ":empty:root".repeat(100) + "[a][b]".repeat(100);
        expect(stringify([tokens])).toBe(`${sorted} > ${sorted}`);
    });

    it("should keep equal qualities in order around traversals", () => {
        const boundary = { type: SelectorType.Child } as const;
        const left = parse("[a][b]".repeat(50) + ":empty:root".repeat(50))[0];
        const right = parse(
            "[c][d]".repeat(50) + ":checked:disabled".repeat(50),
        )[0];
        const rules = [
            boundary,
            ...left,
            boundary,
            boundary,
            ...right,
            boundary,
        ];
        const isPseudo = (token: { type: string }) =>
            token.type === SelectorType.Pseudo;
        const expected = [
            boundary,
            ...left.filter(isPseudo),
            ...left.filter((token) => !isPseudo(token)),
            boundary,
            boundary,
            ...right.filter(isPseudo),
            ...right.filter((token) => !isPseudo(token)),
            boundary,
        ];

        Object.defineProperty(rules, 0, { writable: false });
        sortRules(rules);

        expect(rules.length).toBe(expected.length);
        expect(rules.every((token, index) => token === expected[index])).toBe(
            true,
        );
    });
});

/**
 * Checks whether any token of a selector can read the context.
 * @param selector Selector to check
 * @returns Whether the selector can read the context.
 */
function canSelectorReadContext(selector: string): boolean {
    return parse(selector).some((tokens) =>
        tokens.some((token) => canReadContext(token, { me: ":scope" })),
    );
}

describe("canReadContext", () => {
    it("should find `:scope` inside the `of S` part of `:nth-child()`", () => {
        expect(canSelectorReadContext(":nth-child(1 of :scope)")).toBe(true);
        expect(
            canSelectorReadContext(":nth-last-child(2n of p, :is(:scope))"),
        ).toBe(true);
        expect(canSelectorReadContext(":nth-child(1 of :me)")).toBe(true);
    });

    it("should not flag `:nth-child()` that cannot read the context", () => {
        expect(canSelectorReadContext(":nth-child(2n)")).toBe(false);
        expect(canSelectorReadContext(":nth-child(1 of p)")).toBe(false);
        expect(canSelectorReadContext(":nth-of-type(1)")).toBe(false);
    });
});
