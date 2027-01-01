import * as boolbase from "boolbase";
import type { AttributeAction, AttributeSelector } from "css-what";

import type { CompiledQuery, InternalOptions } from "./types.js";

/**
 * All reserved characters in a regex, used for escaping.
 *
 * Taken from XRegExp, (c) 2007-2020 Steven Levithan under the MIT license
 * https://github.com/slevithan/xregexp/blob/95eeebeb8fac8754d54eafe2b4743661ac1cf028/src/xregexp.js#L794
 */
const reChars = /[-[\]{}()*+?.,\\^$|#\s]/g;
const whitespaceRe = /[\t\n\f\r ]/;
const nonAsciiRe = /\P{ASCII}/u;
function escapeRegex(value: string): string {
    return value.replace(reChars, "\\$&");
}

/**
 * Check whether two strings differ in ASCII characters only at some indexes.
 * @param a - First string.
 * @param b - Second string.
 * @param indexes - Indexes to look at.
 */
function hasSameNonAsciiAt(a: string, b: string, indexes: number[]): boolean {
    for (const index of indexes) {
        const x = a.charCodeAt(index);
        const y = b.charCodeAt(index);
        if (x !== y && (x | y) > 127) return false;
    }
    return true;
}

/**
 * Build a check for whether a text of the same length equals `value`, ignoring
 * the case of ASCII letters only.
 * @param value - Value to compare with.
 */
function equalsIgnoringCase(value: string): (text: string) => boolean {
    const lower = value.toLowerCase();
    // `toLowerCase` also folds letters such as "Ä", and turns the Kelvin sign into "k".
    // 75 is "K", and 107 is "k".
    const indexes: number[] = [];
    for (let index = 0; index < value.length; index++) {
        const code = value.charCodeAt(index);
        if (code > 127 || code === 75 || code === 107) indexes.push(index);
    }
    const isExact = indexes.length === 0;

    return (text) =>
        text.toLowerCase() === lower &&
        (isExact || text === value || hasSameNonAsciiAt(text, value, indexes));
}

/**
 * Build a regex that finds a value, as a whole word if `isWord` is set.
 * @param value - Value to look for.
 * @param shouldFoldCase - Whether ASCII letters match in either case.
 * @param isWord - Whether whitespace or the ends have to surround the value.
 */
function valueRegex(
    value: string,
    shouldFoldCase: boolean,
    isWord = false,
): RegExp {
    let source = escapeRegex(value);
    let flags = "";
    if (shouldFoldCase) {
        // The `i` flag also folds letters such as "Ä", so it only suits ASCII values.
        if (nonAsciiRe.test(value)) {
            source = source.replace(
                /[a-z]/gi,
                (letter) => `[${letter.toLowerCase()}${letter.toUpperCase()}]`,
            );
        } else {
            flags = "i";
        }
    }
    if (isWord) {
        source = `(?:^|${whitespaceRe.source})${source}(?:$|${whitespaceRe.source})`;
    }
    return new RegExp(source, flags);
}

/**
 * Attributes that are case-insensitive in HTML.
 * @see https://html.spec.whatwg.org/multipage/semantics-other.html#case-sensitivity-of-selectors
 */
const caseInsensitiveAttributes = new Set([
    "accept",
    "accept-charset",
    "align",
    "alink",
    "axis",
    "bgcolor",
    "charset",
    "checked",
    "clear",
    "codetype",
    "color",
    "compact",
    "declare",
    "defer",
    "dir",
    "direction",
    "disabled",
    "enctype",
    "face",
    "frame",
    "hreflang",
    "http-equiv",
    "lang",
    "language",
    "link",
    "media",
    "method",
    "multiple",
    "nohref",
    "noresize",
    "noshade",
    "nowrap",
    "readonly",
    "rel",
    "rev",
    "rules",
    "scope",
    "scrolling",
    "selected",
    "shape",
    "target",
    "text",
    "type",
    "valign",
    "valuetype",
    "vlink",
]);

function shouldIgnoreCase<Node, ElementNode extends Node>(
    selector: AttributeSelector,
    options: InternalOptions<Node, ElementNode>,
): boolean {
    return typeof selector.ignoreCase === "boolean"
        ? selector.ignoreCase
        : selector.ignoreCase === "quirks"
          ? !!options.quirksMode
          : !options.xmlMode &&
            caseInsensitiveAttributes.has(
                // HTML compares attribute names ASCII case-insensitively.
                selector.name.replace(/[A-Z]/g, (letter) =>
                    letter.toLowerCase(),
                ),
            );
}

/**
 * Attribute selectors
 */
export const attributeRules: Record<
    AttributeAction,
    <Node, ElementNode extends Node>(
        next: CompiledQuery<ElementNode>,
        data: AttributeSelector,
        options: InternalOptions<Node, ElementNode>,
    ) => CompiledQuery<ElementNode>
> = {
    equals(next, data, options) {
        const { adapter } = options;
        const { name, value } = data;

        if (shouldIgnoreCase(data, options)) {
            const isMatch = equalsIgnoringCase(value);

            return (element) => {
                const attribute = adapter.getAttributeValue(element, name);
                return (
                    attribute != null &&
                    attribute.length === value.length &&
                    isMatch(attribute) &&
                    next(element)
                );
            };
        }

        return (element) =>
            adapter.getAttributeValue(element, name) === value && next(element);
    },
    hyphen(next, data, options) {
        const { adapter } = options;
        const { name, value } = data;
        const { length } = value;

        if (shouldIgnoreCase(data, options)) {
            const isMatch = equalsIgnoringCase(value);

            return function hyphenIC(element) {
                const attribute = adapter.getAttributeValue(element, name);
                return (
                    attribute != null &&
                    (attribute.length === length ||
                        attribute.charAt(length) === "-") &&
                    isMatch(attribute.substr(0, length)) &&
                    next(element)
                );
            };
        }

        return function hyphen(element) {
            const attribute = adapter.getAttributeValue(element, name);
            return (
                attribute != null &&
                (attribute.length === length ||
                    attribute.charAt(length) === "-") &&
                attribute.substr(0, length) === value &&
                next(element)
            );
        };
    },
    element(next, data, options) {
        const { adapter } = options;
        const { name, value } = data;
        if (!value || whitespaceRe.test(value)) {
            return boolbase.falseFunc;
        }

        const regex = valueRegex(value, shouldIgnoreCase(data, options), true);

        return function element(node) {
            const attribute = adapter.getAttributeValue(node, name);
            return (
                attribute != null &&
                attribute.length >= value.length &&
                regex.test(attribute) &&
                next(node)
            );
        };
    },
    exists(next, { name }, { adapter }) {
        return (element) => adapter.hasAttrib(element, name) && next(element);
    },
    start(next, data, options) {
        const { adapter } = options;
        const { name, value } = data;
        const { length } = value;

        if (length === 0) {
            return boolbase.falseFunc;
        }

        if (shouldIgnoreCase(data, options)) {
            const isMatch = equalsIgnoringCase(value);

            return (element) => {
                const attribute = adapter.getAttributeValue(element, name);
                return (
                    attribute != null &&
                    attribute.length >= length &&
                    isMatch(attribute.substr(0, length)) &&
                    next(element)
                );
            };
        }

        return (element) =>
            !!adapter.getAttributeValue(element, name)?.startsWith(value) &&
            next(element);
    },
    end(next, data, options) {
        const { adapter } = options;
        const { name, value } = data;
        const length = -value.length;

        if (length === 0) {
            return boolbase.falseFunc;
        }

        if (shouldIgnoreCase(data, options)) {
            const isMatch = equalsIgnoringCase(value);

            return (element) => {
                const attribute = adapter.getAttributeValue(element, name);
                return (
                    attribute != null &&
                    attribute.length >= value.length &&
                    isMatch(attribute.substr(length)) &&
                    next(element)
                );
            };
        }

        return (element) =>
            !!adapter.getAttributeValue(element, name)?.endsWith(value) &&
            next(element);
    },
    any(next, data, options) {
        const { adapter } = options;
        const { name, value } = data;

        if (value === "") {
            return boolbase.falseFunc;
        }

        if (shouldIgnoreCase(data, options)) {
            const regex = valueRegex(value, true);

            return function anyIC(element) {
                const attribute = adapter.getAttributeValue(element, name);
                return (
                    attribute != null &&
                    attribute.length >= value.length &&
                    regex.test(attribute) &&
                    next(element)
                );
            };
        }

        return (element) =>
            !!adapter.getAttributeValue(element, name)?.includes(value) &&
            next(element);
    },
    not(next, data, options) {
        const { adapter } = options;
        const { name, value } = data;

        if (value === "") {
            return (element) =>
                !!adapter.getAttributeValue(element, name) && next(element);
        }
        if (shouldIgnoreCase(data, options)) {
            const isMatch = equalsIgnoringCase(value);

            return (element) => {
                const attribute = adapter.getAttributeValue(element, name);
                return (
                    (attribute == null ||
                        attribute.length !== value.length ||
                        !isMatch(attribute)) &&
                    next(element)
                );
            };
        }

        return (element) =>
            adapter.getAttributeValue(element, name) !== value && next(element);
    },
};
