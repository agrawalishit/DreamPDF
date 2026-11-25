/**
 * On Windows a double-click selects the word and the space after it (and a triple-click can
 * reach into the next line). Pull both ends of the selection in to the text itself.
 */
export function trimSelection() {
  const sel = document.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
  const range = sel.getRangeAt(0);
  const text = range.toString();
  if (!text.trim()) return;
  const host = range.commonAncestorContainer;
  const nodes: Text[] = [];
  if (host instanceof Text) nodes.push(host);
  else {
    const walk = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) if (range.intersectsNode(walk.currentNode)) nodes.push(walk.currentNode as Text);
  }
  // The part of each text node that is selected, without what is only spaces at either end.
  const part = (n: Text) => [n === range.startContainer ? range.startOffset : 0, n === range.endContainer ? range.endOffset : n.length] as const;
  let start: [Text, number] | null = null;
  let end: [Text, number] | null = null;
  for (const n of nodes) {
    const [a, b] = part(n);
    const at = n.data.slice(a, b).search(/\S/);
    if (at < 0) continue;
    start ??= [n, a + at];
    end = [n, a + n.data.slice(a, b).trimEnd().length];
  }
  if (!start || !end) return;
  if (start[0] === range.startContainer && start[1] === range.startOffset && end[0] === range.endContainer && end[1] === range.endOffset) return;
  // Keep its direction, or dragging on from here would extend from the wrong end.
  const backwards = sel.focusNode === range.startContainer && sel.focusOffset === range.startOffset;
  const [from, to] = backwards ? [end, start] : [start, end];
  sel.setBaseAndExtent(from[0], from[1], to[0], to[1]);
}
