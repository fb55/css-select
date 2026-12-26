import * as boolbase from "boolbase";
import type { Element } from "domhandler";
import { parseDocument } from "htmlparser2";
import { describe, expect, it } from "vitest";

import * as CSSselect from "../src/index.js";

const dom = parseDocument(
    '<div data-foo="In the end, it doesn\'t really matter."></div><div data-foo="Indeed-that\'s a delicate matter.">',
);
const domChilds = dom.children as Element[];

describe("Attributes", () => {
    describe("whitespace-separated values", () => {
        it("should keep non-CSS whitespace inside a token", () => {
            const token = "foo\u{A0}bar";
            const document = parseDocument(`<i class="${token}"></i>`);
            expect(CSSselect.selectAll("[class~=foo]", document)).toHaveLength(
                0,
            );
            expect(CSSselect.selectAll("[class~=bar]", document)).toHaveLength(
                0,
            );
            expect(
                CSSselect.selectAll(`[class~="${token}"]`, document),
            ).toStrictEqual(document.children);
            expect(
                CSSselect.selectAll(
                    `[class~="${token.toUpperCase()}" i]`,
                    document,
                ),
            ).toStrictEqual(document.children);
        });
    });

    describe("ignore case", () => {
        it("should for =", () => {
            let matches = CSSselect.selectAll(
                '[data-foo="indeed-that\'s a delicate matter." i]',
                dom,
            );
            expect(matches).toHaveLength(1);
            expect(matches).toStrictEqual([domChilds[1]]);
            matches = CSSselect.selectAll(
                '[data-foo="inDeeD-THAT\'s a DELICATE matteR." i]',
                dom,
            );
            expect(matches).toStrictEqual([domChilds[1]]);
        });

        it("should for ^=", () => {
            let matches = CSSselect.selectAll("[data-foo^=IN i]", dom);
            expect(matches).toHaveLength(2);
            expect(matches).toStrictEqual(domChilds);
            matches = CSSselect.selectAll("[data-foo^=in i]", dom);
            expect(matches).toStrictEqual(domChilds);
            matches = CSSselect.selectAll("[data-foo^=iN i]", dom);
            expect(matches).toStrictEqual(domChilds);
        });

        it("should for $=", () => {
            let matches = CSSselect.selectAll('[data-foo$="MATTER." i]', dom);
            expect(matches).toHaveLength(2);
            expect(matches).toStrictEqual(domChilds);
            matches = CSSselect.selectAll('[data-foo$="matter." i]', dom);
            expect(matches).toStrictEqual(domChilds);
            matches = CSSselect.selectAll('[data-foo$="MaTtEr." i]', dom);
            expect(matches).toStrictEqual(domChilds);
        });

        it("should for !=", () => {
            let matches = CSSselect.selectAll(
                '[data-foo!="indeed-that\'s a delicate matter." i]',
                dom,
            );
            expect(matches).toHaveLength(1);
            expect(matches).toStrictEqual([domChilds[0]]);
            matches = CSSselect.selectAll(
                '[data-foo!="inDeeD-THAT\'s a DELICATE matteR." i]',
                dom,
            );
            expect(matches).toStrictEqual([domChilds[0]]);
        });

        it("should for *=", () => {
            let matches = CSSselect.selectAll("[data-foo*=IT i]", dom);
            expect(matches).toHaveLength(1);
            expect(matches).toStrictEqual([domChilds[0]]);
            matches = CSSselect.selectAll("[data-foo*=tH i]", dom);
            expect(matches).toStrictEqual(domChilds);
        });

        it("should for |=", () => {
            let matches = CSSselect.selectAll("[data-foo|=indeed i]", dom);
            expect(matches).toHaveLength(1);
            expect(matches).toStrictEqual([domChilds[1]]);
            matches = CSSselect.selectAll("[data-foo|=inDeeD i]", dom);
            expect(matches).toStrictEqual([domChilds[1]]);
        });

        it("should for ~=", () => {
            let matches = CSSselect.selectAll("[data-foo~=IT i]", dom);
            expect(matches).toHaveLength(1);
            expect(matches).toStrictEqual([domChilds[0]]);
            matches = CSSselect.selectAll("[data-foo~=dElIcAtE i]", dom);
            expect(matches).toStrictEqual([domChilds[1]]);
        });

        it.each([
            ['[x="\u{130}" i]', "\u{130}", true],
            ['[x="k" i]', "\u{212A}", false],
            ['[x="\u{E4}" i]', "\u{C4}", false],
            ['[x!="\u{E4}" i]', "\u{C4}", true],
            ['[x^="\u{E4}" i]', "\u{C4}x", false],
            ['[x$="\u{E4}" i]', "x\u{C4}", false],
            ['[x|="\u{E4}" i]', "\u{C4}-x", false],
            ['[x*="\u{E4}" i]', "x\u{C4}x", false],
            ['[x~="\u{E4}" i]', "x \u{C4}", false],
            ['[x*="a\u{E4}" i]', "xA\u{E4}", true],
        ])(
            "should ignore the case of ASCII letters only: %s on %s",
            (selector, value, shouldMatch) => {
                const [element] = parseDocument(`<p x="${value}"></p>`)
                    .children as Element[];
                expect(CSSselect.is(element, selector)).toBe(shouldMatch);
            },
        );
    });

    describe("no matches", () => {
        it("should for ~=", () => {
            expect(CSSselect._compileUnsafe("[foo~='baz bar']")).toBe(
                boolbase.falseFunc,
            );
        });

        it("should for ~= with an empty value", () => {
            expect(CSSselect._compileUnsafe("[foo~='']")).toBe(
                boolbase.falseFunc,
            );
        });

        it("should for $=", () => {
            expect(CSSselect._compileUnsafe("[foo$='']")).toBe(
                boolbase.falseFunc,
            );
        });

        it("should for *=", () => {
            expect(CSSselect._compileUnsafe("[foo*='']")).toBe(
                boolbase.falseFunc,
            );
        });
    });
});
