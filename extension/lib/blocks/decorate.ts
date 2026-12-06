import type { Block, Run } from './types';

/**
 * 블록 목록을 꾸민다 (채우기 직전에 쓴다). 글자는 하나도 바꾸지 않고, 모양만 정한다.
 *   - 큰 소제목([h2])을 인용구 안에 넣는다. 작은 소제목([h3])은 굵은 글자로 둔다.
 *   - 소제목에 브랜드 색을 입힌다.
 *   - 굵게 표시한 글자에 브랜드 색을 입힌다. 색 강조([pos] [neg])가 이미 있는 글자는 그대로 둔다.
 * 브랜드 색은 색 설정의 긍정 강조 색이다. 실제 색 값은 부품을 만들 때 정해진다 (lib/editor/build.ts).
 *
 * AI가 색 강조 표시를 쓰지 않고 굵게(**)만 써도, 강조한 말에 색이 들어가게 하려는 것이다.
 * 이 파일은 다른 파일의 값을 가져다 쓰지 않는다 (타입만 가져온다).
 */

export interface DecorOptions {
  /** 큰 소제목을 넣는 모양. 0: 큰 굵은 글자 / 1~6: 인용구 모양 번호 */
  headingQuote: number;
  /** 소제목에 브랜드 색을 입힌다 */
  headingColor: boolean;
  /** 굵게 표시한 글자에 브랜드 색을 입힌다 */
  boldColor: boolean;
}

/** 인용구 모양의 수. lib/editor/build.ts 의 QUOTE_LAYOUTS 와 같다 (tests/blocks.test.ts 가 확인한다) */
export const QUOTE_STYLE_COUNT = 6;

/** 기본값: 소제목은 2번 인용구(라인)에 넣고, 소제목과 굵은 글자에 브랜드 색을 입힌다 */
export const DEFAULT_DECOR: DecorOptions = { headingQuote: 2, headingColor: true, boldColor: true };

/** 아무것도 꾸미지 않는 설정 */
export const PLAIN_DECOR: DecorOptions = { headingQuote: 0, headingColor: false, boldColor: false };

/** 저장해 둔 값에서 쓸 수 있는 것만 골라 기본값과 합친다 */
export function resolveDecor(saved: unknown): DecorOptions {
  const s = (saved && typeof saved === 'object' ? saved : {}) as Record<string, unknown>;
  const quote = s.headingQuote;
  return {
    headingQuote:
      typeof quote === 'number' && Number.isInteger(quote) && quote >= 0 && quote <= QUOTE_STYLE_COUNT ? quote : DEFAULT_DECOR.headingQuote,
    headingColor: typeof s.headingColor === 'boolean' ? s.headingColor : DEFAULT_DECOR.headingColor,
    boldColor: typeof s.boldColor === 'boolean' ? s.boldColor : DEFAULT_DECOR.boldColor,
  };
}

/** 굵게만 있고 색이 없는 글자 조각인지 */
const plainBold = (run: Run): boolean => !!run.bold && !run.tone && run.text.trim().length > 0;

export function decorateBlocks(blocks: Block[], decor: DecorOptions): Block[] {
  return blocks.map((block): Block => {
    if (block.kind === 'heading') {
      const next = { ...block };
      if (decor.headingQuote > 0 && block.level === 2) next.quote = decor.headingQuote;
      if (decor.headingColor) next.tone = 'positive';
      return next;
    }
    if (!decor.boldColor) return block;
    if (block.kind !== 'paragraph' && block.kind !== 'quote') return block;
    if (!block.runs.some(plainBold)) return block;
    return { ...block, runs: block.runs.map((run) => (plainBold(run) ? { ...run, tone: 'positive' } : run)) };
  });
}

/** 꾸미면 무엇이 몇 곳 바뀌는지 센다. 꾸미기 전의 블록 목록을 넣는다 */
export function countDecor(blocks: Block[], decor: DecorOptions): { quoted: number; headings: number; bold: number } {
  const out = { quoted: 0, headings: 0, bold: 0 };
  for (const block of blocks) {
    if (block.kind === 'heading') {
      if (decor.headingQuote > 0 && block.level === 2) out.quoted += 1;
      if (decor.headingColor) out.headings += 1;
    } else if (decor.boldColor && (block.kind === 'paragraph' || block.kind === 'quote')) {
      out.bold += block.runs.filter(plainBold).length;
    }
  }
  return out;
}
