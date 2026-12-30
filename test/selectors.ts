import { type AnyNode, Element } from "domhandler";
import { parseDocument } from "htmlparser2";
import { describe, expect, it } from "vitest";

import * as CSSselect from "../src/index.js";

function ids(selector: string, context: AnyNode | AnyNode[]): string[] {
    return CSSselect.selectAll<AnyNode, Element>(selector, context).map(
        (element) => element.attribs["id"],
    );
}

const titles =
    '<br id="none"><br id="empty" title=""><br id="foo" title="foo"><br id="bar" title="bar"><br id="foo-bar" title="foo-bar"><br id="bar_foo" title="bar foo">';
const mixedCaseTitles =
    '<br id="none"><br id="empty" title=""><br id="foo" title="Foo"><br id="bar" title="Bar"><br id="foo-bar" title="Foo-Bar"><br id="bar_foo" title="Bar Foo">';
const siblings =
    '<b id="b1"></b><p id="p1"></p>text<b id="b2"></b><p id="p2"></p><p id="p3"></p><i id="i1"></i>text';

describe("selectors", () => {
    it.each([
        // The `:not()` runs after the attribute test, so both have to hold.
        ["[title^=foo]:not(#foo-bar)", titles, ["foo"]],
        ["[title$=foo]:not(#bar_foo)", titles, ["foo"]],
        ["[title*=foo]:not(#foo)", titles, ["foo-bar", "bar_foo"]],
        ["[title!='']:not(#foo)", titles, ["bar", "foo-bar", "bar_foo"]],
        ["[title^='']", titles, []],
        ["[title|=foo]", titles, ["foo", "foo-bar"]],
        [
            "[title!=foo]:not(#empty)",
            titles,
            ["none", "bar", "foo-bar", "bar_foo"],
        ],
        ["[title=foo]:not(#foo)", titles, []],
        ["[title*=FOO i]", mixedCaseTitles, ["foo", "foo-bar", "bar_foo"]],
        ["[title|=FOO i]", mixedCaseTitles, ["foo", "foo-bar"]],
        ["[title=FOO i]:not(#foo)", mixedCaseTitles, []],
        ["[title^=FOO i]", mixedCaseTitles, ["foo", "foo-bar"]],
        ["[title$=FOO i]", mixedCaseTitles, ["foo", "bar_foo"]],
        [
            "[title!=FOO i]:not(#empty)",
            mixedCaseTitles,
            ["none", "bar", "foo-bar", "bar_foo"],
        ],
        [String.raw`.a\.b\[c\]`, '<br id="a" class="a.b[c]">', ["a"]],

        // After nested elements, the search has to go on where it left each level.
        [
            "b ~ i",
            '<p><b><i></i></b><i id="a"></i></p><b></b><i id="b"></i>',
            ["a", "b"],
        ],
        [
            "b ~ i",
            '<br><p><b><i></i></b><i id="a"></i><i id="b"></i></p><b></b><i id="c"></i>',
            ["a", "b", "c"],
        ],
        ["#p2 ~ *", siblings, ["p3", "i1"]],
        ["#p2 + *", siblings, ["p3"]],
        ["p:nth-child(odd)", siblings, ["p3"]],
        ["p:nth-last-child(even)", siblings, ["p3"]],
        [":nth-child(2)", siblings, ["p1"]],
        [":nth-last-child(2)", siblings, ["p3"]],
        ["p > :nth-child(1)", '<p><b id="a"></b></p><b></b>', ["a"]],
        ["p > :nth-last-child(1)", '<p><b id="a"></b></p><b></b>', ["a"]],
        [":nth-of-type(2)", siblings, ["b2", "p2"]],
        [":nth-last-of-type(2)", siblings, ["b1", "p2"]],
        [":last-child", siblings, ["i1"]],
        [":last-of-type", siblings, ["b2", "p3", "i1"]],
        [":only-of-type", siblings, ["i1"]],
        ["b:last-child", '<p><b id="a"></b></p>', ["a"]],
        ["b:only-child", '<p>x<b id="a"></b></p><p><b></b><i></i></p>', ["a"]],

        [":contains(b)", '<p id="a">abc</p><p>ac</p>', ["a"]],
        [
            "p:empty",
            '<p><b></b></p><p id="a"><!--comment--></p><p>text</p>',
            ["a"],
        ],
        ["p:parent", '<p></p><p id="a">text</p>', ["a"]],
        [
            ":header",
            '<h1 id="a"></h1><h2 id="b"></h2><h6 id="c"></h6><header></header>',
            ["a", "b", "c"],
        ],
        [
            ":input",
            '<input id="a"><textarea id="b"></textarea><select id="c"></select><button id="d"></button><p></p>',
            ["a", "b", "c", "d"],
        ],
        [
            ":button",
            '<button id="a"></button><input id="b" type="button"><input>',
            ["a", "b"],
        ],
        [
            ":reset",
            '<button id="a" type="reset"></button><input id="b" type="reset"><button type="submit"></button>',
            ["a", "b"],
        ],
        [
            ":text",
            '<input id="a"><input id="b" type="TEXT"><input type="radio"><p></p>',
            ["a", "b"],
        ],
        [
            ":checked",
            '<input id="a" type="checkbox" checked><input type="checkbox"><input id="b" type="radio" checked><input type="radio"><select><option id="c" selected></option></select>',
            ["a", "b", "c"],
        ],
        [
            ":selected",
            '<select><option id="a"></option><option></option></select><select><option></option><option id="b" selected></option></select><select multiple><option></option><option id="c" selected></option></select><select multiple><option></option></select>',
            ["a", "b", "c"],
        ],
    ])("%s in %s", (selector, html, expected) => {
        const dom = parseDocument(html);

        expect(ids(selector, dom)).toStrictEqual(expected);
        expect(
            CSSselect.selectOne<AnyNode, Element>(selector, dom)?.attribs["id"],
        ).toBe(expected[0]);
    });

    it("searches a context", () => {
        const [root] = parseDocument(
            '<div id="root"><div id="a"><div id="b"></div></div><div id="c"></div>text</div>',
        ).children as Element[];
        const [a, c] = root.children;

        // The elements of a list can match a part of the selector; a single one cannot.
        expect(ids("div div", a)).toStrictEqual([]);
        expect(ids("div div", [a])).toStrictEqual(["b"]);
        expect(ids("div div", [root])).toStrictEqual(["a", "b", "c"]);
        expect(ids("~ div", a)).toStrictEqual(["c"]);
        expect(ids("+ div", [c])).toStrictEqual([]);
        expect(ids("+ div", [a, c])).toStrictEqual(["c"]);
    });

    it("accepts an element without a parent", () => {
        expect(CSSselect.is(new Element("p", {}), "p p")).toBe(false);
    });
});
