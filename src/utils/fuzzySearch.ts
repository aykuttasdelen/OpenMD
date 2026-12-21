const SCORE_EXACT_BASE = 10_000;
const SCORE_PREFIX_BASE = 5_000;
const SCORE_SUBSTRING_MIN = 1_500;
const SCORE_SUBSTRING_MAX = 3_500;
const SCORE_SUBSEQUENCE_MIN = 100;
const SCORE_SUBSEQUENCE_MAX = 1_200;

const WORD_BOUNDARY_CHARS: ReadonlySet<string> = new Set([
  '/',
  '\\',
  '-',
  '_',
  ' ',
  '.',
]);

function isWordBoundary(candidate: string, index: number): boolean {
  if (index === 0) return true;
  return WORD_BOUNDARY_CHARS.has(candidate[index - 1]!);
}

function normalizeClamped(
  value: number,
  inMin: number,
  inMax: number,
  outMin: number,
  outMax: number,
): number {
  if (inMax <= inMin) return outMax;
  const t = Math.min(1, Math.max(0, (value - inMin) / (inMax - inMin)));
  return Math.round(outMin + t * (outMax - outMin));
}

function scoreSubstring(queryLower: string, candidateLower: string): number | null {
  const idx = candidateLower.indexOf(queryLower);
  if (idx === -1) return null;

  const qLen = queryLower.length;
  const cLen = candidateLower.length;

  let score = normalizeClamped(cLen, qLen, qLen * 10, SCORE_SUBSTRING_MAX, SCORE_SUBSTRING_MIN);

  if (isWordBoundary(candidateLower, idx)) {
    score += 450;
  }

  const afterIdx = idx + qLen;
  if (afterIdx < cLen && WORD_BOUNDARY_CHARS.has(candidateLower[afterIdx]!)) {
    score += 200;
  }

  score += normalizeClamped(idx, 0, cLen, 200, 0);
  return Math.min(SCORE_PREFIX_BASE - 1, Math.max(SCORE_SUBSTRING_MIN, score));
}

function scoreSubsequence(queryLower: string, candidateLower: string): number | null {
  const qLen = queryLower.length;
  const cLen = candidateLower.length;

  let matchedChars = 0;
  let consecutiveRuns = 0;
  let boundaryHits = 0;
  let currentRunLength = 0;

  let qi = 0;
  let ci = 0;
  while (qi < qLen && ci < cLen) {
    if (candidateLower[ci] === queryLower[qi]) {
      matchedChars++;
      currentRunLength++;
      if (isWordBoundary(candidateLower, ci)) {
        boundaryHits++;
      }
      qi++;
    } else {
      if (currentRunLength >= 2) consecutiveRuns++;
      currentRunLength = 0;
    }
    ci++;
  }
  if (currentRunLength >= 2) consecutiveRuns++;

  if (matchedChars < qLen) return null;

  let score = normalizeClamped(cLen, qLen, qLen * 10, SCORE_SUBSEQUENCE_MAX, SCORE_SUBSEQUENCE_MIN);
  score += Math.min(150, consecutiveRuns * 50);
  score += Math.min(100, boundaryHits * 30);
  score += Math.round((qLen / cLen) * 40);

  return Math.min(SCORE_SUBSTRING_MIN - 1, Math.max(SCORE_SUBSEQUENCE_MIN, score));
}

/**
 * Computes a deterministic fuzzy-match score between `query` and `candidate`.
 * Hierarchy: exact (>= 10000) > prefix (>= 5000) > contiguous substring (1500..4999) > subsequence (100..1499) > non-match (0).
 */
export function fuzzyScore(query: string, candidate: string): number {
  const queryLower = query.trim().toLowerCase();
  if (!queryLower) return 1;
  if (!candidate) return 0;

  const candidateLower = candidate.toLowerCase();

  if (queryLower === candidateLower) {
    return SCORE_EXACT_BASE + 1_000;
  }

  if (candidateLower.startsWith(queryLower)) {
    const remainder = candidateLower.length - queryLower.length;
    return SCORE_PREFIX_BASE + Math.max(0, 1_000 - remainder);
  }

  const substring = scoreSubstring(queryLower, candidateLower);
  if (substring !== null) return substring;

  const subsequence = scoreSubsequence(queryLower, candidateLower);
  if (subsequence !== null) return subsequence;

  return 0;
}

/**
 * Filters and ranks `items` by fuzzy score descending, preserving original order on ties.
 */
export function rankFuzzyItems<T>(
  items: readonly T[],
  query: string,
  getText: (item: T) => string,
): T[] {
  if (!query.trim()) return [...items];

  const scored: Array<{ item: T; score: number; index: number }> = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    const score = fuzzyScore(query, getText(item));
    if (score > 0) {
      scored.push({ item, score, index: i });
    }
  }

  scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.index - b.index));
  return scored.map((entry) => entry.item);
}
