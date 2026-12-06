import type { Block, Run } from './types';

/**
 * 블록 목록을 읽기 좋게 다듬는다 (채우기 직전에 쓴다).
 *
 * AI가 쓴 글은 문단 하나가 한 줄에 통째로 들어 있다 (서너 문장, 120~300자).
 * 그대로 넣으면 네이버 화면, 특히 휴대폰에서 글자 덩어리로 보인다. 그래서:
 *   - 문장이 둘 이상인 문단은 문장마다 한 줄로 나눈다. 네 문장부터는 두세 줄씩 묶고 묶음 사이를 한 줄 띈다.
 *   - 나눈 문단의 앞뒤, 소제목의 앞뒤를 한 줄 띈다. 이미 띄어 있으면 더 띄지 않는다.
 * 글자는 하나도 바꾸지 않는다. 빈칸과 줄만 바꾼다. 굵게·색 같은 꾸밈은 문장을 나눠도 그대로 따라간다.
 *
 * 이 파일은 다른 파일의 값을 가져다 쓰지 않는다 (타입만 가져온다).
 */

/** 줄을 어떻게 나눌지. sentence: 문장마다 한 줄 / keep: 본문에 적힌 그대로 */
export type LineBreakMode = 'sentence' | 'keep';

export const isLineBreakMode = (value: unknown): value is LineBreakMode => value === 'sentence' || value === 'keep';

/** 한 묶음에 두는 줄 수. 이보다 문장이 많으면 묶음을 나눈다 */
const GROUP_SIZE = 3;

/** 목록이나 번호로 시작하는 줄. 한 항목이 여러 줄로 흩어지지 않게, 나누지 않는다 */
const LIST_LINE = /^\s*(?:[-•·*▶▷►✔✅☑■□●○◆◇→※]|\d{1,2}[.)]\s|[①-⑳]|[가-힣A-Za-z][.)]\s)/;

const OPENERS = '([{「『“‘';
const CLOSERS = ')]}」』”’';
/** 문장 끝의 부호 뒤에 붙을 수 있는 닫는 글자 */
const TRAILING = ')]}」』”’"\'';

const isBlank = (block: Block | undefined): boolean => !!block && block.kind === 'paragraph' && block.runs.length === 0;
const blank = (): Block => ({ kind: 'paragraph', runs: [] });

/**
 * 글에서 문장이 끝나는 자리를 찾는다. 돌려주는 값은 [시작, 끝) 의 목록이다 (앞뒤 빈칸은 뺀다).
 * 마침표·물음표·느낌표 뒤에 빈칸이 있을 때만 나눈다. 아래의 경우에는 나누지 않는다.
 *   - 괄호나 따옴표 안
 *   - 숫자 바로 뒤의 마침표 ("2026. 3. 1.", "1. 첫째")
 *   - 영어 낱말 서너 글자나 한 글자 뒤의 마침표 ("Q.", "vs.", "가.")
 *   - 말줄임표 ("그런데... 정말일까요?")
 */
export function sentenceRanges(text: string): [number, number][] {
  const ranges: [number, number][] = [];
  let start = 0;
  let depth = 0;
  const push = (end: number) => {
    let a = start;
    let b = end;
    while (a < b && /\s/.test(text[a] as string)) a += 1;
    while (b > a && /\s/.test(text[b - 1] as string)) b -= 1;
    if (b > a) ranges.push([a, b]);
  };

  /** 곧은 큰따옴표(") 안인지. 여는 것과 닫는 것이 같은 글자라서 번갈아 센다 */
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] as string;
    if (OPENERS.includes(ch)) depth += 1;
    else if (CLOSERS.includes(ch)) depth = Math.max(0, depth - 1);
    else if (ch === '"') quoted = !quoted;
    if (ch !== '.' && ch !== '!' && ch !== '?') continue;

    // 괄호나 따옴표 안에서 끝난 문장은 나누지 않는다 ('"좋아요." 라고 했습니다').
    const inside = depth > 0 || quoted;
    // 부호가 이어진 데까지 간다 ("?!", "...")
    let end = i + 1;
    while (end < text.length && '.!?'.includes(text[end] as string)) end += 1;
    const marks = text.slice(i, end);
    // 닫는 글자가 붙어 있으면 거기까지가 한 덩어리다.
    let after = end;
    while (after < text.length && TRAILING.includes(text[after] as string)) {
      const closer = text[after] as string;
      if (CLOSERS.includes(closer)) depth = Math.max(0, depth - 1);
      else if (closer === '"') quoted = !quoted;
      after += 1;
    }
    const next = text[after];
    const splittable =
      !inside &&
      next !== undefined &&
      /\s/.test(next) &&
      text.slice(after).trim().length > 0 &&
      !/\.{2,}/.test(marks) &&
      text[i - 1] !== '…' &&
      !(ch === '.' && marks === '.' && isShortToken(text, i));
    if (splittable) {
      push(after);
      start = after;
    }
    i = after - 1;
  }
  push(text.length);
  return ranges;
}

/** 마침표 바로 앞의 토막이 문장의 끝이 아닌 것처럼 보이는지: 숫자, 짧은 영어 낱말, 글자 하나 */
function isShortToken(text: string, dot: number): boolean {
  let from = dot;
  while (from > 0 && !/\s/.test(text[from - 1] as string)) from -= 1;
  const token = text.slice(from, dot);
  if (token.length === 0) return true;
  if (/\d$/.test(token)) return true;
  if (/^[A-Za-z]{1,3}$/.test(token)) return true;
  return [...token].length === 1;
}

/**
 * 마침표마다 잘라 놓은 문장 조각들을 다시 잇는다.
 * 숫자 뒤의 마침표처럼 문장의 끝이 아닌 데서 잘린 조각("기한은 2026.", "12.", "31.", "까지입니다.")을 한 문장으로 붙인다.
 * 마침표 없이 끝난 조각(줄이 바뀌어 나뉜 것)은 그대로 둔다.
 */
export function mergeBrokenSentences(parts: string[]): string[] {
  const complete = (part: string): boolean => {
    if (!/[.!?][)\]}」』”’"']*$/.test(part)) return true;
    // 뒤에 다른 문장이 온다고 치고, 이 조각의 끝에서 문장이 나뉘는지 본다.
    const ranges = sentenceRanges(`${part} 다음`);
    return ranges.length >= 2 && (ranges[ranges.length - 1] as [number, number])[0] === part.length + 1;
  };
  const out: string[] = [];
  let pending = '';
  for (const raw of parts) {
    const part = raw.trim();
    if (!part) continue;
    pending = pending ? `${pending} ${part}` : part;
    if (complete(pending)) {
      out.push(pending);
      pending = '';
    }
  }
  if (pending) out.push(pending);
  return out;
}

/** 글자 조각들에서 [시작, 끝) 범위만 잘라 낸다. 꾸밈은 그대로 둔다 */
function sliceRuns(runs: Run[], from: number, to: number): Run[] {
  const out: Run[] = [];
  let offset = 0;
  for (const run of runs) {
    const a = Math.max(from, offset);
    const b = Math.min(to, offset + run.text.length);
    if (b > a) out.push({ ...run, text: run.text.slice(a - offset, b - offset) });
    offset += run.text.length;
  }
  return out;
}

/** 문단 하나를 문장마다 나눈다. 나눌 데가 없으면 받은 조각을 그대로 하나 돌려준다 */
export function splitRuns(runs: Run[]): Run[][] {
  const text = runs.map((run) => run.text).join('');
  if (LIST_LINE.test(text)) return [runs];
  const ranges = sentenceRanges(text);
  if (ranges.length < 2) return [runs];
  return ranges.map(([from, to]) => sliceRuns(runs, from, to));
}

/** n 줄을 두세 줄씩 고르게 묶는다. 4 → 2+2, 5 → 3+2, 7 → 3+2+2 */
function groupSizes(count: number): number[] {
  const groups = Math.ceil(count / GROUP_SIZE);
  const base = Math.floor(count / groups);
  const extra = count % groups;
  return Array.from({ length: groups }, (_, i) => base + (i < extra ? 1 : 0));
}

export function layoutBlocks(blocks: Block[], mode: LineBreakMode = 'sentence'): Block[] {
  if (mode === 'keep') return blocks;
  const out: Block[] = [];
  /** 바로 앞에 넣은 것 뒤를 한 줄 띄어야 하는지 */
  let gapAfter = false;
  const gap = () => {
    if (out.length > 0 && !isBlank(out[out.length - 1])) out.push(blank());
  };

  for (const block of blocks) {
    if (isBlank(block)) {
      // 연달아 띈 줄은 본문에 적힌 대로 둔다.
      out.push(block);
      gapAfter = false;
      continue;
    }
    if (gapAfter) gap();
    gapAfter = false;

    if (block.kind === 'heading') {
      gap();
      out.push(block);
      gapAfter = true;
      continue;
    }
    if (block.kind !== 'paragraph') {
      out.push(block);
      continue;
    }

    const sentences = splitRuns(block.runs);
    if (sentences.length < 2) {
      out.push(block);
      continue;
    }
    gap();
    let used = 0;
    for (const size of groupSizes(sentences.length)) {
      if (used > 0) out.push(blank());
      for (const runs of sentences.slice(used, used + size)) {
        out.push(block.align ? { kind: 'paragraph', runs, align: block.align } : { kind: 'paragraph', runs });
      }
      used += size;
    }
    gapAfter = true;
  }
  return out;
}
