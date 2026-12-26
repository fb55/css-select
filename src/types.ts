import type { Selector } from "css-what";

/**
 * Selector token used internally by css-select.
 */
export type InternalSelector = Selector | { type: "_flexibleDescendant" };

/**
 * Predicate function for element matching.
 */
export type Predicate<Value> = (v: Value) => boolean;

/**
 * Adapter interface used to traverse and inspect DOM nodes.
 */
export interface Adapter<Node, ElementNode extends Node> {
    /**
     *  Is the node a tag?
     */
    isTag: (node: Node) => node is ElementNode;

    /**
     * Get the attribute value.
     */
    getAttributeValue: (
        element: ElementNode,
        name: string,
    ) => string | undefined;

    /**
     * Get the node's children
     */
    getChildren: (node: Node) => Node[];

    /**
     * Get the name of the tag
     */
    getName: (element: ElementNode) => string;

    /**
     * Get the parent of the node
     */
    getParent: (node: ElementNode) => Node | null;

    /**
     * Get the siblings of the node. Note that unlike jQuery's `siblings` method,
     * this is expected to include the current node as well
     */
    getSiblings: (node: Node) => Node[];

    /**
     * Returns the previous element sibling of a node.
     */
    prevElementSibling?: (node: Node) => ElementNode | null;

    /**
     * Get the text content of the node, and its children if it has any.
     */
    getText: (node: Node) => string;

    /**
     * Does the element have the named attribute?
     */
    hasAttrib: (element: ElementNode, name: string) => boolean;

    /**
     * Takes an array of nodes, and removes any duplicates, as well as any
     * nodes whose ancestors are also in the array.
     */
    removeSubsets: (nodes: Node[]) => Node[];

    /**
     * The adapter can also optionally include an equals method, if your DOM
     * structure needs a custom equality test to compare two objects which refer
     * to the same underlying node. If not provided, `css-select` will fall back to
     * `a === b`.
     */
    equals?: (a: Node, b: Node) => boolean;

    /**
     * Is the element in hovered state?
     */
    isHovered?: (element: ElementNode) => boolean;

    /**
     * Is the element focused?
     */
    isFocused?: (element: ElementNode) => boolean;

    /**
     * Is the element in focus-visible state?
     */
    isFocusVisible?: (element: ElementNode) => boolean;

    /**
     * Is the element in visited state?
     */
    isVisited?: (element: ElementNode) => boolean;

    /**
     * Is the element in active state?
     */
    isActive?: (element: ElementNode) => boolean;
}

/**
 * Public query options for css-select.
 */
export interface Options<Node, ElementNode extends Node> {
    /**
     * When enabled, tag names will be case-sensitive.
     * @default false
     */
    xmlMode?: boolean;
    /**
     * Lower-case attribute names.
     * @default !xmlMode
     */
    lowerCaseAttributeNames?: boolean;
    /**
     * Lower-case tag names.
     * @default !xmlMode
     */
    lowerCaseTags?: boolean;
    /**
     * Is the document in quirks mode?
     *
     * This will lead to .className and #id being case-insensitive.
     * @default false
     */
    quirksMode?: boolean;
    /**
     * Pseudo-classes that override the default ones.
     *
     * Maps from names to either strings of functions.
     * - A string value is a selector that the element must match to be selected.
     * - A function is called with the element as its first argument, and optional
     *  parameters second. If it returns true, the element is selected.
     *  Functions must have no side effects and return the same answer for the
     *  same element and arguments during a query, and across queries with the
     *  same compiled selector while `cacheResults` is on: css-select may skip
     *  calls whose answer it already knows.
     */
    pseudos?:
        | Record<
              string,
              | string
              | ((element: ElementNode, value?: string | null) => boolean)
          >
        | undefined;
    /**
     * The last function in the stack, will be called with the last element
     * that's looked at.
     */
    rootFunc?: (element: ElementNode) => boolean;
    /**
     * The adapter to use when interacting with the backing DOM structure. By
     * default it uses the `domutils` module.
     */
    adapter?: Adapter<Node, ElementNode> | undefined;
    /**
     * The context of the current query. Used to limit the scope of searches.
     * Can be matched directly using the `:scope` pseudo-class.
     */
    context?: Node | Node[];
    /**
     * Indicates whether to consider the selector as a relative selector.
     *
     * Relative selectors that don't include a `:scope` pseudo-class behave
     * as if they have a `:scope ` prefix (a `:scope` pseudo-class, followed by
     * a descendant selector).
     *
     * If relative selectors are disabled, selectors starting with a traversal
     * will lead to an error.
     * @default true
     * @see {@link https://www.w3.org/TR/selectors-4/#relative}
     */
    relativeSelector?: boolean;
    /**
     * Indicates whether selectors nested in `:is()`, `:where()`, `:matches()`,
     * `:not()` and `:nth-child(… of S)` are relative selectors too.
     *
     * By default, nested selectors are absolute, as in browsers: they are
     * matched against the whole document, not only inside the context or the
     * element `:has()` is checking. If enabled, nested selectors within a
     * relative selector (including the argument of `:has()`) are relative as
     * well, and can start with a traversal (eg. `:is(> p)`).
     * @default false
     */
    relativeSubselectors?: boolean;
    /**
     * Allow css-select to cache results for some selectors, sometimes greatly
     * improving querying performance. Disable this if your document can
     * change in between queries with the same compiled selector.
     * @default true
     */
    cacheResults?: boolean;
}

// Internally, we want to ensure that no propterties are accessed on the passed objects
/**
 * Normalized internal options with required adapter helpers.
 */
export interface InternalOptions<Node, ElementNode extends Node>
    extends Options<Node, ElementNode> {
    adapter: Adapter<Node, ElementNode>;
    equals: (a: Node, b: Node) => boolean;
}

/**
 * Executable selector query.
 */
export interface CompiledQuery<ElementNode> {
    (node: ElementNode): boolean;
    shouldTestNextSiblings?: boolean;
}

/**
 * Query input accepted by the public API.
 */
export type Query<ElementNode> =
    string | CompiledQuery<ElementNode> | Selector[][];

/**
 * Function used to compile parsed selector tokens.
 */
export type CompileToken<Node, ElementNode extends Node> = (
    token: InternalSelector[][],
    options: InternalOptions<Node, ElementNode>,
    context?: Node[] | Node,
    isHasSubselector?: boolean,
) => CompiledQuery<ElementNode>;
