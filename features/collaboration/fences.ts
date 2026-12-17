export interface FencedBlock {
  language: string;
  content: string;
  raw: string;
  start: number;
  end: number;
}

const OPEN_FENCE = /^[ \t]*```([a-zA-Z0-9_-]+)[ \t]*\r?$/gm;
const CLOSE_FENCE = /^[ \t]*```[ \t]*\r?$/gm;

export const extractFencedBlocks = (text: string, languages: readonly string[]): FencedBlock[] => {
  const accepted = new Set(languages.map(language => language.toLowerCase()));
  const openings = Array.from(text.matchAll(OPEN_FENCE))
    .filter(match => accepted.has((match[1] || '').toLowerCase()));
  const blocks: FencedBlock[] = [];
  let cursor = 0;
  while (cursor < openings.length) {
    const opening = openings[cursor];
    const start = opening.index ?? 0;
    const lineEnd = text.indexOf('\n', start + opening[0].length);
    const contentStart = lineEnd < 0 ? text.length : lineEnd + 1;
    let nextOpeningIndex = openings.length > cursor + 1 ? openings[cursor + 1].index ?? text.length : text.length;
    const segment = text.slice(contentStart, nextOpeningIndex);
    const closeMatches = Array.from(segment.matchAll(CLOSE_FENCE));
    const lastClose = closeMatches[closeMatches.length - 1];
    if (!lastClose) {
      cursor += 1;
      continue;
    }
    const closeStart = contentStart + (lastClose.index ?? 0);
    const end = closeStart + lastClose[0].length;
    blocks.push({
      language: (opening[1] || '').toLowerCase(),
      content: text.slice(contentStart, closeStart),
      raw: text.slice(start, end),
      start,
      end,
    });
    while (cursor < openings.length && (openings[cursor].index ?? 0) < end) cursor += 1;
  }
  return blocks;
};

export const removeRanges = (text: string, ranges: Array<{ start: number; end: number }>): string => {
  if (ranges.length === 0) return text;
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  let result = '';
  let cursor = 0;
  sorted.forEach(range => {
    if (range.start < cursor) return;
    result += text.slice(cursor, range.start);
    cursor = range.end;
  });
  return result + text.slice(cursor);
};
