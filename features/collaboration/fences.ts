export interface FencedBlock {
  language: string;
  content: string;
  raw: string;
  start: number;
  end: number;
}

const OPEN_FENCE = /^[ \t]*```([a-zA-Z0-9_-]+)[ \t]*\r?$/gm;
const CLOSE_FENCE = /^[ \t]*```[ \t]*\r?$/gm;

/**
 * 解析回复里的 ```artifact / ```sully-artifact 等围栏块。
 * 正文里经常自带三反引号代码块，因此不能像以前那样用非贪婪正则
 * 在第一个 ``` 处结束；这里按“下一个同语言开头或结尾前最后一个
 * 独立围栏行”确定结束位置，内部代码块会完整保留在正文中。
 */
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
    // 跳过正文内部可能出现的同名开头行。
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
