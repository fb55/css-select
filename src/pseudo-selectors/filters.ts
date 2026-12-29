import * as boolbase from "boolbase";
import { parse } from "css-what";
import getNCheck from "nth-check";

import { compileToken } from "../compile.js";
import { cacheParentResults } from "../helpers/cache.js";
import { copyOptions } from "../helpers/options.js";
import { getElementParent } from "../helpers/querying.js";
import type { Adapter, CompiledQuery, InternalOptions } from "../types.js";

/**
 * RFC 4647 extended filtering with pre-split subtags.
 * @param tag - Lowercased subtags of the element's language value.
 * @param range - Lowercased subtags of the language range to match against.
 */
function isExtendedFilter(tag: string[], range: string[]): boolean {
    if (range[0] !== "*" && range[0] !== tag[0]) return false;

    let tagIndex = 1;

    for (let rangeIndex = 1; rangeIndex < range.length; rangeIndex++) {
        if (range[rangeIndex] === "*") continue;

        // Skip non-singleton tag subtags until we find a match.
        while (tagIndex < tag.length && tag[tagIndex] !== range[rangeIndex]) {
            if (tag[tagIndex++].length <= 1) return false;
        }

        if (tagIndex >= tag.length) return false;
        tagIndex++;
    }

    return true;
}

/** Names of SVG/MathML elements with HTML children, and encodings with which `annotation-xml` has them. */
const htmlParentRegex =
    /^(?:foreignobject|desc|title|m[inos]|mtext|text\/html|application\/xhtml\+xml)$/i;

/**
 * Check if an element's children are HTML elements even within SVG/MathML.
 * @param element - Element to check.
 * @param adapter - Adapter implementation used for DOM operations.
 */
function hasHtmlChildren<Node, ElementNode extends Node>(
    element: ElementNode,
    adapter: Adapter<Node, ElementNode>,
): boolean {
    const name = adapter.getName(element);
    return htmlParentRegex.test(
        name === "annotation-xml"
            ? (adapter.getAttributeValue(element, "encoding") ?? "")
            : name,
    );
}

/**
 * Create a function that checks if an element of an HTML document is an
 * SVG/MathML element. It remembers its results, so the document must not change.
 * @param adapter - Adapter implementation used for DOM operations.
 */
function createSvgOrMathmlCheck<Node, ElementNode extends Node>(
    adapter: Adapter<Node, ElementNode>,
): (element: ElementNode) => boolean {
    // @ts-expect-error `ElementNode` is not extending object
    const results = new WeakMap<ElementNode, boolean>();

    return function isSvgOrMathml(element) {
        const walked: ElementNode[] = [];
        let node = element;
        let result = results.get(node);

        while (result === undefined) {
            walked.push(node);
            const name = adapter.getName(node);
            const parent = getElementParent(node, adapter);

            if (name === "svg" || name === "math") {
                result = true;
            } else if (parent === null || hasHtmlChildren(parent, adapter)) {
                result = false;
            } else {
                node = parent;
                result = results.get(node);
            }
        }

        for (const checked of walked) results.set(checked, result);
        return result;
    };
}

/** @see {@link https://www.w3.org/TR/selectors-4/#the-nth-child-pseudo} */
// oxlint-disable-next-line typescript/no-inferrable-types -- `isolatedDeclarations` needs the type.
export const nthOfRegex: RegExp = /^(.+?\s)of\s+(.+)$/is;

/** Unpaired surrogates, which match where a surrogate pair spans elements. */
const contextualLowercaseRegex = /[\uD800-\uDFFF]/u;
/** Surrogates, of which a descendant can read one without its pair. */
const contextualTextRegex = /[\uD800-\uDFFF]/;

/** A pre-compiled pseudo filter. The argument comes last, so `length` tells if it is read. */
export type Filter = <Node, ElementNode extends Node>(
    next: CompiledQuery<ElementNode>,
    options: InternalOptions<Node, ElementNode>,
    context: Node[] | undefined,
    argument: string,
) => CompiledQuery<ElementNode>;

function compileNth(
    shouldCountFromEnd: boolean,
    shouldCountSameType: boolean,
): Filter {
    return function nth(next, options, context, rule) {
        const { adapter, equals } = options;
        const ofMatch = shouldCountSameType ? null : rule.match(nthOfRegex);
        const nthCheck = getNCheck(ofMatch ? ofMatch[1] : rule);

        if (nthCheck === boolbase.falseFunc) return boolbase.falseFunc;

        const ofSelector = ofMatch
            ? compileToken(
                  parse(ofMatch[2].trim()),
                  copyOptions(options),
                  context,
              )
            : undefined;

        if (ofSelector === boolbase.falseFunc) return boolbase.falseFunc;

        // Every index matches, including for elements without a parent.
        if (nthCheck === boolbase.trueFunc && !ofSelector) return next;

        type ElementNode = Parameters<typeof next>[0];

        const shouldCount = ofSelector
            ? (_element: ElementNode, sibling: ElementNode) =>
                  ofSelector(sibling)
            : shouldCountSameType
              ? (element: ElementNode, sibling: ElementNode) =>
                    adapter.getName(sibling) === adapter.getName(element)
              : boolbase.trueFunc;

        if (shouldCountFromEnd) {
            return function nthLast(element) {
                if (ofSelector && !ofSelector(element)) return false;
                const siblings = adapter.getSiblings(element);
                let pos = 0;
                for (let index = siblings.length - 1; index >= 0; index--) {
                    const sibling = siblings[index];
                    if (equals(element, sibling)) break;
                    if (adapter.isTag(sibling) && shouldCount(element, sibling))
                        pos++;
                }
                return nthCheck(pos) && next(element);
            };
        }

        return function nth(element) {
            if (ofSelector && !ofSelector(element)) return false;
            const siblings = adapter.getSiblings(element);
            let pos = 0;
            for (const sibling of siblings) {
                if (equals(element, sibling)) break;
                if (adapter.isTag(sibling) && shouldCount(element, sibling))
                    pos++;
            }
            return nthCheck(pos) && next(element);
        };
    };
}

/**
 * Pre-compiled pseudo filters.
 */
export const filters: Record<string, Filter> = {
    contains(next, options, _context, text) {
        const { getText } = options.adapter;

        return cacheParentResults(next, options, (element) =>
            getText(element).includes(text),
        );
    },
    icontains(next, options, _context, text) {
        // Fold ς to σ, as case folding does: Σ lowercases to either by context.
        const itext = text.toLowerCase().replaceAll("ς", "σ");
        const shouldFoldSigma = itext.includes("σ");
        const { getText } = options.adapter;
        const isContextual = contextualLowercaseRegex.test(itext);

        return cacheParentResults(next, options, (element) => {
            let lowercase = getText(element).toLowerCase();

            if (shouldFoldSigma) {
                lowercase = lowercase.replaceAll("ς", "σ");
            }
            // Descendants can match where `lowercase` has contextual characters.
            return (
                lowercase.includes(itext) ||
                (isContextual && contextualTextRegex.test(lowercase)
                    ? undefined
                    : false)
            );
        });
    },

    // Location specific methods
    "nth-child": compileNth(false, false),
    "nth-last-child": compileNth(true, false),
    "nth-of-type": compileNth(false, true),
    "nth-last-of-type": compileNth(true, true),

    // TODO determine the actual root element
    root(next, { adapter }) {
        return (element) =>
            getElementParent(element, adapter) === null && next(element);
    },

    scope<Node, ElementNode extends Node>(
        next: CompiledQuery<ElementNode>,
        options: InternalOptions<Node, ElementNode>,
        context: Node[] | undefined,
    ): CompiledQuery<ElementNode> {
        const { equals } = options;

        if (!context || context.length === 0) {
            // Equivalent to :root
            return filters["root"](next, options, context, "");
        }

        if (context.length === 1) {
            // NOTE: can't be unpacked, as :has uses this for side-effects
            return (element) => equals(context[0], element) && next(element);
        }

        return (element) => context.includes(element) && next(element);
    },

    lang(next, { adapter, cacheResults, xmlMode = false }, _context, code) {
        const ranges = code
            .split(",")
            .map((r) => r.trim())
            .filter((r) => r.length > 0)
            .map((r) =>
                r
                    .replace(/^['"]|['"]$/g, "")
                    .toLowerCase()
                    .split("-"),
            );

        // With `cacheResults: false`, each call creates its own check.
        const sharedCheck =
            cacheResults === false
                ? undefined
                : createSvgOrMathmlCheck(adapter);

        return function lang(element) {
            let isSvgOrMathml = sharedCheck;
            let node: typeof element | null = element;

            while (node != null) {
                const xmlLang = adapter.getAttributeValue(node, "xml:lang");
                // On an HTML element, `xml:lang` is an ordinary attribute.
                const value =
                    xmlLang != null &&
                    (xmlMode ||
                        (isSvgOrMathml ??= createSvgOrMathmlCheck(adapter))(
                            node,
                        ))
                        ? xmlLang
                        : adapter.getAttributeValue(node, "lang");

                if (value != null) {
                    if (!value) {
                        return ranges.some((r) => r[0] === "") && next(element);
                    }

                    const tag = value.toLowerCase().split("-");
                    return (
                        ranges.some((r) => isExtendedFilter(tag, r)) &&
                        next(element)
                    );
                }

                node = getElementParent(node, adapter);
            }

            return ranges.some((r) => r[0] === "") && next(element);
        };
    },

    hover: dynamicStatePseudo("isHovered"),
    visited: dynamicStatePseudo("isVisited"),
    active: dynamicStatePseudo("isActive"),
};

/**
 * Dynamic state pseudos. These depend on optional Adapter methods.
 * @param name - The name of the adapter method to call.
 * @returns Pseudo for the `filters` object.
 */
function dynamicStatePseudo(
    name: "isHovered" | "isVisited" | "isActive",
): Filter {
    return function dynamicPseudo(next, { adapter }) {
        const filterFunction = adapter[name];

        if (typeof filterFunction !== "function") {
            return boolbase.falseFunc;
        }

        return function isActive(element) {
            return filterFunction(element) && next(element);
        };
    };
}
