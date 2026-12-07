// 글을 만들고, 통과 조건을 채우지 못하면 정해진 횟수만큼 다시 쓰게 한다.
// 웹의 web/lib/ontology/retry-loop.ts 를 옮긴 것이다. 다른 점은 아래와 같다.
//   - AI 호출을 밖에서 받는다 (확장은 내 키로 직접 부른다).
//   - 비용 계산이 없다. 토큰 수만 모은다.
//   - 프롬프트 뒤에 본문 서식 안내가 붙는다 (buildWritePrompt).
//   - 답을 읽지 못했을 때의 처리가 다르다 (아래 run 의 설명). buildFeedback 은 웹과 같다.
import { fill, glue, type PromptPack } from '../prompts/pack.ts';
import type { LLMResult, LLMUsage } from '../llm/client.ts';
import { validate, type AxiomFailedItem, type AxiomValidation } from './axiom-validator.ts';
import { buildWritePrompt } from './prompt-builder.ts';
import { failureOf, readAnswer, worthRetrying, type AnswerFailure, type AnswerFix, type AnswerProblem } from './read-answer.ts';
import type { ParsedResponse } from './response-parser.ts';
import { DEFAULT_OPTIONS, type BlogGenerationInput } from './types.ts';

export interface AttemptRecord {
  attempt: number;
  parsed: ParsedResponse;
  axiom: AxiomValidation;
  duration_ms: number;
  usage: LLMUsage;
  /** AI가 길이 한도에 걸려 답을 끝내지 못했는지 */
  truncated: boolean;
  /** 본문을 얻지 못한 까닭. 얻었으면 null */
  failure: AnswerFailure | null;
  /** 답의 틀이 어긋나서 고쳐 읽은 곳. 없으면 빈 목록 */
  fixes: AnswerFix[];
  /** 끝내 읽지 못했을 때, 어디가 어긋났는지 */
  problem: AnswerProblem | null;
}

/** 읽지 못한 답 때문에 처음부터 다시 만드는 횟수. AI는 같은 요청에도 매번 다르게 쓰니 한 번은 해 볼 만하다 */
const UNREADABLE_RETRIES = 1;

/** 본문이 있는 시도가 없는 시도보다 낫다. 둘 다 같으면 조건을 더 많이 채운 쪽이 낫다 */
function isBetter(a: AttemptRecord, b: AttemptRecord): boolean {
  const aHas = a.parsed.body.length > 0;
  const bHas = b.parsed.body.length > 0;
  if (aHas !== bHas) return aHas;
  return a.axiom.pass_rate > b.axiom.pass_rate;
}

export interface LoopResult {
  final: ParsedResponse;
  final_axiom: AxiomValidation;
  attempts: AttemptRecord[];
  final_attempt_number: number;
  /** 다 시도해도 통과 조건을 채우지 못했는지. 사람이 꼭 읽어 봐야 한다 */
  needs_human_review: boolean;
  total_duration_ms: number;
  model: string;
  usage: LLMUsage;
}

export interface LoopDeps {
  /** 프롬프트를 보내고 답을 받는다. attempt 는 1부터 */
  generate: (prompt: string, attempt: number) => Promise<LLMResult>;
  /** 시도가 하나 끝날 때마다 알려 준다 */
  onAttempt?: (record: AttemptRecord, willRetry: boolean) => void;
  now?: () => number;
}

/** 다시 쓰게 할 때 프롬프트 뒤에 붙이는 글 */
export function buildFeedback(
  pack: PromptPack,
  prevPrompt: string,
  failed: AxiomFailedItem[],
  parsed: ParsedResponse,
  bodyTooShort: boolean,
  minBodyChars: number,
): string {
  const parts: string[] = [glue(pack, 'feedback.head')];

  if (bodyTooShort) {
    parts.push(fill(glue(pack, 'feedback.too_short'), { current: parsed.body.length, min: minBodyChars }));
  }

  if (failed.length > 0) {
    parts.push(glue(pack, 'feedback.failed_head'));
    for (const f of failed) {
      parts.push(fill(glue(pack, 'feedback.failed_item'), { number: String(f.number), rule: f.rule }));
      if (f.evidence) parts.push(fill(glue(pack, 'feedback.failed_evidence'), { evidence: f.evidence }));
    }
    parts.push('');
  }

  parts.push(fill(glue(pack, 'feedback.tail'), { body: parsed.body.slice(0, 4000) }));
  return prevPrompt + parts.join('\n');
}

/**
 * 글을 만든다. 조건을 채우지 못하면 무엇이 모자란지 붙여서 다시 쓰게 한다 (웹과 같다).
 * 본문을 얻지 못했을 때는 웹과 다르게 한다.
 *   - 틀이 어긋난 답은 먼저 고쳐 읽는다 (readAnswer).
 *   - 그래도 못 읽으면 처음 프롬프트로 한 번만 다시 만든다. 본문이 없으니 붙일 말이 없다.
 *   - AI가 거절했거나 길이 한도에 걸려 잘린 답은 다시 보내지 않는다. 같은 결과가 나오기 쉽다.
 */
export async function run(pack: PromptPack, inp: BlogGenerationInput, deps: LoopDeps): Promise<LoopResult> {
  const options = { ...DEFAULT_OPTIONS, ...(inp.generation_options ?? {}) };
  const now = deps.now ?? Date.now;

  let prompt = buildWritePrompt(pack, inp);
  const attempts: AttemptRecord[] = [];
  const usage: LLMUsage = { input_tokens: 0, output_tokens: 0 };
  let totalMs = 0;
  let best: AttemptRecord | null = null;
  let model = '';
  let unreadableRetries = 0;

  for (let i = 1; i <= options.max_retries + 1; i++) {
    const start = now();
    const result = await deps.generate(prompt, i);
    const duration = now() - start;
    totalMs += duration;
    usage.input_tokens += result.usage.input_tokens;
    usage.output_tokens += result.usage.output_tokens;
    if (!model) model = result.model;

    const read = readAnswer(result.text);
    const parsed = read.parsed;
    const failure = failureOf(read, result.stopReason);
    const axiom = validate(parsed.axiom_check, inp.method_id);
    const record: AttemptRecord = {
      attempt: i,
      parsed,
      axiom,
      duration_ms: duration,
      usage: result.usage,
      truncated: result.stopReason === 'length',
      failure,
      fixes: read.fixes,
      problem: read.problem,
    };
    attempts.push(record);

    if (best === null || isBetter(record, best)) best = record;

    const bodyTooShort = parsed.body.length > 0 && parsed.body.length < options.min_body_char_count;
    const passed = axiom.pass_rate >= options.axiom_pass_threshold && axiom.valid_structure && !bodyTooShort;
    let willRetry = !passed && i <= options.max_retries;
    if (willRetry && failure) willRetry = worthRetrying(failure) && unreadableRetries < UNREADABLE_RETRIES;
    deps.onAttempt?.(record, willRetry);

    if (passed) {
      return {
        final: parsed,
        final_axiom: axiom,
        attempts,
        final_attempt_number: i,
        needs_human_review: false,
        total_duration_ms: totalMs,
        model,
        usage,
      };
    }

    if (!willRetry) break;
    if (failure) {
      unreadableRetries += 1;
      prompt = buildWritePrompt(pack, inp);
    } else {
      prompt = buildFeedback(pack, buildWritePrompt(pack, inp), axiom.failed_items, parsed, bodyTooShort, options.min_body_char_count);
    }
  }

  // 통과하지 못했다. 가장 나은 시도를 돌려주고, 사람이 읽어 보게 표시한다.
  const finalRecord = best as AttemptRecord;
  return {
    final: finalRecord.parsed,
    final_axiom: finalRecord.axiom,
    attempts,
    final_attempt_number: finalRecord.attempt,
    needs_human_review: true,
    total_duration_ms: totalMs,
    model,
    usage,
  };
}
