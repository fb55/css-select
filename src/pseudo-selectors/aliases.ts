/** Input types that neither `required` nor `readonly` applies to. */
const nonRequirableTypes =
    "[type=hidden i],[type=range i],[type=color i],[type=submit i],[type=image i],[type=reset i],[type=button i]";

/**
 * Only text controls can be made read-only, since for other controls (such
 * as checkboxes and buttons) there is no useful distinction between being
 * read-only and being disabled.
 *
 * A missing or invalid `type` is the Text state, so this excludes the types
 * that `readonly` does not apply to instead of listing the ones it does.
 * @see {@link https://html.spec.whatwg.org/multipage/input.html#attr-input-readonly}
 */
const textControl = `input:not(${nonRequirableTypes},[type=checkbox i],[type=radio i],[type=file i])`;

/**
 * Inputs that the `required` attribute applies to. `:optional` doesn't use
 * this, as browsers disagree on whether the excluded types are optional.
 * @see {@link https://html.spec.whatwg.org/multipage/input.html#attr-input-required}
 */
const requirableInput = `input:not(${nonRequirableTypes})`;

// Selects without an explicit selection.
const noneSelected = "select:not([multiple]):not(:has(> option[selected]))";

/**
 * Aliases are pseudos that are expressed as selectors.
 */
export const aliases: Record<string, string> = {
    // Links

    "any-link": ":is(a, area, link)[href]",
    link: ":any-link:not(:visited)",

    // Forms

    // https://html.spec.whatwg.org/multipage/scripting.html#disabled-elements
    /*
     * A control is never a legend, so its own parent needs no legend test.
     * Tests with a combinator keep their order (the last runs first) and answers.
     */
    disabled: `
        :is(button, input, select, textarea, fieldset):is(
            [disabled],
            fieldset[disabled] > *,
            :not(fieldset > legend:first-of-type):is(fieldset[disabled] > *) *
        ),
        :is(optgroup, option)[disabled],
        optgroup[disabled] > option`,
    enabled:
        ":is(button, input, select, textarea, optgroup, option, fieldset):not(:disabled)",
    checked:
        ":is(:is(input[type=radio], input[type=checkbox])[checked], :selected)",
    required: `:is(${requirableInput}, select, textarea)[required]`,
    optional: ":is(input, select, textarea):not([required])",

    // https://html.spec.whatwg.org/multipage/semantics-other.html#selector-read-write
    "read-only": `:is([readonly], :disabled):is(textarea, ${textControl})`,
    "read-write": `:not([readonly], :disabled):is(textarea, ${textControl})`,

    // JQuery extensions

    /**
     * `:selected` matches option elements that have the `selected` attribute,
     * or are the first non-disabled option element in a select element that does
     * not have the `multiple` attribute and does not have any option elements
     * with the `selected` attribute.
     * @see https://html.spec.whatwg.org/multipage/form-elements.html#concept-option-selectedness
     */
    selected: `option:is(
        [selected],
        ${noneSelected}:not(:list-box) > option:not([disabled], option:not([disabled]) + option, option:not([disabled]) ~ option),
        ${noneSelected}:list-box > option:first-of-type
    )`,

    checkbox: "input[type=checkbox]",
    file: "input[type=file]",
    password: "input[type=password]",
    radio: "input[type=radio]",
    reset: "[type=reset]",
    image: "input[type=image]",
    /**
     * A `button` with a missing or invalid `type` is a submit button, unless it
     * has a `command` or `commandfor` attribute or its parent is a `select`.
     * @see {@link https://html.spec.whatwg.org/multipage/form-elements.html#attr-button-type}
     */
    submit: ":is(input, button)[type=submit i], button:not([type=reset i], [type=button i], [command], [commandfor], select > *)",

    parent: ":not(:empty)",
    header: ":is(h1, h2, h3, h4, h5, h6)",

    button: ":is(button, input[type=button])",
    input: ":is(input, textarea, select, button)",
    text: "input:is(:not([type!='']), [type=text])",
};
