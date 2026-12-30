import type { ChildNode } from "domhandler";
import { parseDocument } from "htmlparser2";

export function parseDOM(data: string): ChildNode[] {
    return parseDocument(data).children;
}
