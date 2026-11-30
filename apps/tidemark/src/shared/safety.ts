/**
 * Deterministic safety backstop (docs/tidemark/ai-coaching.md §4.3).
 *
 * When an AI call fails, times out or is refused, the app still shows its
 * own support card if the entry contains explicit self-harm wording. The
 * list is deliberately short and strict (explicit wording only) to keep
 * false positives low; ordinary work idiom ("this deploy is killing me")
 * must not match. The model, when it answers, is the primary signal.
 */

const PATTERNS: readonly RegExp[] = [
  /\bsuicid(e|al)\b/i,
  /\bkill(ing)? myself\b/i,
  /\bend(ing)? (my|it all|my own) life\b/i,
  /\bend it all\b/i,
  /\btake my own life\b/i,
  /\bself[- ]?harm(ing)?\b/i,
  /\b(hurt|harm|cut)(ing)? myself\b/i,
  /\bwant(ed)? to die\b/i,
  /\b(don'?t|do not) want to (be alive|live|be here)( any ?more)?\b/i,
  /\bnot (want to )?be here any ?more\b/i,
  /\bbetter off (if i (just )?(wasn'?t|weren'?t) (around|here|alive)|without me|dead)\b/i,
  /\bno (reason|point) (in |to )?(living|being alive|go(ing)? on)\b/i,
];

/** Normalises curly apostrophes so "don’t" matches like "don't". */
function normalise(text: string): string {
  return text.replace(/[‘’ʼ]/g, "'");
}

export function matchesSafetyBackstop(...texts: readonly string[]): boolean {
  const joined = normalise(texts.join("\n"));
  return PATTERNS.some((re) => re.test(joined));
}
