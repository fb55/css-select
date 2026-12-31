import { falseFunc } from "boolbase";
import { parse, SelectorType, stringify } from "css-what";
import { isTag } from "domhandler";
import * as DomUtils from "domutils";
import { parseDocument } from "htmlparser2";
import { describe, expect, it, vi } from "vitest";

import { compile, selectAll } from "../index.js";
import { canReadContext, sortRules } from "./selectors.js";

/**
 * Sorts the rules of a selector and turns it back into a string.
 *
 * Note that the order of the rules might not be legal, and the resulting
 * string might not be parseable again.
 * @param selector - Selector to sort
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
            '.foo[foo="bar" i][foo^="bar"][foo$="bar"][foo!="bar"][foo!="bar" s][foo="bar"]#bar',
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
        const compound = "[a][b]".repeat(100) + ":empty:only-child".repeat(100);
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
        const sorted = ":empty:only-child".repeat(100) + "[a][b]".repeat(100);
        expect(stringify([tokens])).toBe(`${sorted} > ${sorted}`);
    });

    it("should keep equal qualities in order around traversals", () => {
        const boundary = { type: SelectorType.Child } as const;
        const left = parse(
            "[a][b]".repeat(50) + ":empty:only-child".repeat(50),
        )[0];
        const right = parse(
            "[c][d]".repeat(50) + ":checked:required".repeat(50),
        )[0];
        const rules = [
            boundary,
            ...left,
            boundary,
            boundary,
            ...right,
            boundary,
        ];
        function isPseudo(token: { type: string }) {
            return token.type === SelectorType.Pseudo;
        }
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

    it.each([
        { selector: ".b:first-child", counted: "prevElementSibling", calls: 1 },
        { selector: "[a]:root", counted: "hasAttrib", calls: 1 },
        // `div` and the first `p` are first children.
        { selector: ":first-child:not(:root)", counted: "getParent", calls: 2 },
        { selector: ":empty:custom", counted: "custom", calls: 1 },
    ] as const)(
        "calls $counted only after the rest of $selector matched",
        ({ selector, counted, calls: expected }) => {
            const document = parseDocument(
                `<div a><p class="b">x</p>${"<p>x</p>".repeat(8)}<p></p></div>`,
            );
            const adapter = { ...DomUtils, isTag };
            const custom = vi.fn(() => true);
            const countedCalls =
                counted === "custom" ? custom : vi.spyOn(adapter, counted);

            selectAll(selector, document, { adapter, pseudos: { custom } });

            expect(countedCalls).toHaveBeenCalledTimes(expected);
        },
    );

    it("compiles nothing after a dynamic state the adapter does not support", () => {
        const required = vi.fn(() => "[required]");
        const pseudos = {
            get required() {
                return required();
            },
        };

        expect(compile(":required:hover", { pseudos })).toBe(falseFunc);
        // The check for the sibling cache runs with a context only.
        const context = parseDocument("<p></p>");
        expect(compile(":required:hover", { pseudos }, context)).toBe(
            falseFunc,
        );
        expect(required).not.toHaveBeenCalled();
    });

    it("keeps cached results of `:has()` apart next to an empty `:contains()`", () => {
        const document = parseDocument(
            "<main class=a><div><i></i></div><p class=a><i></i></p></main>",
        );

        expect(
            selectAll(
                ":has(> :is(.a:nth-child(n of :scope):contains('') i))",
                document,
            ),
        ).toStrictEqual(selectAll("p", document));
    });

    it("reads the context for `:scope` only after an attribute test passed", () => {
        const [element, other] = parseDocument("<p></p><p></p>").children;
        let reads = 0;
        const context = new Proxy([element, other], {
            get(target, key, receiver) {
                if (key === "0" || key === "1") reads++;
                return Reflect.get(target, key, receiver);
            },
        });
        const query = compile("[a~=x i]:scope", { context });

        reads = 0;
        expect(query(element)).toBe(false);
        expect(reads).toBe(0);
    });
});

/**
 * Checks whether any token of a selector can read the context.
 * @param selector - Selector to check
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
