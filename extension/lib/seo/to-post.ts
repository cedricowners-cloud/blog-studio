// SEO 8단계의 결과를 "만든 글"(제목 + 본문)로 바꾼다. 확장에만 있는 기능이다 (웹에는 없다).
//
// 주제 화면에서 SEO 8단계로 글을 만들면, 끝난 뒤에 글 화면에 제목과 본문을 보여 줘야 한다.
// 그런데 묶음에는 "어느 단계의 결과가 본문인지"가 적혀 있지 않고, AI의 답은 마크다운 모양이다.
// 그래서 여기서 두 가지를 정한다.
//   1. 본문 단계: 제목을 낸 단계가 받아 본 글이 본문이다. 제목 단계는 "앞 단계의 초안"을 받아서 제목을 짓기 때문이다.
//   2. 모양 맞추기: 마크다운의 소제목·사진 제안·인용을 넣기 단계가 아는 표시로 바꾼다 ([h2], [IMG: …], [quote]).
// 글자는 되도록 그대로 둔다. 바꾸는 것은 표시뿐이다.
import type { PackSeoStep, PromptPack } from '../prompts/pack.ts';
import { extractTitles, getStepsForPlatform, stepsOf, titleCandidates, type SeoRun } from './engine.ts';

export interface SeoMarkup {
  /** 넣기 단계가 아는 표시로 바꾼 본문 */
  body: string;
  /** 본문 맨 위에 큰 제목(# …)이 있었으면 그 글. 본문에서는 뺐다 */
  heading: string | null;
  /** 사진 제안을 사진 자리로 바꾼 수 */
  slots: number;
}

/** 줄 앞뒤의 꾸밈 표시를 떼어 낸 글. 줄이 무엇인지 알아볼 때만 쓴다 */
const plain = (line: string): string =>
  line
    .trim()
    .replace(/^#{1,6}\s+/, '')
    .replace(/^[-*+•·]\s+/, '')
    .replace(/\*\*|__|`/g, '')
    .trim();

/** "[수정된 최종 초안]" 같은 머리말 줄. 글이 아니라 AI가 붙인 이름표다 */
const isLabelLine = (line: string): boolean => /^\[[^\]\n]*초안[^\]\n]*\]$/.test(plain(line));

/** "[이미지 제안]" 줄. 뒤에 글이 붙어 있으면 그 글을 돌려준다. 아니면 null */
function imageHead(line: string): string | null {
  // 앞에 붙은 그림 글자(이모지)나 부호는 떼고 본다.
  const text = plain(line).replace(/^[^[\w가-힣]+/, '');
  const found = /^(?:\[\s*)?이미지\s*제안\s*\d*\s*(?:\]\s*)?[:：]?\s*(.*)$/.exec(text);
  if (!found) return null;
  const rest = (found[1] ?? '').trim();
  // "이미지 제안은 아래와 같습니다" 같은 문장은 머리말이 아니다.
  if (!text.startsWith('[') && rest && !/[:：]/.test(rest)) return null;
  return rest;
}

/** 목록의 한 항목으로 적힌 줄인지 */
const isListItem = (line: string): boolean => /^(?:[-*+•·]|\d{1,2}[.)])\s+/.test(line.trim());

/** 사진 제안의 한 줄 ("- 유형: 비교표"). 이름과 값을 돌려준다 */
function imageField(line: string): { key: 'place' | 'kind' | 'why' | 'alt' | 'etc'; value: string } | null {
  const found = /^([^:：]{1,24})[:：]\s*(.*)$/.exec(plain(line));
  if (!found) return null;
  const name = (found[1] ?? '').replace(/\s+/g, '').toLowerCase();
  const value = (found[2] ?? '').trim();
  if (/alt|대체/.test(name)) return { key: 'alt', value };
  if (name.includes('위치')) return { key: 'place', value };
  if (name.includes('유형') || name.includes('종류')) return { key: 'kind', value };
  if (name.includes('목적')) return { key: 'why', value };
  return { key: 'etc', value };
}

/** 사진 자리의 설명에 쓸 수 없는 글자를 뺀다 (자리는 한 줄이고, 대괄호로 끝난다) */
const slotText = (text: string): string =>
  text
    .replace(/[[\]]/g, ' ')
    .replace(/^["'“”‘’(]+|["'“”‘’)]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
    .trim();

/** 문장 안의 마크다운 링크를 "글 (주소)"로 바꾼다. 네이버에는 글자로 들어가기 때문이다 */
const plainLinks = (line: string): string => line.replace(/!?\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1 ($2)');

/**
 * SEO 단계의 결과(마크다운)를 넣기 단계가 아는 본문으로 바꾼다.
 *   - 맨 위의 큰 제목(# …)은 본문에서 빼고 따로 돌려준다. 그 뒤에 나온 # 과 ## 는 소제목, ### 부터는 작은 소제목이 된다.
 *   - "[이미지 제안]" 묶음은 사진 자리 한 줄이 된다: [IMG: 그림1 - 유형 · 설명]
 *   - 한 줄짜리 인용(> …)은 인용구가 된다. 여러 줄이면 > 표시만 뗀다.
 *   - 목록의 * + • 는 - 로 맞추고, 링크는 "글 (주소)"로 푼다.
 *   - AI가 붙인 이름표 줄과 코드 울타리(```)는 뺀다. 빈 줄이 여러 개 이어지면 하나로 줄인다.
 */
export function seoToMarkup(output: string): SeoMarkup {
  const source = output
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((line) => !/^\s*```[\w-]*\s*$/.test(line))
    .map((raw) => {
      const quoted = /^\s*>/.test(raw);
      return { text: quoted ? raw.replace(/^\s*(?:>\s?)+/, '') : raw, quoted };
    });

  const out: string[] = [];
  let heading: string | null = null;
  let slots = 0;
  /** 본문에 글을 한 줄이라도 적었는지. 맨 위의 큰 제목을 알아보는 데 쓴다 */
  let started = false;
  const push = (line: string) => {
    if (line.trim() === '' && (out.length === 0 || (out[out.length - 1] ?? '').trim() === '')) return;
    out.push(line);
  };

  for (let i = 0; i < source.length; i += 1) {
    const { text, quoted } = source[i] as { text: string; quoted: boolean };
    const line = text.trim();
    if (!line) {
      push('');
      continue;
    }
    if (isLabelLine(line)) continue;

    // 사진 제안 묶음 → 사진 자리 한 줄
    const head = imageHead(line);
    if (head !== null) {
      const fields: Partial<Record<'place' | 'kind' | 'why' | 'alt' | 'etc', string>> = {};
      /** 제안의 한 줄이면 적어 두고 true. 이름 모를 줄은 목록의 항목일 때만 받는다 (그 뒤의 본문을 삼키지 않게) */
      const take = (candidate: string, loose: boolean): boolean => {
        const field = imageField(candidate);
        if (!field || !field.value || (field.key === 'etc' && !loose)) return false;
        fields[field.key] ??= field.value;
        return true;
      };
      if (head && !take(head, true)) fields.etc = head;
      let j = i + 1;
      while (j < source.length) {
        const next = (source[j] as { text: string }).text.trim();
        if (!next || !take(next, isListItem(next))) break;
        j += 1;
      }
      i = j - 1;
      slots += 1;
      const description = slotText([fields.kind, fields.alt ?? fields.why ?? fields.etc].filter(Boolean).join(' · '));
      push('');
      push(`[IMG: 그림${slots}${description ? ` - ${description}` : ''}]`);
      push('');
      started = true;
      continue;
    }

    // 소제목
    const mark = /^(#{1,6})\s+(.*)$/.exec(line);
    if (mark) {
      const level = (mark[1] ?? '').length;
      const title = (mark[2] ?? '')
        .replace(/\s+#+\s*$/, '')
        .replace(/\*\*|__/g, '')
        .replace(/^H[1-6]\s*[:：.)-]\s*/i, '')
        .trim();
      if (!title) continue;
      if (level === 1 && !started && heading === null) {
        heading = title;
        continue;
      }
      push(level <= 2 ? `[h2]${title}[/h2]` : `[h3]${title}[/h3]`);
      started = true;
      continue;
    }

    let body = plainLinks(line).replace(/^[*+•]\s+/, '- ');
    // 한 줄짜리 인용만 인용구로 만든다. 여러 줄이면 한 줄씩 인용구가 되어 조각나기 때문이다.
    const alone = quoted && !source[i - 1]?.quoted && !source[i + 1]?.quoted;
    if (alone && !/^(?:[-•]|\d{1,2}[.)])\s/.test(body) && !/^\|.*\|$/.test(body)) body = `[quote]${body}[/quote]`;
    push(body);
    started = true;
  }

  while (out.length > 0 && (out[out.length - 1] ?? '').trim() === '') out.pop();
  return { body: out.join('\n'), heading, slots };
}

/**
 * 본문이 든 단계. 묶음에는 표시가 없어서 단계들의 이어짐을 보고 찾는다.
 *   1. 제목을 낸 단계가 앞 단계의 글을 받아 쓴 단계면, 그 앞 단계가 본문이다.
 *   2. 제목을 읽지 못했으면, 앞 단계의 글을 받아 쓰는 마지막 단계(덤 단계는 빼고)의 앞 단계를 본문으로 본다.
 * 그 단계에 결과가 없으면 null.
 */
export function bodyStepOf(pack: PromptPack, run: SeoRun): PackSeoStep | null {
  const steps = stepsOf(pack, run);
  const outputOf = (step: PackSeoStep | undefined): string => (step ? (run.results[step.id]?.final_output ?? '') : '');
  /** 이 단계가 받아 쓰는 앞 단계 */
  const feeder = (index: number): PackSeoStep | undefined => (index > 0 && steps[index]?.needs_prev_output ? steps[index - 1] : undefined);

  let found: PackSeoStep | undefined;
  for (let index = steps.length - 1; index > 0 && !found; index -= 1) {
    if (extractTitles(outputOf(steps[index])).length > 0) found = feeder(index);
  }
  for (let index = steps.length - 1; index > 0 && !found; index -= 1) {
    if (!steps[index]?.optional) found = feeder(index);
  }
  return found && outputOf(found).trim() ? found : null;
}

export interface SeoPost {
  /** 고를 수 있는 제목. 제목 단계의 것이 먼저고, 없으면 본문 맨 위의 큰 제목 */
  titles: string[];
  body: string;
  /** 사진 제안을 사진 자리로 바꾼 수 */
  slots: number;
  /** 본문을 가져온 단계 */
  body_step_id: number;
}

/** 끝낸(또는 본문 단계까지 한) SEO 글에서 제목과 본문을 꺼낸다. 본문 단계의 결과가 없으면 null */
export function seoPost(pack: PromptPack, run: SeoRun): SeoPost | null {
  const step = bodyStepOf(pack, run);
  if (!step) return null;
  const markup = seoToMarkup(run.results[step.id]?.final_output ?? '');
  if (!markup.body.trim()) return null;
  const titles = [...titleCandidates(pack, run)];
  if (run.selected_title && !titles.includes(run.selected_title)) titles.unshift(run.selected_title);
  if (titles.length === 0 && markup.heading) titles.push(markup.heading);
  return { titles, body: markup.body, slots: markup.slots, body_step_id: step.id };
}

/** 한 번에 끝까지 돌릴 때 AI를 부르는 수: 단계마다 한 번, AI가 되묻는 단계는 한 번 더 */
export function autoCallCount(pack: PromptPack, run: Pick<SeoRun, 'platform' | 'include_optional'>): number {
  const steps = getStepsForPlatform(pack, run.platform, run.include_optional);
  return steps.length + steps.filter((step) => step.has_user_turn && !!pack.seo.auto_replies[String(step.id)]).length;
}
