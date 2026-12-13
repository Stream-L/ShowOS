interface MatchNode {
  readonly edges: Map<string, MatchNode>;
  failure: MatchNode | null;
  matches: boolean;
}

const compiled = new WeakMap<readonly string[], MatchNode>();

export function containsBlockedWord(words: readonly string[], input: string): boolean {
  if (words.length === 0) return false;
  let root = compiled.get(words);
  if (!root) {
    root = compile(words);
    compiled.set(words, root);
  }
  const text = input.toLowerCase();
  let node = root;
  for (let index = 0; index < text.length; index += 1) {
    const character = text.charAt(index);
    let next = node.edges.get(character);
    while (!next && node.failure) {
      node = node.failure;
      next = node.edges.get(character);
    }
    node = next ?? root;
    if (node.matches) return true;
  }
  return false;
}

function compile(words: readonly string[]): MatchNode {
  const root: MatchNode = { edges: new Map(), failure: null, matches: false };
  for (const word of words) {
    const normalized = word.trim().toLowerCase();
    if (!normalized) continue;
    let node = root;
    for (let index = 0; index < normalized.length; index += 1) {
      const character = normalized.charAt(index);
      let next = node.edges.get(character);
      if (!next) {
        next = { edges: new Map(), failure: root, matches: false };
        node.edges.set(character, next);
      }
      node = next;
    }
    node.matches = true;
  }

  // Aho–Corasick failure links carry matches from shorter suffixes.
  const queue = [...root.edges.values()];
  for (let index = 0; index < queue.length; index += 1) {
    const node = queue[index]!;
    for (const [character, child] of node.edges) {
      let fallback = node.failure!;
      while (fallback.failure && !fallback.edges.has(character)) fallback = fallback.failure;
      child.failure = fallback.edges.get(character) ?? root;
      child.matches ||= child.failure.matches;
      queue.push(child);
    }
  }
  return root;
}
