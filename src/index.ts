import * as boolbase from "boolbase";
import { parse, type Selector } from "css-what";
import type {
    Element as DomHandlerElement,
    AnyNode as DomHandlerNode,
} from "domhandler";
import { isCDATA, isTag, isText } from "domhandler";
import * as DomUtils from "domutils";

import { compileToken } from "./compile.js";
import { findAll, findOne, getNextSiblings } from "./helpers/querying.js";
import { inSearch, newSearch, searchOnCall } from "./helpers/search.js";
import type {
    Adapter,
    CompiledQuery,
    InternalOptions,
    Options,
    Predicate,
    Query,
} from "./types.js";

/**
 * Read a node's browser `textContent`. Unlike `DomUtils.textContent`, this
 * skips the document the parse5 adapter keeps as a `<template>`'s content.
 * @param node - Node to read.
 */
function readTextContent(node: DomHandlerNode): string {
    let text = "";
    const stack: (DomHandlerNode | undefined)[] = [node];

    while (stack.length > 0) {
        const current = stack.pop();

        if (current === undefined) {
            continue;
        }
        if (isText(current)) {
            text += current.data;
        } else if (isTag(current) || isCDATA(current)) {
            // Reversed, so the first child is read first.
            for (let index = current.children.length - 1; index >= 0; index--) {
                stack.push(current.children[index]);
            }
        }
    }
    return text;
}

function isEqualDefault<Node>(a: Node, b: Node) {
    return a === b;
}
const defaultOptions: InternalOptions<DomHandlerNode, DomHandlerElement> = {
    adapter: { ...DomUtils, isTag, getText: readTextContent },
    equals: isEqualDefault,
};

function convertOptionFormats<Node, ElementNode extends Node>(
    options?: Options<Node, ElementNode>,
): InternalOptions<Node, ElementNode> {
    /*
     * We force one format of options to the other one.
     */
    // @ts-expect-error Default options may have incompatible `Node` / `ElementNode`.
    const finalOptions: Options<Node, ElementNode> = options ?? defaultOptions;
    // @ts-expect-error Same as above.
    finalOptions.adapter ??= defaultOptions.adapter;
    // @ts-expect-error `equals` does not exist on `Options`
    finalOptions.equals ??= finalOptions.adapter?.equals ?? isEqualDefault;

    return finalOptions as InternalOptions<Node, ElementNode>;
}

/**
 * Compiles a selector to an executable function.
 *
 * The returned function checks if each passed node is an element. Use
 * `_compileUnsafe` to skip this check.
 * @param selector - Selector to compile.
 * @param options - Compilation options.
 * @param context - Optional context for the selector.
 */
export function compile<Node, ElementNode extends Node>(
    selector: string | Selector[][],
    options?: Options<Node, ElementNode>,
    context?: Node[] | Node,
): CompiledQuery<Node> {
    const convertedOptions = convertOptionFormats(options);
    const next = _compileUnsafe(selector, convertedOptions, context);

    if (next === boolbase.falseFunc) return boolbase.falseFunc;
    const { adapter, rootFunc, cacheResults, pseudos } = convertedOptions;
    function isMatch(element: Node): boolean {
        return adapter.isTag(element) && next(element);
    }
    // These may answer differently on the next call; `pseudos` only with `cacheResults: false`.
    const callback =
        rootFunc ??
        (cacheResults === false ? pseudos : undefined) ??
        adapter.isHovered ??
        adapter.isVisited ??
        adapter.isActive;
    // The caller can change an array, but not a single node.
    const query: CompiledQuery<Node> =
        callback || Array.isArray(convertedOptions.context ?? context)
            ? searchOnCall(isMatch)
            : isMatch;
    if (next.shouldTestNextSiblings) query.shouldTestNextSiblings = true;
    return query;
}
/**
 * Compiles an element predicate without adding a tag check. It joins the
 * active search. Called directly, it can return answers from before a change
 * to its context, its callbacks or the document, so compile a new predicate
 * for each operation. `cacheResults: false` stops that reuse, but scope
 * matching still depends on the context supplied at compile time.
 * @param selector - Selector used to match elements.
 * @param options - Options that control this operation.
 * @param context - Context nodes used to scope selector matching.
 */
export function _compileUnsafe<Node, ElementNode extends Node>(
    selector: string | Selector[][],
    options?: Options<Node, ElementNode>,
    context?: Node[] | Node,
): CompiledQuery<ElementNode> {
    const convertedOptions = convertOptionFormats(options);
    const { context: scope = context } = convertedOptions;
    return compileSelector(
        selector,
        convertedOptions,
        // A query keeps its scope when the caller's array changes later.
        // oxlint-disable-next-line unicorn/prefer-spread -- A spread fills holes with `undefined`.
        Array.isArray(scope) ? scope.slice() : scope,
    );
}

function compileSelector<Node, ElementNode extends Node>(
    selector: string | Selector[][],
    options: InternalOptions<Node, ElementNode>,
    context: Node[] | Node | undefined,
): CompiledQuery<ElementNode> {
    return compileToken<Node, ElementNode>(
        typeof selector === "string" ? parse(selector) : selector,
        options,
        context,
        false,
        // A top-level query expands next siblings (see `prepareContext`).
        true,
    );
}

function getSelectorFunction<Node, ElementNode extends Node, T>(
    searchFunction: (
        query: Predicate<ElementNode>,
        elements: Node[],
        options: InternalOptions<Node, ElementNode>,
    ) => T,
) {
    return function select(
        query: Query<ElementNode>,
        elements: Node[] | Node,
        options?: Options<Node, ElementNode>,
    ): T {
        const convertedOptions = convertOptionFormats(options);

        if (typeof query !== "function") {
            const { context = elements } = convertedOptions;
            // No copy: a root that `prepareContext` drops isn't in the scope either.
            query = compileSelector<Node, ElementNode>(
                query,
                convertedOptions,
                context,
            );
        }

        const filteredElements = prepareContext(
            elements,
            convertedOptions.adapter,
            query.shouldTestNextSiblings,
        );
        return inSearch(newSearch(), () =>
            searchFunction(query, filteredElements, convertedOptions),
        );
    };
}

/**
 * Normalize a query context and optionally include next siblings.
 * @param elements - Elements to test against sibling-dependent selectors.
 * @param adapter - Adapter implementation used for DOM operations.
 * @param shouldTestNextSiblings - Whether sibling combinators should include following siblings.
 */
export function prepareContext<Node, ElementNode extends Node>(
    elements: Node | Node[],
    adapter: Adapter<Node, ElementNode>,
    shouldTestNextSiblings = false,
): Node[] {
    /*
     * Add siblings if the query requires them.
     * See https://github.com/fb55/css-select/pull/43#issuecomment-225414692
     * A non-element root, such as a document, is skipped by the search, so
     * its children are searched, followed by its next siblings.
     */
    if (shouldTestNextSiblings) {
        if (!(Array.isArray(elements) || adapter.isTag(elements))) {
            return [
                ...adapter.getChildren(elements),
                ...getNextSiblings(elements, adapter),
            ];
        }
        elements = appendNextSiblings(elements, adapter);
    }

    return Array.isArray(elements)
        ? adapter.removeSubsets(elements)
        : adapter.getChildren(elements);
}

function appendNextSiblings<Node, ElementNode extends Node>(
    element: Node | Node[],
    adapter: Adapter<Node, ElementNode>,
): Node[] {
    // Order matters because jQuery seems to check the children before the siblings
    const elements = Array.isArray(element) ? [...element] : [element];
    const elementsLength = elements.length;

    /*
     * One node's next siblings cannot repeat, and the pass below needs a
     * `removeSubsets` that keeps the first of duplicates, as domutils' does.
     */
    if (
        elementsLength === 1 ||
        (adapter.removeSubsets as unknown) !== DomUtils.removeSubsets
    ) {
        for (let index = 0; index < elementsLength; index++) {
            const nextSiblings = getNextSiblings(elements[index], adapter);
            // A spread would pass every sibling as an argument and overflow the stack.
            for (const sibling of nextSiblings) {
                elements.push(sibling);
            }
        }
        return elements;
    }

    // Nodes of the context whose next siblings are not added yet.
    const pending = new Set(elements);
    // For each sibling array, the lowest index whose next siblings are added.
    const addedFrom = new Map<Node[], number>();

    for (let index = 0; index < elementsLength; index++) {
        const node = elements[index];
        if (!pending.delete(node)) {
            continue;
        }

        const siblings = adapter.getSiblings(node);
        // Nodes from this index on are no longer pending.
        const end = addedFrom.get(siblings) ?? siblings.length;
        // No node of the list is pending; a fromIndex of -1 would search it all.
        if (end === 0) {
            continue;
        }
        const nodeIndex = siblings.lastIndexOf(node, end - 1);
        // Adapters may list only element siblings, without this node.
        if (nodeIndex === -1) {
            continue;
        }
        addedFrom.set(siblings, nodeIndex);

        for (
            let siblingIndex = nodeIndex + 1;
            siblingIndex < end;
            siblingIndex++
        ) {
            const sibling = siblings[siblingIndex];
            // Skip holes in an adapter's sibling list, as `getNextSiblings` does.
            if (
                sibling !== undefined ||
                Object.hasOwn(siblings, siblingIndex)
            ) {
                pending.delete(sibling);
                if (adapter.isTag(sibling)) {
                    elements.push(sibling);
                }
            }
        }
    }
    return elements;
}

/**
 * @template Node The generic Node type for the DOM adapter being used.
 * @template ElementNode The Node type for elements for the DOM adapter being used.
 * @param elems - Elements to query. If it is an element, its children will be queried.
 * @param query - can be either a CSS selector string or a compiled query function.
 * @param [options] - options for querying the document.
 * @see compile for supported selector queries.
 * @returns All matching elements.
 */
export const selectAll: <Node, ElementNode extends Node>(
    query: Query<ElementNode>,
    elements: Node | Node[],
    options?: Options<Node, ElementNode> | undefined,
) => ElementNode[] = getSelectorFunction(
    <Node, ElementNode extends Node>(
        query: Predicate<ElementNode>,
        elements: Node[],
        options: InternalOptions<Node, ElementNode>,
    ): ElementNode[] =>
        query === boolbase.falseFunc ? [] : findAll(query, elements, options),
);

/**
 * @template Node The generic Node type for the DOM adapter being used.
 * @template ElementNode The Node type for elements for the DOM adapter being used.
 * @param elems - Elements to query. If it is an element, its children will be queried.
 * @param query - can be either a CSS selector string or a compiled query function.
 * @param [options] - options for querying the document.
 * @see compile for supported selector queries.
 * @returns the first match, or null if there was no match.
 */
export const selectOne: <Node, ElementNode extends Node>(
    query: Query<ElementNode>,
    elements: Node | Node[],
    options?: Options<Node, ElementNode> | undefined,
) => ElementNode | null = getSelectorFunction(
    <Node, ElementNode extends Node>(
        query: Predicate<ElementNode>,
        elements: Node[],
        options: InternalOptions<Node, ElementNode>,
    ): ElementNode | null =>
        query === boolbase.falseFunc ? null : findOne(query, elements, options),
);

/**
 * Tests whether or not an element is matched by query.
 * @template Node The generic Node type for the DOM adapter being used.
 * @template ElementNode The Node type for elements for the DOM adapter being used.
 * @param element - The element to test if it matches the query.
 * @param query - can be either a CSS selector string or a compiled query function.
 * @param [options] - options for querying the document.
 * @see compile for supported selector queries.
 * @returns Whether the element matches the query.
 */
export function is<Node, ElementNode extends Node>(
    element: ElementNode,
    query: Query<ElementNode>,
    options?: Options<Node, ElementNode>,
): boolean {
    return (typeof query === "function" ? query : compile(query, options))(
        element,
    );
}

/**
 * Alias for selectAll(query, elems, options).
 * @see [compile] for supported selector queries.
 */
export default selectAll;

export type { Options } from "./types.js";
