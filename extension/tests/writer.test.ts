// 글 만들기의 흐름(만들기 → 검사 → 다시 쓰기)과 SEO 8단계의 진행을 가짜 AI로 시험한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChatMessage, LLMResult } from '../lib/llm/client.ts';
import { parseMarkup } from '../lib/blocks/parse-markup.ts';
import { fill, validatePack, type PromptPack } from '../lib/prompts/pack.ts';
import {
  advance,
  createRun,
  extractTitles,
  initialMessageFor,
  pasteResult,
  resetStep,
  resultOf,
  selectTitle,
  sendMessage,
  startStep,
  stepsOf,
} from '../lib/seo/engine.ts';
import { buildFullPrompt, buildWritePrompt, hasBodyFormat } from '../lib/writer/prompt-builder.ts';
import { run } from '../lib/writer/retry-loop.ts';
import type { BlogGenerationInput } from '../lib/writer/types.ts';
import { buildPack } from '../scripts/build-prompt-pack.ts';

const pack = await buildPack();

const input: BlogGenerationInput = {
  method_id: 1,
  topic: '가업 승계 준비',
  main_keyword: '가업 승계',
  sub_keywords: ['증여세', '상속세'],
};

const answer = (bodyLength: number, failedNumbers: number[] = []): string =>
  JSON.stringify({
    mapping: {},
    titles: [{ rank: 1, title: '가업 승계 준비 순서' }],
    body: '글'.repeat(bodyLength),
    axiom_check: {
      items: Array.from({ length: 15 }, (_, i) => ({
        number: i + 1,
        rule: `규칙 ${i + 1}`,
        passed: !failedNumbers.includes(i + 1),
        evidence: failedNumbers.includes(i + 1) ? '근거가 모자람' : '있음',
      })),
    },
    suggestions: {},
    meta: {},
  });

const reply = (text: string, stopReason: LLMResult['stopReason'] = 'end'): LLMResult => ({
  text,
  usage: { input_tokens: 100, output_tokens: 200 },
  model: 'fake-model',
  stopReason,
});

test('묶음: 만든 묶음은 형식에 맞고, 틀린 파일은 걸러 낸다', () => {
  assert.equal(validatePack(JSON.parse(JSON.stringify(pack))).ok, true);
  assert.equal(validatePack(null).ok, false);
  assert.equal(validatePack({ format: 99 }).ok, false);
  const broken = JSON.parse(JSON.stringify(pack));
  delete broken.glue.output_format;
  broken.seo.steps = [];
  const check = validatePack(broken);
  assert.equal(check.ok, false);
  if (!check.ok) assert.equal(check.errors.length, 2);
});

test('묶음: 자리 채우기는 값 안의 {{ }} 를 다시 바꾸지 않는다', () => {
  assert.equal(fill('{{a}} / {{b}} / {{없는것}}', { a: '{{b}}', b: '$& $1' }), '{{b}} / $& $1 / {{없는것}}');
});

/** 본문 서식 안내가 없는 예전 묶음 */
const oldPack = (): PromptPack => {
  const copy = JSON.parse(JSON.stringify(pack)) as PromptPack;
  delete (copy.glue as Record<string, string>)['format.body'];
  return copy;
};

test('본문 서식 안내: 웹과 같은 프롬프트 뒤에 붙는다. 예전 묶음에서는 붙지 않는다', () => {
  const guide = (pack.glue as Record<string, string>)['format.body'] as string;
  assert.ok(guide.length > 0);
  assert.equal(hasBodyFormat(pack), true);
  assert.equal(buildWritePrompt(pack, input), `${buildFullPrompt(pack, input)}\n\n${guide}`);

  const old = oldPack();
  assert.equal(validatePack(JSON.parse(JSON.stringify(old))).ok, true);
  assert.equal(hasBodyFormat(old), false);
  assert.equal(buildWritePrompt(old, input), buildFullPrompt(old, input));
});

test('본문 서식 안내: 안내에 적은 표시는 채우기가 모두 알아본다', () => {
  const guide = (pack.glue as Record<string, string>)['format.body'] as string;
  // 안내에 나오는 대괄호 표시의 이름들
  const names = [...new Set([...guide.matchAll(/\[\/?([a-z][a-z0-9]*)\]/g)].map((m) => m[1] as string))].sort();
  assert.deepEqual(names, ['bold', 'h2', 'h3', 'hr', 'mark', 'neg', 'pos', 'quote']);
  for (const name of names) {
    const line = name === 'hr' ? '[hr]' : `[${name}]글[/${name}]`;
    const parsed = parseMarkup(line);
    assert.deepEqual(parsed.warnings, [], `[${name}] 을 읽다가 경고가 났다`);
    assert.ok(!JSON.stringify(parsed.blocks).includes('['.concat(name)), `[${name}] 이 글자로 남았다`);
  }

  // 안내대로 쓴 글은 뜻대로 읽힌다
  const body = [
    '[h2]증여세 계산[/h2]',
    '',
    '증여세는 [pos]10년 동안 5천만 원[/pos]까지 공제됩니다.',
    '기한을 넘기면 [neg]가산세[/neg]가 붙습니다.',
    '',
    '[h3]준비할 서류[/h3]',
    '',
    '✅ 가족관계증명서',
    '- 증여 계약서',
    '',
    '| 구분 | 내용 |',
    '|---|---|',
    '| 신고 기한 | 3개월 |',
    '',
    '[quote][mark]미리 준비하면[/mark] 세금이 **줄어듭니다**.[/quote]',
    '[hr]',
    '[IMG: 사진1 - 서류를 정리한 책상]',
  ].join('\n');
  const parsed = parseMarkup(body);
  assert.deepEqual(parsed.warnings, []);
  const kinds = parsed.blocks.filter((b) => !(b.kind === 'paragraph' && b.runs.length === 0)).map((b) => b.kind);
  assert.deepEqual(kinds, ['heading', 'paragraph', 'paragraph', 'heading', 'paragraph', 'paragraph', 'table', 'quote', 'divider', 'image']);
  const runs = parsed.blocks.flatMap((b) => (b.kind === 'paragraph' || b.kind === 'quote' ? b.runs : []));
  assert.ok(runs.some((r) => r.tone === 'positive' && r.text === '10년 동안 5천만 원'));
  assert.ok(runs.some((r) => r.tone === 'negative' && r.text === '가산세'));
  assert.ok(runs.some((r) => r.highlight && r.text === '미리 준비하면'));
  assert.ok(runs.some((r) => r.bold && r.text === '줄어듭니다'));
});

test('글 만들기: AI에게 보내는 프롬프트에 본문 서식 안내가 들어간다 (다시 쓸 때도)', async () => {
  const guide = (pack.glue as Record<string, string>)['format.body'] as string;
  const prompts: string[] = [];
  const answers = [answer(900, [3]), answer(1700)];
  await run(pack, input, {
    generate: async (prompt) => {
      prompts.push(prompt);
      return reply(answers.shift() as string);
    },
  });
  assert.equal(prompts.length, 2);
  assert.ok((prompts[0] as string).endsWith(guide));
  assert.ok((prompts[1] as string).includes(guide));
});

test('글 만들기: 한 번에 통과하면 다시 쓰지 않는다', async () => {
  const prompts: string[] = [];
  const result = await run(pack, input, {
    generate: async (prompt) => {
      prompts.push(prompt);
      return reply(answer(1600));
    },
  });
  assert.equal(prompts.length, 1);
  assert.equal(result.needs_human_review, false);
  assert.equal(result.final_attempt_number, 1);
  assert.equal(result.final.body.length, 1600);
  assert.deepEqual(result.usage, { input_tokens: 100, output_tokens: 200 });
  assert.equal(result.model, 'fake-model');
});

test('글 만들기: 통과하지 못하면 무엇이 모자란지 붙여서 다시 쓰게 한다', async () => {
  const prompts: string[] = [];
  const seen: [number, boolean][] = [];
  const answers = [answer(900, [3]), answer(1700)];
  const result = await run(pack, input, {
    generate: async (prompt) => {
      prompts.push(prompt);
      return reply(answers.shift() as string);
    },
    onAttempt: (record, willRetry) => seen.push([record.attempt, willRetry]),
  });
  assert.equal(prompts.length, 2);
  assert.ok((prompts[1] as string).startsWith(prompts[0] as string), '다시 쓰기 요청은 처음 프롬프트 뒤에 붙는다');
  assert.ok((prompts[1] as string).includes('규칙 3'));
  assert.ok((prompts[1] as string).includes('900'));
  assert.deepEqual(seen, [[1, true], [2, false]]);
  assert.equal(result.needs_human_review, false);
  assert.equal(result.final_attempt_number, 2);
  assert.deepEqual(result.usage, { input_tokens: 200, output_tokens: 400 });
});

test('글 만들기: 끝까지 통과하지 못하면 가장 나은 것을 주고 표시해 둔다', async () => {
  const answers = [answer(1600, [1, 2, 3]), answer(1600, [1]), answer(1600, [1, 2])];
  const result = await run(pack, input, { generate: async () => reply(answers.shift() as string) });
  assert.equal(result.attempts.length, 3);
  assert.equal(result.needs_human_review, true);
  assert.equal(result.final_attempt_number, 2);
  assert.equal(result.final_axiom.failed, 1);
});

test('글 만들기: 답이 잘렸으면 기록해 둔다', async () => {
  const result = await run(
    pack,
    { ...input, generation_options: { max_retries: 0 } },
    { generate: async () => reply('{"mapping": {}, "titles": [', 'length') },
  );
  assert.equal(result.attempts[0]?.truncated, true);
  assert.equal(result.final.parse_ok, false);
  assert.equal(result.needs_human_review, true);
});

test('글 만들기: 틀이 조금 어긋난 답은 고쳐 읽고, 다시 만들지 않는다', async () => {
  const body = '첫 줄입니다.\n그는 "좋아요"라고 했습니다.\n' + '글'.repeat(1600);
  const good = JSON.parse(answer(10)) as Record<string, unknown>;
  // 본문의 줄바꿈과 큰따옴표를 이스케이프 없이 그대로 쓴 답
  const raw = JSON.stringify({ ...good, body: '자리' }, null, 2).replace('"자리"', `"${body}"`);
  assert.throws(() => JSON.parse(raw));
  let calls = 0;
  const result = await run(pack, input, {
    generate: async () => {
      calls += 1;
      return reply(raw);
    },
  });
  assert.equal(calls, 1);
  assert.equal(result.final.body, body);
  assert.equal(result.needs_human_review, false);
  assert.deepEqual([...(result.attempts[0]?.fixes ?? [])].sort(), ['newline', 'quote']);
  assert.equal(result.attempts[0]?.failure, null);
  assert.equal(result.final.raw, raw);
});

test('글 만들기: 닫는 괄호가 하나 더 있는 답도 한 번에 읽는다 (Claude 의 진짜 답에서 본 모양)', async () => {
  const whole = JSON.stringify(JSON.parse(answer(1600)));
  // 제목 묶음 뒤에서 답이 닫히고, 본문부터는 밖에 놓인다.
  const raw = whole.replace(/\],"body":/, ']},"body":');
  assert.notEqual(raw, whole);
  assert.throws(() => JSON.parse(raw));
  let calls = 0;
  const result = await run(pack, input, {
    generate: async () => {
      calls += 1;
      return reply(raw);
    },
  });
  assert.equal(calls, 1);
  assert.equal(result.final.body.length, 1600);
  assert.equal(result.needs_human_review, false);
  assert.deepEqual(result.attempts[0]?.fixes, ['brace']);
  assert.equal(result.attempts[0]?.failure, null);
  assert.equal(result.final_axiom.passed, result.final_axiom.total);
});

test('글 만들기: 답을 읽지 못하면 처음 프롬프트로 한 번만 다시 만든다', async () => {
  const prompts: string[] = [];
  const seen: [number, boolean][] = [];
  const answers = ['죄송하지만 형식을 맞추지 못했습니다.', answer(1700)];
  const result = await run(pack, input, {
    generate: async (prompt) => {
      prompts.push(prompt);
      return reply(answers.shift() as string);
    },
    onAttempt: (record, willRetry) => seen.push([record.attempt, willRetry]),
  });
  assert.equal(prompts.length, 2);
  assert.equal(prompts[1], prompts[0], '읽지 못한 답에는 붙일 말이 없다. 처음 프롬프트를 그대로 다시 보낸다');
  assert.deepEqual(seen, [[1, true], [2, false]]);
  assert.equal(result.attempts[0]?.failure, 'unreadable');
  assert.ok(result.attempts[0]?.problem);
  assert.equal(result.needs_human_review, false);
  assert.equal(result.final_attempt_number, 2);

  // 두 번 다 읽지 못하면 거기서 멈춘다 (예전에는 세 번 불렀다).
  let calls = 0;
  const failed = await run(pack, input, {
    generate: async () => {
      calls += 1;
      return reply('{"mapping": {}, "titles": [ 여기서부터 틀림');
    },
  });
  assert.equal(calls, 2);
  assert.equal(failed.final.body, '');
  assert.equal(failed.needs_human_review, true);
  assert.equal(failed.attempts[1]?.failure, 'unreadable');
});

test('글 만들기: AI가 거절했거나 답이 잘렸으면 다시 보내지 않는다', async () => {
  for (const [stop, failure] of [['blocked', 'blocked'], ['length', 'truncated']] as const) {
    let calls = 0;
    const seen: boolean[] = [];
    const result = await run(pack, input, {
      generate: async () => {
        calls += 1;
        return reply('{"mapping": {}, "titles": [{"rank": 1, "title": "제목"}], "body": "쓰다가 멈춘', stop);
      },
      onAttempt: (_record, willRetry) => seen.push(willRetry),
    });
    assert.equal(calls, 1, `${stop}: 한 번만 부른다`);
    assert.deepEqual(seen, [false]);
    assert.equal(result.attempts[0]?.failure, failure);
    assert.equal(result.final.body, '', '쓰다가 멈춘 본문은 내주지 않는다');
    assert.equal(result.needs_human_review, true);
  }
});

test('글 만들기: 조건을 못 채운 글이라도 본문이 있는 쪽을 내준다', async () => {
  // 조건 점검 결과가 없는 글(통과율 0) 다음에 읽지 못한 답(통과율 0)이 와도, 본문이 있는 첫 번째를 내준다.
  const noCheck = JSON.stringify({ mapping: {}, titles: [], body: '글'.repeat(1600), axiom_check: {}, suggestions: {}, meta: {} });
  const answers = ['읽을 수 없는 답', noCheck, '읽을 수 없는 답'];
  const result = await run(pack, input, { generate: async () => reply(answers.shift() as string) });
  assert.equal(result.final.body.length, 1600);
  assert.equal(result.final_attempt_number, 2);
  assert.equal(result.needs_human_review, true);
});

test('글 만들기: AI 호출이 실패하면 그대로 알린다', async () => {
  await assert.rejects(() => run(pack, input, { generate: async () => Promise.reject(new Error('키가 틀림')) }), /키가 틀림/);
});

// ───────────── SEO 8단계 ─────────────

const NOW = '2026-11-16T10:00:00.000Z';

const newRun = (over: Partial<Parameters<typeof createRun>[0]> = {}) =>
  createRun({
    id: 'run-1',
    platform: 'naver_blog',
    mode: 'api',
    main_keyword: ' 법인 전환 ',
    llm_provider: 'gemini',
    include_optional: true,
    now: NOW,
    ...over,
  });

test('SEO: 블로그는 7단계, 자체 도메인은 8단계다 (URL 단계가 더 있다)', () => {
  assert.deepEqual(stepsOf(pack, newRun()).map((s) => s.id), [1, 2, 3, 4, 5, 6, 8]);
  assert.deepEqual(stepsOf(pack, newRun({ platform: 'custom_domain' })).map((s) => s.id), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(stepsOf(pack, newRun({ include_optional: false })).map((s) => s.id), [1, 2, 3, 4, 5, 6]);
  assert.throws(() => newRun({ main_keyword: '  ' }));
  assert.equal(newRun().main_keyword, '법인 전환');
});

test('SEO: 처음부터 끝까지 진행한다', async () => {
  const sent: ChatMessage[][] = [];
  let n = 0;
  const chat = async (messages: ChatMessage[]) => {
    sent.push(messages.map((m) => ({ ...m })));
    n += 1;
    return `AI 답 ${n}`;
  };

  let current = newRun();

  // 1단계: 묻지 않는 단계. 답이 곧 결과다.
  current = await startStep(pack, current, 1, chat, NOW);
  assert.equal(resultOf(current, 1).final_output, 'AI 답 1');
  assert.ok((sent[0]?.[0]?.content ?? '').includes('법인 전환'));
  assert.ok(!(sent[0]?.[0]?.content ?? '').includes('{{main_keyword}}'));
  await assert.rejects(() => startStep(pack, current, 1, chat, NOW), /이미 시작/);
  current = advance(pack, current, 1, NOW);
  assert.equal(current.current_step_index, 1);

  // 2단계: AI가 묻고 사람이 답하는 단계. 앞 단계의 결과가 앞에 붙는다.
  current = await startStep(pack, current, 2, chat, NOW);
  assert.ok((sent[1]?.[0]?.content ?? '').includes('AI 답 1'));
  assert.equal(resultOf(current, 2).final_output, null);
  current = await sendMessage(pack, current, 2, ' 삭제해줘 ', chat, NOW);
  assert.deepEqual(sent[2]?.map((m) => m.role), ['user', 'assistant', 'user']);
  assert.equal(sent[2]?.[2]?.content, '삭제해줘');
  assert.equal(resultOf(current, 2).conversation.length, 4);
  current = advance(pack, current, 2, NOW);
  assert.equal(resultOf(current, 2).final_output, 'AI 답 3');
  assert.equal(resultOf(current, 2).completed_at, NOW);

  // 나머지 단계
  for (const step of stepsOf(pack, current).slice(2)) {
    current = await startStep(pack, current, step.id, chat, NOW);
    current = advance(pack, current, step.id, NOW);
  }
  assert.equal(current.status, 'completed');
  assert.equal(current.current_step_index, stepsOf(pack, current).length - 1);
});

test('SEO: AI 호출이 실패하면 진행 상황이 바뀌지 않는다', async () => {
  const fail = async () => Promise.reject(new Error('연결 끊김'));
  const before = newRun();
  await assert.rejects(() => startStep(pack, before, 1, fail, NOW), /연결 끊김/);
  assert.deepEqual(before.results, {});

  const started = await startStep(pack, before, 1, async () => '답', NOW);
  await assert.rejects(() => sendMessage(pack, started, 1, '추가 질문', fail, NOW), /연결 끊김/);
  assert.equal(resultOf(started, 1).conversation.length, 2);
  await assert.rejects(() => sendMessage(pack, started, 1, '   ', async () => '답', NOW), /적어 주세요/);
  await assert.rejects(() => sendMessage(pack, before, 1, '시작 전', async () => '답', NOW), /시작해 주세요/);
});

test('SEO: 결과가 없으면 다음 단계로 넘어가지 못한다', async () => {
  const fresh = newRun();
  assert.throws(() => advance(pack, fresh, 1, NOW), /비어 있어서/);
  // 2단계는 1단계 결과가 있어야 시작된다
  await assert.rejects(() => startStep(pack, fresh, 2, async () => '답', NOW), /앞 단계의 결과/);
});

test('SEO: 복사 방식은 프롬프트를 보여 주고 결과를 붙여넣게 한다', async () => {
  let current = newRun({ mode: 'copy' });
  assert.equal(current.llm_provider, null);
  assert.ok(initialMessageFor(pack, current, 1).includes('법인 전환'));
  await assert.rejects(() => startStep(pack, current, 1, async () => '답', NOW), /복사 방식/);
  assert.throws(() => pasteResult(pack, current, 1, '  ', NOW), /붙여넣어/);

  current = pasteResult(pack, current, 1, ' 다른 AI에서 받은 개요 ', NOW);
  assert.equal(resultOf(current, 1).final_output, '다른 AI에서 받은 개요');
  current = advance(pack, current, 1, NOW);
  assert.ok(initialMessageFor(pack, current, 2).includes('다른 AI에서 받은 개요'));
  assert.throws(() => pasteResult(pack, newRun(), 1, '결과', NOW), /복사 방식에서만/);
});

test('SEO: URL 단계는 고른 제목이 있어야 한다', () => {
  let current = newRun({ platform: 'custom_domain', mode: 'copy' });
  assert.throws(() => initialMessageFor(pack, current, 7), /제목/);
  current = selectTitle(current, ' 법인 전환 절차 5단계 ', NOW);
  const prompt = initialMessageFor(pack, current, 7);
  assert.ok(prompt.includes('법인 전환 절차 5단계'));
  assert.ok(!prompt.includes('{{selected_title}}'));
  assert.equal(selectTitle(current, '  ', NOW).selected_title, null);
});

test('SEO: 제목 단계의 결과에서 제목들을 꺼낸다', () => {
  const output = [
    '1.',
    'Title: 법인 전환 절차 5단계 정리',
    '(포함 요소: 검색의도 / 구체성)',
    'Description: 설명',
    '2.',
    '**Title:** **법인 전환, 언제 해야 할까**',
    '3.',
    'Title： 법인 전환 절차 5단계 정리',
  ].join('\n');
  assert.deepEqual(extractTitles(output), ['법인 전환 절차 5단계 정리', '법인 전환, 언제 해야 할까']);
  assert.deepEqual(extractTitles('제목 없음'), []);
});

test('SEO: 단계를 다시 하면 그 단계의 대화와 결과가 지워진다', async () => {
  let current = await startStep(pack, newRun(), 1, async () => '답', NOW);
  current = resetStep(current, 1, NOW);
  assert.deepEqual(current.results, {});
  current = await startStep(pack, current, 1, async () => '새 답', NOW);
  assert.equal(resultOf(current, 1).final_output, '새 답');
});
