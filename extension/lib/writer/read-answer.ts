// AI의 답을 읽는다. 확장에만 있는 파일이다 (웹에는 없다).
//
// 먼저 웹과 같은 방법(response-parser 의 parse)으로 읽는다. 그걸로 본문을 얻으면 그대로 쓴다.
// 못 얻었을 때만 답을 한 글자씩 훑으며 느슨하게 다시 읽는다. AI가 자주 틀리는 곳을 받아 준다.
//   - 글 안에서 줄을 \n 으로 적지 않고 진짜로 바꿈
//   - 글 안의 큰따옴표를 \" 로 적지 않음
//   - 마지막 항목 뒤에 남은 쉼표
//   - 없는 이스케이프 (\[ 같은 것)
//   - 답의 앞뒤에 중괄호가 든 다른 글이 붙음
//   - 답 전체를 이름 하나로 한 번 더 감쌈
//   - 닫는 중괄호를 하나 더 써서, 답이 중간에서 닫히고 남은 칸이 밖에 놓임
//     (2026-12 에 Claude Opus 5.5 의 진짜 답에서 본 모양이다: "titles":[...]} 뒤에 ,"body":... 가 이어졌다)
// 글자는 바꾸지 않는다. 틀만 고쳐 읽는다. 잘린 답은 살리지 않는다 (본문이 끝까지 왔는지 알 수 없다).
// 고쳐 읽은 뒤의 칸 검사(빠진 칸, 틀린 종류)는 다시 parse 에 맡긴다. 그 규칙이 한 곳에만 있게 하려는 것이다.
import type { StopReason } from '../llm/client.ts';
import { parse, type ParsedResponse } from './response-parser.ts';

/** 고쳐 읽은 곳의 종류 */
export type AnswerFix = 'newline' | 'quote' | 'comma' | 'escape' | 'brace' | 'outside' | 'wrapper' | 'other';

/** 끝내 읽지 못했을 때, 어디가 어긋났는지 */
export interface AnswerProblem {
  reason: string;
  /** 어긋난 곳의 앞뒤 글. 없으면 빈 글 */
  near: string;
}

export interface AnswerRead {
  parsed: ParsedResponse;
  fixes: AnswerFix[];
  problem: AnswerProblem | null;
}

/** 본문을 얻지 못한 까닭. blocked: AI가 거절함 · truncated: 길이 한도에 걸려 잘림 · empty: 빈 답 · unreadable: 틀이 어긋남 */
export type AnswerFailure = 'blocked' | 'truncated' | 'empty' | 'unreadable';

class LooseError extends Error {
  readonly reason: string;
  readonly at: number;
  constructor(reason: string, at: number) {
    super(reason);
    this.reason = reason;
    this.at = at;
  }
}

type Role = 'key' | 'member' | 'item';

const MAX_DEPTH = 100;
/** 답 하나에서 { 를 몇 번까지 시작점으로 삼아 볼지 */
const MAX_TRIES = 200;
const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const VALUE_START = /["{[\-\dtfn]/;
/** 쉼표 뒤에 오는 것이 "이름": 처럼 보이는지 */
const KEY_AHEAD = /\s*"(?:[^"\\\n]|\\.){0,80}"\s*:/y;
/** 덩어리가 끝난 뒤에 남은 글에 "이름": 이 또 있는지 (답의 칸 이름은 모두 영어다) */
const LEFTOVER_KEY = /"[A-Za-z_][A-Za-z0-9_]{1,40}"\s*:/;
/** 답의 맨 바깥 칸 이름. 닫는 괄호가 하나 더 있을 때, 그 뒤에 이 이름들이 이어져야만 이어서 읽는다 */
const ANSWER_KEYS = ['mapping', 'titles', 'body', 'axiom_check', 'suggestions', 'meta'] as const;
/** 쉼표 뒤의 "이름": 에서 이름만 꺼낸다 */
const NEXT_KEY = /\s*"([A-Za-z_][A-Za-z0-9_]{0,40})"\s*:/y;
const ESCAPES: Record<string, string | undefined> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
const LITERALS: [string, unknown][] = [['true', true], ['false', false], ['null', null]];
const isSpace = (ch: string | undefined): boolean => ch !== undefined && /\s/.test(ch);

/**
 * start 자리의 { 부터 덩어리 하나를 느슨하게 읽는다. 읽지 못하면 LooseError 를 던진다.
 * 틀에 맞는 글은 JSON.parse 와 같은 값을 돌려준다.
 *
 * resumeKeys 를 주면, 덩어리가 닫힌 바로 뒤에 , "이름": 이 이어지고 그 이름이 resumeKeys 에 있을 때
 * 닫는 괄호를 하나 더 쓴 것으로 보고 이어지는 칸을 같은 덩어리에 읽어 넣는다 (fixes 에 brace 가 들어간다).
 * 틀에 맞는 글에는 덩어리가 닫힌 뒤에 쉼표와 이름이 올 수 없으니, 틀에 맞는 글을 읽는 결과는 바뀌지 않는다.
 */
export function readLoose(
  text: string,
  start = 0,
  resumeKeys: readonly string[] = [],
): { value: unknown; end: number; fixes: Set<AnswerFix> } {
  let i = start;
  let depth = 0;
  const fixes = new Set<AnswerFix>();

  function fail(reason: string, at = i): never {
    throw new LooseError(i >= text.length && at === i ? '답이 닫히지 않은 채 끝났어요' : reason, at);
  }
  const skip = (): void => {
    while (isSpace(text[i])) i += 1;
  };
  const after = (from: number): number => {
    let j = from;
    while (isSpace(text[j])) j += 1;
    return j;
  };
  const matchesAt = (pattern: RegExp, at: number): boolean => {
    pattern.lastIndex = at;
    return pattern.test(text);
  };

  /**
   * 글 안에서 만난 큰따옴표가 그 글을 닫는 것인지 본다.
   * 닫는 따옴표 뒤에는 틀의 다음 글자가 온다. 그렇지 않으면 글 안에 그냥 쓴 따옴표로 본다.
   */
  const closes = (role: Role, quote: number): boolean => {
    // 이름은 느슨하게 읽지 않는다. 이름까지 받아 주면 어긋난 곳을 지나쳐서 엉뚱하게 읽는다.
    if (role === 'key') return true;
    const j = after(quote + 1);
    const next = text[j];
    if (next === undefined) return true;
    if (role === 'member') {
      if (next === '}') return true;
      return next === ',' && (matchesAt(KEY_AHEAD, j + 1) || text[after(j + 1)] === '}');
    }
    if (next === ']') return true;
    if (next !== ',') return false;
    const value = text[after(j + 1)];
    return value !== undefined && (value === ']' || VALUE_START.test(value));
  };

  const readString = (role: Role): string => {
    const open = i;
    i += 1;
    let out = '';
    while (i < text.length) {
      const ch = text[i] as string;
      if (ch === '\\') {
        const code = text[i + 1];
        if (code === undefined) break;
        const plain = ESCAPES[code];
        if (plain !== undefined) {
          out += plain;
          i += 2;
        } else if (code === 'u' && /^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) {
          out += String.fromCharCode(parseInt(text.slice(i + 2, i + 6), 16));
          i += 6;
        } else {
          // 없는 이스케이프다. 역슬래시만 버리고 글자는 둔다.
          fixes.add('escape');
          out += code;
          i += 2;
        }
        continue;
      }
      if (ch === '"') {
        if (closes(role, i)) {
          i += 1;
          return out;
        }
        fixes.add('quote');
      } else if (ch < ' ') {
        fixes.add('newline');
      }
      out += ch;
      i += 1;
    }
    throw new LooseError('글이 닫히지 않은 채 끝났어요', open);
  };

  const readValue = (role: 'member' | 'item'): unknown => {
    skip();
    const ch = text[i];
    if (ch === '{') return readObject();
    if (ch === '[') return readArray();
    if (ch === '"') return readString(role);
    for (const [word, value] of LITERALS) {
      if (text.startsWith(word, i)) {
        i += word.length;
        return value;
      }
    }
    NUMBER.lastIndex = i;
    const number = NUMBER.exec(text);
    if (number) {
      i += number[0].length;
      return Number(number[0]);
    }
    return fail('값이 와야 할 자리에 다른 글자가 있어요');
  };

  /**
   * 첫 이름부터 닫는 중괄호까지 읽어 out 에 넣는다. 끝나면 i 는 닫는 중괄호 바로 뒤다.
   * noRepeat 이면 같은 이름이 두 번 나올 때 멈춘다 (남는 괄호 뒤를 이어 읽을 때 쓴다).
   */
  const readMembers = (out: Record<string, unknown>, noRepeat = false): void => {
    for (;;) {
      skip();
      if (text[i] !== '"') fail('이름이 와야 할 자리에 다른 글자가 있어요');
      const keyAt = i;
      const key = readString('key');
      // 글 안에 그냥 쓴 따옴표를 닫는 따옴표로 잘못 보면, 글 속의 말이 칸 이름처럼 읽혀서 진짜 칸과 이름이 겹친다.
      if (noRepeat && Object.hasOwn(out, key)) fail('글 안의 큰따옴표가 뒤섞여 있어서 어디까지가 본문인지 가리지 못했어요', keyAt);
      skip();
      if (text[i] !== ':') fail('이름 뒤에 쌍점(:)이 없어요');
      i += 1;
      const value = readValue('member');
      // "__proto__" 같은 이름도 보통 칸으로 넣는다 (JSON.parse 와 같게).
      Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });
      skip();
      if (text[i] === ',') {
        i += 1;
        skip();
        if (text[i] !== '}') continue;
        fixes.add('comma');
      }
      if (text[i] === '}') break;
      fail('쉼표나 닫는 괄호가 와야 할 자리에 다른 글자가 있어요');
    }
    i += 1;
  };

  const readObject = (): Record<string, unknown> => {
    depth += 1;
    if (depth > MAX_DEPTH) fail('괄호가 너무 깊어요');
    const out: Record<string, unknown> = {};
    i += 1;
    skip();
    if (text[i] === '}') i += 1;
    else readMembers(out);
    depth -= 1;
    return out;
  };

  /** 닫힌 덩어리 뒤에 , "이름": 이 이어지고, 그 이름이 아직 없는 맨 바깥 칸 이름이면 그 이름 앞자리를 돌려준다 */
  const strayBraceAt = (root: Record<string, unknown>): number | null => {
    const comma = after(i);
    if (text[comma] !== ',') return null;
    NEXT_KEY.lastIndex = comma + 1;
    const key = NEXT_KEY.exec(text)?.[1];
    if (key === undefined || !resumeKeys.includes(key) || Object.hasOwn(root, key)) return null;
    return comma + 1;
  };

  const readArray = (): unknown[] => {
    depth += 1;
    if (depth > MAX_DEPTH) fail('괄호가 너무 깊어요');
    const out: unknown[] = [];
    i += 1;
    skip();
    if (text[i] === ']') {
      i += 1;
      depth -= 1;
      return out;
    }
    for (;;) {
      out.push(readValue('item'));
      skip();
      if (text[i] === ',') {
        i += 1;
        skip();
        if (text[i] !== ']') continue;
        fixes.add('comma');
      }
      if (text[i] === ']') break;
      fail('쉼표나 닫는 괄호가 와야 할 자리에 다른 글자가 있어요');
    }
    i += 1;
    depth -= 1;
    return out;
  };

  if (text[i] !== '{') fail('중괄호({)로 시작하지 않아요');
  const value = readObject();
  // 닫는 괄호를 하나 더 써서 덩어리가 일찍 닫혔으면, 남는 괄호는 없던 것으로 치고 이어서 읽는다.
  for (let next = strayBraceAt(value); next !== null; next = strayBraceAt(value)) {
    fixes.add('brace');
    i = next;
    depth += 1;
    readMembers(value, true);
    depth -= 1;
  }
  return { value, end: i, fixes };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const hasBody = (v: unknown): v is Record<string, unknown> => isRecord(v) && typeof v.body === 'string' && v.body.trim().length > 0;

/** 어긋난 곳의 앞뒤 글을 한 줄로 */
function nearText(raw: string, at: number): string {
  const from = Math.max(0, at - 40);
  const to = Math.min(raw.length, at + 40);
  const cut = raw.slice(from, to).replace(/\s+/g, ' ').trim();
  return cut ? `${from > 0 ? '…' : ''}${cut}${to < raw.length ? '…' : ''}` : '';
}

type Found =
  | { ok: true; target: Record<string, unknown>; fixes: AnswerFix[] }
  | { ok: false; problem: AnswerProblem };

/** 답 안에서 본문(body)이 든 덩어리를 찾는다 */
function findAnswer(raw: string): Found {
  /** 가장 멀리까지 읽다가 막힌 곳. 그곳이 진짜 답에서 어긋난 자리일 가능성이 크다 */
  let stuck: { error: LooseError; progress: number } | null = null;
  let sawObject = false;
  let from = 0;
  for (let tries = 0; tries < MAX_TRIES; tries += 1) {
    const start = raw.indexOf('{', from);
    if (start < 0) break;
    try {
      const got = readLoose(raw, start, ANSWER_KEYS);
      sawObject = true;
      const direct = hasBody(got.value);
      const target = direct ? got.value : isRecord(got.value) ? Object.values(got.value).find(hasBody) : undefined;
      if (target && isRecord(target)) {
        // 덩어리가 끝났는데 뒤에 칸이 더 남아 있으면, 글 안에 그냥 쓴 따옴표를 닫는 따옴표로 잘못 본 것이다.
        // 본문이 중간에서 끊긴 채로 읽히지 않게, 이 덩어리는 버린다.
        if (LEFTOVER_KEY.test(raw.slice(got.end))) {
          throw new LooseError('글 안의 큰따옴표가 뒤섞여 있어서 어디까지가 본문인지 가리지 못했어요', got.end);
        }
        const fixes = [...got.fixes];
        if (!direct) fixes.push('wrapper');
        if (fixes.length === 0) {
          const around = (raw.slice(0, start) + raw.slice(got.end)).replace(/```(?:json)?/gi, '').trim();
          fixes.push(around ? 'outside' : 'other');
        }
        return { ok: true, target, fixes };
      }
      from = got.end;
    } catch (error) {
      if (!(error instanceof LooseError)) throw error;
      const progress = error.at - start;
      if (!stuck || progress > stuck.progress) stuck = { error, progress };
      from = start + 1;
    }
  }
  if (stuck && stuck.progress > 1) return { ok: false, problem: { reason: stuck.error.reason, near: nearText(raw, stuck.error.at) } };
  if (sawObject) return { ok: false, problem: { reason: '답에 본문(body) 칸이 없거나 비어 있어요', near: '' } };
  return { ok: false, problem: { reason: '답에 중괄호({ })로 묶인 부분이 없어요', near: nearText(raw, 0) } };
}

export function readAnswer(raw: string): AnswerRead {
  const strict = parse(raw);
  if (strict.body.trim()) return { parsed: strict, fixes: [], problem: null };
  if (!raw.trim()) return { parsed: strict, fixes: [], problem: null };
  const found = findAnswer(raw);
  if (!found.ok) return { parsed: strict, fixes: [], problem: found.problem };
  return { parsed: { ...parse(JSON.stringify(found.target)), raw }, fixes: found.fixes, problem: null };
}

/** 본문을 얻지 못했으면 그 까닭을, 얻었으면 null 을 돌려준다 */
export function failureOf(read: AnswerRead, stopReason: StopReason): AnswerFailure | null {
  if (read.parsed.body.trim()) return null;
  if (stopReason === 'blocked') return 'blocked';
  if (stopReason === 'length') return 'truncated';
  if (!read.parsed.raw.trim()) return 'empty';
  return 'unreadable';
}

/** 같은 요청을 다시 보내 볼 만한지. 거절당했거나 잘린 답은 다시 보내도 같은 결과가 나오기 쉽다 */
export const worthRetrying = (failure: AnswerFailure): boolean => failure === 'unreadable' || failure === 'empty';

const FIX_LABELS: Record<AnswerFix, string> = {
  newline: '글 안의 줄바꿈',
  quote: '글 안의 큰따옴표',
  comma: '남는 쉼표',
  escape: '잘못 쓴 역슬래시',
  brace: '하나 더 닫힌 괄호',
  outside: '답 앞뒤에 붙은 다른 글',
  wrapper: '한 겹 더 싸인 답',
  other: '그 밖의 틀',
};

/** 고쳐 읽었다는 안내. 고친 것이 없으면 빈 글 */
export function fixNote(fixes: AnswerFix[]): string {
  if (fixes.length === 0) return '';
  const labels = [...new Set(fixes)].map((f) => FIX_LABELS[f]).join(', ');
  return `AI의 답이 정해진 틀에서 조금 어긋나 있어서 고쳐서 읽었어요 (${labels}). 글자는 바꾸지 않았어요. 이상한 곳이 없는지 읽어 봐 주세요.`;
}

/** 본문을 얻지 못한 까닭을 화면에 보여 줄 말로 바꾼다 */
export function explainFailure(failure: AnswerFailure, problem: AnswerProblem | null): { summary: string; notes: string[] } {
  if (failure === 'blocked') {
    return {
      summary: 'AI가 답을 끝까지 쓰지 않고 멈췄어요. 글을 만들지 못했어요.',
      notes: [
        'AI가 이 요청에 답하기를 거절했거나, AI 회사의 안전 장치가 답을 막았을 때 이렇게 돼요.',
        '같은 요청을 다시 보내도 또 막히기 쉬워서 다시 시도하지 않았어요. 주제나 표현을 조금 바꾸거나, 설정에서 다른 AI를 골라 보세요.',
      ],
    };
  }
  if (failure === 'truncated') {
    return {
      summary: 'AI의 답이 길이 한도에 걸려 중간에 잘렸어요. 글을 읽어 내지 못했어요.',
      notes: ['같은 요청을 다시 보내도 또 잘리기 쉬워서 다시 시도하지 않았어요. 설정에서 더 큰 모델을 고르면 나아질 수 있어요.'],
    };
  }
  if (failure === 'empty') {
    return { summary: 'AI가 빈 답을 보냈어요. 다시 만들어 주세요.', notes: [] };
  }
  const notes: string[] = [];
  if (problem) {
    notes.push(`어긋난 까닭: ${problem.reason}`);
    if (problem.near) notes.push(`어긋난 곳의 앞뒤 글: ${problem.near}`);
  }
  return { summary: 'AI의 답이 정해진 틀에 맞지 않아 읽지 못했어요. 다시 만들어 주세요.', notes };
}
