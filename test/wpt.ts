/**
 * Runs selector tests of web-platform-tests, which browsers run as well.
 *
 * The files in `fixtures/wpt` are unchanged copies. `fixtures/wpt/update.sh`
 * fetches them again.
 */

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { createContext, runInContext } from "node:vm";

import {
    type AnyNode,
    type ChildNode,
    Document,
    Element,
    isTag,
    NodeWithChildren,
} from "domhandler";
import { DomUtils, parseDocument } from "htmlparser2";
import { describe, it } from "vitest";

import * as CSSselect from "../src/index.js";

/** Tests that fail, and why. Remove a line when its tests start to pass. */
const knownFailures: [tests: RegExp, reason: string][] = [
    [/\*\|div|svg\|/, "Namespaces are not supported"],
    [/':invalid'$/, "This pseudo-class is not supported"],
    [/^:is\(\)/, "The parser wants an argument"],
    [
        /meta element to match :(?:last|only|nth-last)-child(?!\(n)/,
        "htmlparser2 adds no `html` element",
    ],
    [/ninechars/, "The length of a language subtag is not checked"],
    [/:has\((?:> :scope|:scope \.c|:scope\) \.c.*1$)/, "#1931"],
    [/appended to a disabled/, "#2033"],
    [/':link'$/, "#2034"],
];

// These options match selectors as the DOM does.
function scopedTo(context: Element) {
    return { context, relativeSelector: false };
}

function closest(
    node: AnyNode | null,
    matches: (element: Element) => boolean,
): Element | null {
    if (!node || !isTag(node)) return null;
    return matches(node) ? node : closest(node.parent, matches);
}

/** The part of the DOM that the tests use. */
const dom: Record<string, unknown> & ThisType<Element> = {
    get documentElement() {
        return this.children.find((node) => isTag(node));
    },
    get id() {
        return this.attribs["id"] ?? "";
    },
    set id(id: string) {
        this.attribs["id"] = id;
    },
    get innerHTML() {
        return DomUtils.getInnerHTML(this);
    },
    set innerHTML(html: string) {
        this.children = parseDocument(html).children;
        for (const child of this.children) child.parent = this;
    },
    getAttribute(name: string) {
        return this.attribs[name] ?? null;
    },
    setAttribute(name: string, value: string) {
        this.attribs[name] = value;
    },
    removeAttribute(name: string) {
        Reflect.deleteProperty(this.attribs, name);
    },
    appendChild(child: ChildNode) {
        DomUtils.appendChild(this, child);
    },
    createDocumentFragment: () =>
        Object.defineProperty(new Document([]), "nodeType", { value: 11 }),
    createElement: (name: string) => new Element(name, {}),
    getElementById(id: string) {
        return DomUtils.getElementById(id, this.children);
    },

    // A call without an argument has to throw, but `null` is a tag name.
    querySelector(...selector: [string]) {
        return CSSselect.selectOne(
            selector.map(String)[0],
            this,
            scopedTo(this),
        );
    },
    querySelectorAll(...selector: [string]) {
        return CSSselect.selectAll(
            selector.map(String)[0],
            this,
            scopedTo(this),
        );
    },
    matches(selector: string) {
        return CSSselect.is(this, selector, scopedTo(this));
    },
    closest(selector: string) {
        return closest(
            this,
            CSSselect.compile<AnyNode, Element>(selector, scopedTo(this)),
        );
    },
};
Object.defineProperties(
    NodeWithChildren.prototype,
    Object.getOwnPropertyDescriptors(dom),
);

const root = path.join(import.meta.dirname, "fixtures", "wpt");

function read(file: string) {
    return readFileSync(path.join(root, file), "utf8");
}

function assertEquals(actual: unknown, expected: unknown, message = "") {
    if (!Object.is(actual, expected)) {
        throw new Error(`Got ${actual}, expected ${expected}. ${message}`);
    }
}

/**
 * Run the scripts of a test file.
 * @param file - Path of the file.
 * @returns The name and the error of each test.
 */
function run(file: string) {
    const document = parseDocument(read(file));
    const results: [name: string, error?: Error][] = [];

    const context = createContext({
        // Browsers have a global variable for each ID.
        ...Object.fromEntries(
            DomUtils.getElementsByTagName("*", document).map((element) => [
                element.attribs["id"],
                element,
            ]),
        ),
        document,
        test(runTest: () => void, name: string) {
            try {
                runTest();
                results.push([name]);
            } catch (error) {
                results.push([name, error as Error]);
            }
        },
        assert_equals: assertEquals,
        assert_true: (actual: unknown, message?: string) => {
            assertEquals(actual, true, message);
        },
        assert_false: (actual: unknown, message?: string) => {
            assertEquals(actual, false, message);
        },
        assert_array_equals(actual: unknown[], expected: unknown[]) {
            assertEquals(actual.length, expected.length);
            for (const [index, value] of actual.entries()) {
                assertEquals(value, expected[index]);
            }
        },
    });
    for (const script of DomUtils.getElementsByTagName("script", document)) {
        const source = script.attribs["src"];
        if (!source) {
            runInContext(DomUtils.textContent(script), context);
        } else if (!source.includes("testharness")) {
            const folder = source.startsWith("/") ? "" : path.dirname(file);
            runInContext(read(path.join(folder, source)), context);
        }
    }
    return results;
}

describe.each(
    readdirSync(root, { encoding: "utf8", recursive: true }).filter((file) =>
        file.endsWith(".html"),
    ),
)("web-platform-tests: %s", (file) => {
    for (const [name, error] of run(file)) {
        const isKnown = knownFailures.some(([tests]) => tests.test(name));
        (isKnown ? it.fails : it)(name, () => {
            if (error) throw error;
        });
    }
});
