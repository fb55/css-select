import * as boolbase from "boolbase";
import { parse } from "css-what";
import getNCheck from "nth-check";

import { compileToken } from "../compile.js";
import { cacheParentResults } from "../helpers/cache.js";
import { copyOptions } from "../helpers/options.js";
import { getElementParent } from "../helpers/querying.js";
import type { CompiledQuery, InternalOptions } from "../types.js";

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

/** @see {@link https://www.w3.org/TR/selectors-4/#the-nth-child-pseudo} */
// oxlint-disable-next-line typescript/no-inferrable-types -- `isolatedDeclarations` needs the type.
export const nthOfRegex: RegExp = /^(.+?\s)of\s+(.+)$/is;

/** Unpaired surrogates, which match where a surrogate pair spans elements. */
const contextualLowercaseRegex = /[\uD800-\uDFFF]/u;
/** Surrogates, of which a descendant can read one without its pair. */
const contextualTextRegex = /[\uD800-\uDFFF]/;

/** The leading digits of an HTML non-negative integer, such as `size`. */
const nonNegativeIntegerRegex = /^[\t\n\f\r ]*\+?(\d+)/;

/**
 * Elements whose descendants are not in a `select`'s list of options. Neither
 * are those of an `optgroup` inside another one. Adapters give tag names
 * only, so `svg` and `math` keep their `option` elements out.
 * @see {@link https://html.spec.whatwg.org/multipage/form-elements.html#concept-select-option-list}
 */
const optionListBoundaries = new Set([
    "datalist",
    "hr",
    "math",
    "option",
    "select",
    "selectedcontent",
    "svg",
    "template",
]);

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

    /**
     * `:selected` matches the option elements that are selected when the page
     * loads: those with the `selected` attribute, except that a `select`
     * without `multiple` selects only the last of them, or, if it has none and
     * shows one row, its first option that is not disabled.
     * @param next - Matcher to run after this matcher succeeds.
     * @param options - Options that control this operation.
     * @param _context - Not used.
     * @param data - Argument, which `:selected` does not take. The default keeps
     * it out of `length`, so `:selected` alone does not ask for one.
     * @see {@link https://html.spec.whatwg.org/multipage/form-elements.html#selectedness-setting-algorithm}
     */
    selected<Node, ElementNode extends Node>(
        next: CompiledQuery<ElementNode>,
        options: InternalOptions<Node, ElementNode>,
        _context: Node[] | undefined,
        data: string | null = null,
    ): CompiledQuery<ElementNode> {
        if (data != null) {
            throw new Error("Pseudo selected doesn't have any arguments");
        }

        const { adapter, equals, cacheResults } = options;
        const selectedOptions = new WeakMap<object, ElementNode | null>();
        // The nearest `select`, `optgroup` or boundary above each element walked past.
        const stops = new WeakMap<object, ElementNode | null>();
        const isCached = cacheResults !== false;

        /**
         * Finds the nearest `select`, `optgroup` or boundary above an element.
         * Cached queries remember it for every element on the way, so options
         * that share ancestors walk them once.
         * @param element - Element to start above.
         * @returns The element found, or `null` at the root.
         */
        function getStop(element: ElementNode): ElementNode | null {
            const path: object[] = [];
            let node = getElementParent(element, adapter);
            let walked = 0;

            while (node !== null) {
                const name = adapter.getName(node);
                if (name === "optgroup" || optionListBoundaries.has(name))
                    break;
                // The parent is not remembered: one step costs less than a lookup.
                if (walked++ > 0 && isCached && typeof node === "object") {
                    const stop = stops.get(node);
                    if (stop !== undefined) {
                        node = stop;
                        break;
                    }
                    path.push(node);
                }
                node = getElementParent(node, adapter);
            }

            for (const ancestor of path) stops.set(ancestor, node);
            return node;
        }

        function getSelectedOption(select: ElementNode): ElementNode | null {
            let selected: ElementNode | null = null;
            let firstEnabled: ElementNode | null = null;
            let group: ElementNode | null = null;
            let groupDepth = 0;
            // The child lists being read, the next index in each, and the open `optgroup`.
            const lists = [adapter.getChildren(select)];
            const indices = [0];

            while (lists.length > 0) {
                const depth = lists.length - 1;

                if (indices[depth] >= lists[depth].length) {
                    lists.pop();
                    indices.pop();
                    if (lists.length === groupDepth) group = null;
                    continue;
                }

                const node = lists[depth][indices[depth]++];

                if (!adapter.isTag(node)) continue;

                const name = adapter.getName(node);

                if (name === "option") {
                    if (adapter.hasAttrib(node, "selected")) {
                        selected = node;
                    } else if (
                        firstEnabled === null &&
                        !adapter.hasAttrib(node, "disabled") &&
                        (group === null ||
                            !adapter.hasAttrib(group, "disabled"))
                    ) {
                        firstEnabled = node;
                    }
                } else if (
                    !optionListBoundaries.has(name) &&
                    (name !== "optgroup" || group === null)
                ) {
                    if (name === "optgroup") {
                        group = node;
                        groupDepth = lists.length;
                    }
                    lists.push(adapter.getChildren(node));
                    indices.push(0);
                }
            }

            if (selected !== null) return selected;
            /*
             * A list box (a `size` above 1) selects no option by default.
             * Browsers ignore a `size` above 2^32 - 1, so it shows one row.
             */
            const size = adapter.getAttributeValue(select, "size") ?? "";
            const rows = Number(nonNegativeIntegerRegex.exec(size)?.[1]);
            return rows > 1 && rows < 2 ** 32 ? null : firstEnabled;
        }

        return function isSelected(element) {
            if (adapter.getName(element) !== "option") return false;

            // An option's select is above it, or above its `optgroup`.
            let select = getStop(element);
            if (select !== null && adapter.getName(select) === "optgroup")
                select = getStop(select);

            if (
                select === null ||
                adapter.getName(select) !== "select" ||
                adapter.hasAttrib(select, "multiple")
            ) {
                return adapter.hasAttrib(element, "selected") && next(element);
            }

            const key =
                isCached && typeof select === "object" ? select : undefined;
            let option = key && selectedOptions.get(key);

            if (option === undefined) {
                option = getSelectedOption(select);
                if (key) selectedOptions.set(key, option);
            }

            return option !== null && equals(option, element) && next(element);
        };
    },

    // Every element without a parent element, so a fragment can have several.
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

    lang(next, { adapter }, _context, code) {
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

        return function lang(element) {
            let node: typeof element | null = element;

            while (node != null) {
                const value =
                    adapter.getAttributeValue(node, "xml:lang") ??
                    adapter.getAttributeValue(node, "lang");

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
