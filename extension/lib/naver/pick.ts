// 주제 한 줄에서 메인 키워드와 서브 키워드를 골라 준다 (쉬운 글쓰기에서 쓴다). 확장에만 있는 동작이다.
// 네이버 키워드 도구가 알려 주는 한 달 검색 수를 보고 고른다. 사람이 고르는 것보다 못할 수 있어서,
// 고른 것은 화면에 보여 주고 사람이 바꿀 수 있게 한다 (write-section.ts).
//
// 고르는 방법
//   1. 주제를 낱말로 나누고, 이웃한 낱말을 둘·셋씩 묶은 말을 만든다 ("소상공인 정책자금", "정책자금 신청" …).
//   2. 그 말들의 검색 수를 네이버에 묻는다.
//   3. 메인: 검색 수가 한 달 100번 이상인 말 가운데 가장 긴 묶음. 길이가 같으면 검색 수가 많은 것.
//      (낱말 하나짜리 큰 말보다, 주제에 딱 맞는 긴 말을 고른다. 큰 말은 새 글이 윗자리에 가기 어렵다.)
//      주제의 첫 낱말(무엇에 대한 글인지)이 들어 있는 묶음을 먼저 본다. "아이폰 16 배터리 교체 비용"에서
//      "배터리 교체 비용"을 고르면 자동차 배터리 글의 키워드가 따라오기 때문이다.
//      묶음 가운데 없으면 낱말 하나 중에서 고른다: "방법", "추천" 같은 흔한 말과 숫자는 빼고 가장 긴 낱말.
//   4. 서브: 메인으로 네이버에 한 번 더 물어 연관 키워드를 받고, 주제의 낱말이 들어 있는 것을 위에서부터 고른다.
//      모자라면 앞에서 받아 둔 다른 연관 키워드와, 주제에서 만든 다른 말(검색되는 것만)로 채운다.
// 진짜 네이버 검색 수로 주제 12개를 넣어 보고 정한 규칙이다 (2026-12-12). 주제가 다르면 어색하게 고를 수 있다.
// 이 파일의 규칙(값만 다루는 함수)은 tests/pick.test.ts 가 확인한다.
import type { KeywordRow } from './api.ts';

/** 한 달 검색 수가 이만큼은 돼야 메인 키워드로 삼는다 */
export const MIN_MAIN_VOLUME = 100;
/** 주제의 앞에서부터 이만큼의 낱말만 본다. 네이버에 묻는 횟수를 줄이려는 것이다 */
export const MAX_TOPIC_WORDS = 7;
export const MAX_AUTO_SUBS = 4;
/** 연관 키워드는 한 달에 이만큼은 검색돼야 서브 키워드로 삼는다. 관련이 먼 작은 말을 거른다 */
export const MIN_SUB_VOLUME = 50;
/** 네이버 키워드 도구는 한 번에 다섯 개까지 받는다 */
const HINTS_PER_CALL = 5;

/** 주제에 자주 붙지만, 그것만으로는 무엇에 대한 글인지 알 수 없는 말 */
const GENERIC_WORDS = new Set([
  '방법', '신청', '신청방법', '추천', '후기', '리뷰', '정리', '총정리', '비교', '가격', '비용', '꿀팁', '팁', '정보', '안내', '가이드',
  '순위', '종류', '뜻', '장점', '단점', '장단점', '이유', '차이', '차이점', '사용법', '하는법', '기준', '조건', '자격', '대상', '기간',
  '일정', '준비', '주의사항', '확인', '체크리스트', '최신', '완벽', '한눈에', '알아보기', '솔직', '내돈내산', '베스트', '인기', '모음',
  '소개', '설명', '이해', '쉽게', '빠르게', '완전', '필수', '기초', '입문', '초보', '실제', '진짜', '요약', '핵심', '총집합',
]);

/** 띄어쓰기와 영어 대소문자를 가리지 않고 견줄 때 쓰는 모양 */
export const keywordKey = (text: string): string => text.replace(/\s+/g, '').toLowerCase();

const isNumberLike = (word: string): boolean => /^[\d.,~\-]+[가-힣]{0,2}$/.test(word) && /\d/.test(word);
const isGeneric = (word: string): boolean => GENERIC_WORDS.has(word);

/** 주제를 낱말로 나눈다. 낱말 앞뒤의 문장 부호는 뗀다 */
export function topicWords(topic: string): string[] {
  const out: string[] = [];
  for (const raw of topic.split(/[\s,/|·]+/)) {
    const word = raw.replace(/^[^0-9A-Za-z가-힣]+|[^0-9A-Za-z가-힣]+$/g, '');
    if (word) out.push(word);
    if (out.length >= MAX_TOPIC_WORDS) break;
  }
  return out;
}

/** 무엇에 대한 글인지를 알려 주는 낱말: 흔한 말, 숫자, 한 글자는 뺀다 */
export function coreWords(words: string[]): string[] {
  return words.filter((word) => word.length >= 2 && !isGeneric(word) && !isNumberLike(word));
}

/** 주제에서 만든 말. words 는 이은 낱말, text 는 띄어 쓴 모양이다 */
export interface Phrase {
  words: string[];
  text: string;
}

/** 이웃한 낱말을 1~3개씩 묶은 말. 긴 것부터, 같은 길이는 앞에 나온 것부터 */
export function topicPhrases(words: string[], maxLength = 3): Phrase[] {
  const out: Phrase[] = [];
  const seen = new Set<string>();
  for (let length = Math.min(maxLength, words.length); length >= 1; length -= 1) {
    for (let start = 0; start + length <= words.length; start += 1) {
      const part = words.slice(start, start + length);
      const key = keywordKey(part.join(''));
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ words: part, text: part.join(' ') });
    }
  }
  return out;
}

/** 키워드 → 한 달 검색 수. 네이버가 "10 미만"이라고 한 것은 0 이다 */
export type Volumes = Map<string, number>;

export function noteVolumes(volumes: Volumes, rows: KeywordRow[]): void {
  for (const row of rows) volumes.set(keywordKey(row.keyword), row.total);
}

const volumeOf = (volumes: Volumes, phrase: Phrase): number => volumes.get(keywordKey(phrase.text)) ?? 0;

/** 메인 키워드를 고른다. 고를 것이 없으면 null (주제에 쓸 만한 낱말이 없을 때) */
export function pickMain(phrases: Phrase[], volumes: Volumes): Phrase | null {
  // 둘·셋을 묶은 말 가운데 검색 수가 충분한 것: 가장 긴 것, 그다음 검색 수가 많은 것.
  // 숫자로 시작하는 묶음("2026 소상공인")은 메인으로 삼지 않는다.
  const groups = phrases.filter(
    (phrase) => phrase.words.length >= 2 && !isNumberLike(phrase.words[0] ?? '') && coreWords(phrase.words).length > 0 && volumeOf(volumes, phrase) >= MIN_MAIN_VOLUME,
  );
  const longest = (list: Phrase[]): Phrase | null => {
    let top: Phrase | null = null;
    for (const phrase of list) {
      if (!top || phrase.words.length > top.words.length || (phrase.words.length === top.words.length && volumeOf(volumes, phrase) > volumeOf(volumes, top))) top = phrase;
    }
    return top;
  };
  // 주제의 첫 낱말(흔한 말과 숫자는 빼고)이 들어 있는 묶음을 먼저 본다.
  const head = coreWords(phrases.flatMap((phrase) => (phrase.words.length === 1 ? phrase.words : [])))[0];
  let best: Phrase | null = (head ? longest(groups.filter((phrase) => phrase.words.includes(head))) : null) ?? longest(groups);
  if (best) return best;

  // 낱말 하나 중에서: 흔한 말과 숫자를 빼고 가장 긴 낱말. 길이가 같으면 앞에 나온 것.
  const singles = phrases.filter((phrase) => phrase.words.length === 1 && coreWords(phrase.words).length === 1);
  for (const phrase of singles) {
    if (!best || phrase.text.length > best.text.length) best = phrase;
  }
  return best;
}

/**
 * 붙여 쓴 키워드를 주제의 낱말을 써서 띄어 쓴다. "개인사업자정책자금" → "개인사업자 정책자금".
 * 떼고 남는 것이 한 글자면 앞말에 붙여 둔다 ("신청서"를 "신청 서"로 만들지 않는다).
 */
export function respace(keyword: string, words: string[]): string {
  const compact = keyword.replace(/\s+/g, '');
  const known = [...new Set(words.filter((word) => word.length >= 2))].sort((a, b) => b.length - a.length);
  const lower = compact.toLowerCase();
  const parts: string[] = [];
  let rest = '';
  let at = 0;
  while (at < compact.length) {
    const hit = known.find((word) => lower.startsWith(word.toLowerCase(), at));
    if (!hit) {
      rest += compact[at];
      at += 1;
      continue;
    }
    if (rest) parts.push(rest);
    rest = '';
    parts.push(compact.slice(at, at + hit.length));
    at += hit.length;
  }
  if (rest) parts.push(rest);
  // 한 글자 조각은 앞말에 붙인다. 맨 앞의 한 글자는 뒷말에 붙인다.
  const joined: string[] = [];
  for (const part of parts) {
    if (part.length === 1 && joined.length > 0) joined[joined.length - 1] += part;
    else joined.push(part);
  }
  if (joined.length > 1 && (joined[0] ?? '').length === 1) joined.splice(0, 2, (joined[0] ?? '') + (joined[1] ?? ''));
  return joined.join(' ');
}

/** 띄어 쓴 결과에서 모르는 조각 둘이 붙어 있으면 띄어쓰기를 믿기 어렵다 ("고혈압 에좋은 음식") */
function looseSpacing(spaced: string, words: string[]): boolean {
  const known = new Set(words.map((word) => word.toLowerCase()));
  const chunks = spaced.split(' ').map((chunk) => known.has(chunk.toLowerCase()));
  return chunks.some((isKnown, index) => index > 0 && !isKnown && !chunks[index - 1]);
}

/**
 * 서브 키워드를 고른다.
 * related: 메인 키워드로 네이버에 물어 받은 연관 키워드 (네이버가 준 차례 = 관련이 깊은 순서).
 * extra:   주제의 다른 말을 물었을 때 함께 받은 연관 키워드. 여러 말의 것이 섞여 있어서,
 *          메인의 첫 낱말이 들어 있는 것만 쓴다 ("아이폰 16 배터리" 글에 "자동차 배터리 교체"가 끼지 않게).
 */
export function pickSubs(main: Phrase, phrases: Phrase[], words: string[], related: KeywordRow[], volumes: Volumes, extra: KeywordRow[] = []): string[] {
  const mainKey = keywordKey(main.text);
  const topicCore = coreWords(words).map((word) => word.toLowerCase());
  const mainCore = coreWords(main.words);
  // 주제의 낱말 둘이 들어 있는 말을 먼저 고른다. "맛집" 하나만 같은 "내 근처 맛집", "아이폰" 하나만 같은 "아이폰 사전예약"을 피한다.
  // 그렇게 골라서 둘이 안 되면, 낱말 하나만 같은 말로 채운다.
  const strict = Math.max(1, Math.min(2, mainCore.length));
  const out: string[] = [];
  const taken = new Set<string>([mainKey]);
  const add = (text: string): void => {
    const key = keywordKey(text);
    if (!key || taken.has(key) || out.length >= MAX_AUTO_SUBS) return;
    taken.add(key);
    out.push(text);
  };

  // 1. 연관 키워드 가운데 주제의 낱말이 들어 있는 것.
  const topicNumbers = new Set(words.join(' ').match(/\d+/g) ?? []);
  const anchor = (mainCore[0] ?? '').toLowerCase();
  const fit = (row: KeywordRow, needAnchor: boolean, need: number): string | null => {
    const key = keywordKey(row.keyword);
    // 거의 검색되지 않는 말, 메인 안에 통째로 들어 있는 말(따로 적을 까닭이 없다)은 뺀다.
    if (row.total < MIN_SUB_VOLUME || mainKey.includes(key)) return null;
    // 주제에 없는 숫자가 든 말은 뺀다 ("3박4일" 글에 "2박3일 코스").
    if ((key.match(/\d+/g) ?? []).some((n) => !topicNumbers.has(n))) return null;
    if (topicCore.filter((word) => key.includes(word)).length < need) return null;
    if (needAnchor && anchor && !key.includes(anchor)) return null;
    const spaced = respace(row.keyword, words);
    return looseSpacing(spaced, words) ? null : spaced;
  };
  for (const need of strict > 1 ? [strict, 1] : [1]) {
    if (need < strict && out.length >= 2) break;
    for (const [rows, needAnchor] of [[related, false], [extra, true]] as const) {
      for (const row of rows) {
        // 낱말 하나만 같은 말은 두 개가 될 때까지만 채운다.
        if (out.length >= (need < strict ? 2 : MAX_AUTO_SUBS - 1)) break;
        const text = fit(row, needAnchor, need);
        if (text) add(text);
      }
    }
  }

  // 2. 주제에서 만든 다른 묶음 가운데 실제로 검색되는 것. ("다이슨 에어랩 솔직"처럼 잘린 말은 검색 수가 없어서 빠진다.)
  const others = phrases.filter((phrase) => keywordKey(phrase.text) !== mainKey && !mainKey.includes(keywordKey(phrase.text)));
  for (const phrase of others) {
    if (phrase.words.length < 2 || isNumberLike(phrase.words[0] ?? '') || coreWords(phrase.words).length === 0) continue;
    if (volumeOf(volumes, phrase) > 0) add(phrase.text);
  }

  // 3. 그래도 하나도 없으면 주제의 다른 낱말, 그다음 메인 안의 낱말, 끝으로 메인 그대로.
  //    웹과 같은 글쓰기 규칙(checkInput)은 서브 키워드가 하나는 있어야 글을 만든다.
  if (out.length === 0) for (const word of coreWords(words)) if (!mainKey.includes(word.toLowerCase())) add(word);
  if (out.length === 0) for (const word of coreWords(words)) add(word);
  if (out.length === 0) out.push(main.text);
  return out;
}

export interface AutoKeywords {
  main: string;
  /** 메인 키워드의 한 달 검색 수. 네이버가 알려 주지 않았으면 null */
  mainVolume: number | null;
  subs: string[];
}

/** 네이버 키워드 도구에 묻는 함수. 붙여 쓴 키워드를 다섯 개까지 받는다 (lib/naver/api.ts 의 keywordTool) */
export type KeywordLookup = (hints: string[]) => Promise<KeywordRow[]>;

/**
 * 주제에서 메인 키워드와 서브 키워드를 고른다. 네이버에 2~5번 묻는다 (돈이 들지 않는다).
 * 주제에 쓸 낱말이 없으면 null 을 돌려준다.
 */
export async function autoKeywords(topic: string, lookup: KeywordLookup): Promise<AutoKeywords | null> {
  const words = topicWords(topic);
  if (words.length === 0) return null;
  const phrases = topicPhrases(words);
  const volumes: Volumes = new Map();
  const known = new Set<string>();
  /** 주제의 말들을 물었을 때 함께 받은 연관 키워드 (여러 말의 것이 섞여 있다) */
  const seen: KeywordRow[] = [];

  const hints = phrases.map((phrase) => phrase.words.join(''));
  for (let at = 0; at < hints.length; at += HINTS_PER_CALL) {
    const rows = await lookup(hints.slice(at, at + HINTS_PER_CALL));
    noteVolumes(volumes, rows);
    for (const row of rows) known.add(keywordKey(row.keyword));
    seen.push(...rows);
  }

  const main = pickMain(phrases, volumes);
  if (!main) return null;
  // 메인 하나만 물어야 그 말과 관련이 깊은 순서로 받는다 (여럿을 물으면 섞여서 온다).
  const related = await lookup([main.words.join('')]);
  noteVolumes(volumes, related);
  const mainKey = keywordKey(main.text);
  return {
    main: main.text,
    mainVolume: known.has(mainKey) || related.some((row) => keywordKey(row.keyword) === mainKey) ? (volumes.get(mainKey) ?? 0) : null,
    subs: pickSubs(main, phrases, words, related, volumes, seen),
  };
}

/**
 * 네이버에 묻지 못할 때 주제의 낱말만으로 고른다 (네이버 키가 없거나, 네이버가 답하지 않을 때).
 * 메인: 뜻 있는 첫 낱말부터 그다음 뜻 있는 낱말까지 (사이에 낀 숫자도 같이 둔다).
 * 서브: 메인의 끝 낱말부터 주제의 끝까지. 없으면 메인 그대로.
 */
export function wordKeywords(topic: string): AutoKeywords | null {
  const words = topicWords(topic);
  if (words.length === 0) return null;
  const core = coreWords(words);
  const first = core[0];
  if (!first) {
    const all = words.join(' ');
    return { main: all, mainVolume: null, subs: [all] };
  }
  const start = words.indexOf(first);
  const second = core[1] ? words.indexOf(core[1], start + 1) : -1;
  const end = second >= 0 && second - start <= 2 ? second : start;
  const main = words.slice(start, end + 1).join(' ');
  const tail = words.slice(end).join(' ');
  const subs = end < words.length - 1 && keywordKey(tail) !== keywordKey(main) ? [tail] : [];
  if (subs.length === 0) for (const word of core) if (keywordKey(word) !== keywordKey(main) && subs.length < 1) subs.push(word);
  if (subs.length === 0) subs.push(main);
  return { main, mainVolume: null, subs };
}
