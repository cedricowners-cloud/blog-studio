import { llmChat, resolveMaxTokens, type ChatMessage, type LLMUsage } from '../../lib/llm/client';
import type { PromptPack } from '../../lib/prompts/pack';
import type { ChatFn } from '../../lib/seo/engine';
import { addUsage, loadVoice, type ReadyAi } from '../../lib/store';
import { needsAnalysis, titlesOf } from '../../lib/voice/library';
import { h, num, seconds } from './dom';
import { analyzeVoice, checkNewPosts } from './voice-actions';

// SEO 8단계에서 AI를 부르는 일. SEO 화면(seo-section.ts)과 주제 화면(write-section.ts)이 같이 쓴다.
// 두 화면이 같은 값(길이 한도, 온도)으로 부르고, 받는 동안 같은 모양으로 진행 상황을 알려 주게 한다.

/** 웹에서 쓰던 값. 모델의 한도를 모를 때 쓴다 */
const WEB_MAX_TOKENS = 8192;
const WANTED_MAX_TOKENS = 16000;

export interface SeoChatDeps {
  /** 지금 쓸 AI. 없으면 null */
  ai: () => ReadyAi | null;
  /** [멈추기]를 누르면 꺼지는 신호 */
  signal: () => AbortSignal | undefined;
  /** 받는 동안 1초마다 진행 상황을 알린다 */
  say: (text: string) => void;
  /** 진행 상황 앞에 붙일 말 (몇 단계인지) */
  phase?: () => string;
}

export interface SeoChat {
  chat: ChatFn;
  /** 직전 답이 길이 한도에 걸려 잘렸는지 */
  truncated(): boolean;
  /** 잘렸다는 표시를 지운다. 새 일을 시작할 때 부른다 */
  reset(): void;
  /** 지금까지 AI를 부른 수 */
  calls(): number;
  /** 지금까지 쓴 토큰 */
  usage(): LLMUsage;
}

export function createSeoChat(deps: SeoChatDeps): SeoChat {
  let truncated = false;
  let calls = 0;
  const used: LLMUsage = { input_tokens: 0, output_tokens: 0 };

  const chat: ChatFn = async (messages: ChatMessage[]) => {
    const ai = deps.ai();
    if (!ai) throw new Error('AI 키가 없어요. 설정에서 키를 넣고 [확인]을 눌러 주세요.');
    const startedAt = Date.now();
    let chars = 0;
    let waiting = '';
    const draw = () => {
      const phase = deps.phase?.() ?? '';
      deps.say(`${phase ? phase + ' · ' : ''}${waiting || (chars > 0 ? `받은 글 ${num(chars)}자` : 'AI가 생각하는 중')} · ${seconds(Date.now() - startedAt)} · 받는 동안 이 창을 닫지 마세요`);
    };
    const ticker = setInterval(draw, 1000);
    draw();
    try {
      const result = await llmChat(messages, {
        provider: ai.provider,
        model: ai.model,
        apiKey: ai.key,
        temperature: 0.7,
        maxTokens: resolveMaxTokens(WANTED_MAX_TOKENS, WEB_MAX_TOKENS, ai.modelInfo),
        signal: deps.signal(),
        onProgress: (count) => {
          chars = count;
          waiting = '';
        },
        onRetry: (waitMs, why) => {
          waiting = `${why} · ${seconds(waitMs)} 뒤에 다시 시도`;
        },
      });
      await addUsage(ai.provider, result.usage);
      calls += 1;
      used.input_tokens += result.usage.input_tokens;
      used.output_tokens += result.usage.output_tokens;
      if (!result.text.trim()) {
        throw new Error(result.stopReason === 'blocked' ? 'AI가 이 요청에 답하지 않았어요.' : 'AI가 빈 답을 보냈어요. 다시 해 주세요.');
      }
      truncated = result.stopReason === 'length';
      return result.text;
    } finally {
      clearInterval(ticker);
    }
  };

  return {
    chat,
    truncated: () => truncated,
    reset: () => {
      truncated = false;
    },
    calls: () => calls,
    usage: () => ({ ...used }),
  };
}

export interface PreparedVoice {
  /** 내 글에서 배운 말투. 없으면 빈 글 */
  voice_card: string;
  /** 내가 이미 쓴 글의 제목 */
  past_titles: string[];
  /** 하면서 생긴 알릴 말 */
  notes: string[];
}

/**
 * "내 말투로 쓰기"를 골랐을 때, 글을 쓰기 전에 말투를 준비한다.
 * 새로 올린 내 글이 있는지 확인하고 (자동 확인을 켜 두었을 때), 말투 정리가 낡았으면 AI로 다시 정리한다.
 */
export async function prepareVoice(
  pack: PromptPack,
  ai: () => ReadyAi | null,
  signal: AbortSignal,
  say: (text: string) => void,
): Promise<PreparedVoice> {
  const notes: string[] = [];
  say('내 글을 확인하는 중이에요…');
  let voice = await loadVoice();
  if (voice.auto_check && voice.blog_id) {
    const checked = await checkNewPosts();
    if (checked.note) notes.push(checked.note);
    voice = await loadVoice();
  }
  if (needsAnalysis(voice)) {
    const chosen = ai();
    if (!chosen) throw new Error('AI 키가 없어요. 설정에서 키를 넣고 [확인]을 눌러 주세요.');
    const startedAt = Date.now();
    const count = voice.posts.length;
    const ticker = setInterval(() => say(`내 글 ${count}편에서 말투를 정리하는 중 · ${seconds(Date.now() - startedAt)}`), 1000);
    try {
      voice = await analyzeVoice(pack, chosen, { signal });
    } finally {
      clearInterval(ticker);
    }
    notes.push('내 글에서 말투를 새로 정리했어요.');
  }
  return { voice_card: voice.card?.text ?? '', past_titles: titlesOf(voice), notes };
}

// ───────── AI가 중간에 묻는 것에 미리 해 두는 답 ─────────

/** 칸을 누르면 고를 수 있게 보여 주는 보기 */
export const SEO_ANSWER_CHOICES = {
  purposes: ['검색한 사람의 궁금증을 풀어 주고 싶어요', '브랜드를 알리고 싶어요', '상담 문의를 받고 싶어요', '서비스 가입이나 구매로 이어지게 하고 싶어요', '내 다른 글도 읽게 하고 싶어요'],
  tones: ['정보를 차분하게 전하는 말투', '친절하게 설명하는 말투', '실무 경험을 담은 말투', '내 말투 그대로'],
  ctas: ['상담 신청하기', '서비스 안내 보기', '다른 글 읽기', '자료 받기'],
} as const;

/** 아무것도 적지 않았을 때 쓰는 답. 주제 화면에서는 주제만 적어도 글이 나와야 한다 */
export const SEO_ANSWER_DEFAULTS = {
  purpose: SEO_ANSWER_CHOICES.purposes[0],
  tone: SEO_ANSWER_CHOICES.tones[1],
  cta: SEO_ANSWER_CHOICES.ctas[2],
} as const;

/** 보기 목록(datalist)을 만든다. 한 문서 안에서 id 가 겹치지 않게 앞말을 붙인다 */
export function answerChoiceLists(prefix: string): { purposes: string; tones: string; ctas: string; elements: HTMLElement[] } {
  const ids = { purposes: `${prefix}-purposes`, tones: `${prefix}-tones`, ctas: `${prefix}-ctas` };
  const list = (id: string, items: readonly string[]) => h('datalist', { id }, ...items.map((item) => h('option', { value: item })));
  return {
    ...ids,
    elements: [list(ids.purposes, SEO_ANSWER_CHOICES.purposes), list(ids.tones, SEO_ANSWER_CHOICES.tones), list(ids.ctas, SEO_ANSWER_CHOICES.ctas)],
  };
}

// ───────── 지금 돌리고 있는 글 ─────────

/** 주제 화면이 돌리고 있는 SEO 글. SEO 화면이 같은 글을 동시에 건드리지 않게 한다 (두 화면은 한 문서 안에 있다) */
let busyRun: string | null = null;

export const claimSeoRun = (id: string | null): void => {
  busyRun = id;
};

export const busySeoRunId = (): string | null => busyRun;
