import * as boolbase from "boolbase";
import { parse } from "css-what";
import getNCheck from "nth-check";

import { compileToken } from "../compile.js";
import { cacheParentResults } from "../helpers/cache.js";
import { copyOptions, getAliasOptions } from "../helpers/options.js";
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

/**
 * Controls that are disabled by their own attribute or by a fieldset.
 * `:disabled` adds options and optgroups, which follow the nearest select.
 *
 * A control is never a legend, so its own parent needs no legend test.
 * Tests with a combinator keep their order (the last runs first) and answers.
 * @see {@link https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#concept-fe-disabled}
 */
const disabledControl = `
    :is(button, input, select, textarea, fieldset):is(
        [disabled],
        fieldset[disabled] > *,
        :not(fieldset > legend:first-of-type):is(fieldset[disabled] > *) *
    )`;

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
     * `:disabled` matches the elements that are actually disabled: controls by
     * their own attribute or a fieldset, optgroups by their own attribute or
     * their select, and options also by the nearest optgroup above them.
     * @param next - Matcher to run after this matcher succeeds.
     * @param options - Options that control this operation.
     * @param context - Context nodes used to scope selector matching.
     * @param data - Argument, which `:disabled` does not take. The default keeps
     * it out of `length`, so `:disabled` alone does not ask for one.
     * @see {@link https://html.spec.whatwg.org/multipage/semantics-other.html#concept-element-disabled}
     */
    disabled<Node, ElementNode extends Node>(
        next: CompiledQuery<ElementNode>,
        options: InternalOptions<Node, ElementNode>,
        context: Node[] | undefined,
        data: string | null = null,
    ): CompiledQuery<ElementNode> {
        if (data != null) {
            throw new Error("Pseudo disabled doesn't have any arguments");
        }

        const { adapter, cacheResults } = options;
        // The nearest `select`, `optgroup` or boundary above each element walked past.
        const stops = new WeakMap<object, ElementNode | null>();
        // The nearest of them above each `selectedcontent` that is not another one.
        const contentStops = new WeakMap<object, ElementNode | null>();
        const isCached = cacheResults !== false;
        const isDisabledControl = compileToken<Node, ElementNode>(
            parse(disabledControl),
            copyOptions(getAliasOptions(options)),
            context,
        );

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

        /**
         * Finds what `getStop` finds above a `selectedcontent`, skipping the
         * other `selectedcontent` elements on the way. Cached queries remember
         * it for each of them, so nested ones are walked once.
         * @param content - `selectedcontent` element to start at.
         * @returns The element found, or `null` at the root.
         */
        function getContentStop(content: ElementNode): ElementNode | null {
            const path: object[] = [];
            let stop: ElementNode | null = content;

            while (
                stop !== null &&
                adapter.getName(stop) === "selectedcontent"
            ) {
                if (isCached && typeof stop === "object") {
                    const cached = contentStops.get(stop);
                    if (cached !== undefined) {
                        stop = cached;
                        break;
                    }
                    path.push(stop);
                }
                stop = getStop(stop);
            }

            for (const passed of path) contentStops.set(passed, stop);
            return stop;
        }

        return function isDisabled(element) {
            const name = adapter.getName(element);

            if (name !== "option" && name !== "optgroup") {
                return isDisabledControl(element) && next(element);
            }

            if (adapter.hasAttrib(element, "disabled")) return next(element);

            let select = getStop(element);
            let isInList = true;

            if (name === "option") {
                // `selectedcontent` takes an option out of the list, but not from under its `optgroup`.
                if (
                    select !== null &&
                    adapter.getName(select) === "selectedcontent"
                ) {
                    isInList = false;
                    select = getContentStop(select);
                }

                // An option's select is above it, or above its `optgroup`.
                if (select !== null && adapter.getName(select) === "optgroup") {
                    if (adapter.hasAttrib(select, "disabled")) {
                        return next(element);
                    }
                    select = getStop(select);
                }
            }

            // Of the elements a walk can stop at, only a `select` is a control.
            return (
                isInList &&
                select !== null &&
                isDisabledControl(select) &&
                next(element)
            );
        };
    },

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
