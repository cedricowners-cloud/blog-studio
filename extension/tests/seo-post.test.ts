// SEO 8단계의 결과를 "만든 글"(제목 + 본문)로 바꾸는 규칙을 시험한다. AI는 가짜다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseMarkup } from '../lib/blocks/parse-markup.ts';
import type { ChatMessage } from '../lib/llm/client.ts';
import { createRun, runAll, stepsOf, type SeoRun } from '../lib/seo/engine.ts';
import { autoCallCount, bodyStepOf, seoPost, seoToMarkup } from '../lib/seo/to-post.ts';
import { buildPack } from '../scripts/build-prompt-pack.ts';

const pack = await buildPack();
const NOW = '2026-12-13T09:00:00.000Z';

const DRAFT = [
  '[수정된 최종 초안]',
  '',
  '# 카페 창업 비용, 처음에 얼마가 들까',
  '',
  '카페를 열 때 드는 돈은 크게 세 가지입니다. **보증금**이 가장 큽니다.',
  '',
  '## 1. 보증금과 권리금',
  '',
  '> 보증금은 계약이 끝나면 돌려받는 돈입니다.',
  '',
  '* 보증금: 지역마다 다릅니다',
  '* 권리금: 없는 곳도 있습니다',
  '',
  '**[이미지 제안]**',
  '- 위치: H2 아래',
  '- 유형: 비교표',
  '- 목적: 지역별 보증금을 한눈에 보여 주기',
  '- SEO를 고려한 alt text: 지역별 카페 보증금 비교표',
  '참고: 금액은 직접 확인해 주세요.',
  '',
  '### 권리금을 줄이는 방법',
  '',
  '| 항목 | 금액 |',
  '|---|---|',
  '| 보증금 | 확인 필요 |',
  '',
  '',
  '',
  '# 마무리',
  '',
  '자세한 내용은 [소상공인 안내](https://example.com/guide)를 참고하세요.',
].join('\n');

test('모양 맞추기: 맨 위의 큰 제목은 빼서 따로 주고, 나머지 소제목은 표시로 바꾼다', () => {
  const made = seoToMarkup(DRAFT);
  assert.equal(made.heading, '카페 창업 비용, 처음에 얼마가 들까');
  const lines = made.body.split('\n');
  assert.ok(!lines.some((line) => line.startsWith('#')), '# 로 시작하는 줄이 남았어요');
  assert.ok(lines.includes('[h2]1. 보증금과 권리금[/h2]'));
  assert.ok(lines.includes('[h3]권리금을 줄이는 방법[/h3]'));
  // 글 가운데에 나온 # 는 제목이 아니라 소제목이다.
  assert.ok(lines.includes('[h2]마무리[/h2]'));
  // AI가 붙인 이름표 줄은 뺀다.
  assert.ok(!made.body.includes('최종 초안'));
});

test('모양 맞추기: 사진 제안 묶음은 사진 자리 한 줄이 되고, 그 뒤의 글은 삼키지 않는다', () => {
  const made = seoToMarkup(DRAFT);
  assert.equal(made.slots, 1);
  assert.ok(made.body.split('\n').includes('[IMG: 그림1 - 비교표 · 지역별 카페 보증금 비교표]'));
  assert.ok(!made.body.includes('이미지 제안'));
  assert.ok(!made.body.includes('H2 아래'));
  assert.ok(made.body.includes('참고: 금액은 직접 확인해 주세요.'));
});

test('모양 맞추기: 한 줄 인용은 인용구로, 목록과 링크는 글자로 풀어 쓴다', () => {
  const made = seoToMarkup(DRAFT);
  const lines = made.body.split('\n');
  assert.ok(lines.includes('[quote]보증금은 계약이 끝나면 돌려받는 돈입니다.[/quote]'));
  assert.ok(lines.includes('- 보증금: 지역마다 다릅니다'));
  assert.ok(lines.includes('자세한 내용은 소상공인 안내 (https://example.com/guide)를 참고하세요.'));
  // 굵게 표시는 넣기 단계가 아는 표시라 그대로 둔다.
  assert.ok(made.body.includes('**보증금**이 가장 큽니다.'));
  // 빈 줄이 여러 개 이어지면 하나로 줄인다.
  assert.ok(!made.body.includes('\n\n\n'));
});

test('모양 맞추기: 바꾼 본문을 넣기 단계가 그대로 읽는다', () => {
  const parsed = parseMarkup(seoToMarkup(DRAFT).body);
  assert.deepEqual(parsed.warnings, []);
  const kinds = parsed.blocks.map((block) => block.kind);
  assert.equal(kinds.filter((kind) => kind === 'heading').length, 3);
  assert.equal(kinds.filter((kind) => kind === 'image').length, 1);
  assert.equal(kinds.filter((kind) => kind === 'quote').length, 1);
  assert.equal(kinds.filter((kind) => kind === 'table').length, 1);
  const image = parsed.blocks.find((block) => block.kind === 'image');
  assert.deepEqual(image, { kind: 'image', slot: '그림1', alt: '비교표 · 지역별 카페 보증금 비교표' });
});

test('모양 맞추기: 인용 안에 든 사진 제안, 한 줄로 적은 제안, 여러 줄 인용', () => {
  const made = seoToMarkup(
    [
      '첫 문단입니다.',
      '> [이미지 제안]',
      '> - 유형: 체크리스트',
      '> - 목적: 준비물을 빠뜨리지 않게',
      '',
      '이미지 제안: 유형: 과정 그림',
      '',
      '이미지 제안은 아래 글을 참고해 주세요.',
      '',
      '> 여러 줄 인용의 첫 줄',
      '> 둘째 줄',
      '',
      '```markdown',
      '끝 문단입니다.',
      '```',
    ].join('\n'),
  );
  assert.equal(made.slots, 2);
  assert.equal(made.heading, null);
  assert.deepEqual(made.body.split('\n'), [
    '첫 문단입니다.',
    '',
    '[IMG: 그림1 - 체크리스트 · 준비물을 빠뜨리지 않게]',
    '',
    '[IMG: 그림2 - 과정 그림]',
    '',
    '이미지 제안은 아래 글을 참고해 주세요.',
    '',
    '여러 줄 인용의 첫 줄',
    '둘째 줄',
    '',
    '끝 문단입니다.',
  ]);
});

test('모양 맞추기: 이미 확장의 표시로 적힌 글은 바꾸지 않는다', () => {
  const body = '[h2]소제목[/h2]\n첫 줄입니다.\n\n[IMG: 섹션1 - 안내 그림]\n- 항목 하나\n[quote]인용[/quote]';
  assert.deepEqual(seoToMarkup(body), { body, heading: null, slots: 0 });
});

// ───────── 본문 단계 찾기 ─────────

const TITLES = '1.\nTitle: 카페 창업 비용 총정리\nDescription: 설명\n\n2.\nTitle: **카페 창업 비용 줄이는 법**\nDescription: 설명';

const newRun = (): SeoRun =>
  createRun({
    id: 'seo-post-1',
    platform: 'naver_blog',
    mode: 'api',
    main_keyword: '카페 창업 비용',
    llm_provider: 'gemini',
    include_optional: false,
    now: NOW,
    auto: { purpose: '정보를 알리기', tone: '친절하게', cta: '다른 글 읽기', voice_card: '', past_titles: [] },
  });

/** 제목을 묻는 단계에는 titles 를, 나머지에는 "N번째 답"이 든 글을 주는 가짜 AI */
function fakeChat(titles: string) {
  let calls = 0;
  const chat = async (messages: ChatMessage[]) => {
    calls += 1;
    const asked = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    return asked.includes('Description:') ? titles : `# 큰 제목 ${calls}\n\n## 소제목\n${calls}번째 답의 본문입니다.\n\n[이미지 제안]\n- 유형: 사진\n- 목적: 설명`;
  };
  return { chat, count: () => calls };
}

async function finished(titles: string): Promise<{ run: SeoRun; calls: number }> {
  const ai = fakeChat(titles);
  const outcome = await runAll(pack, newRun(), { chat: ai.chat, now: () => NOW, onChange: () => {} });
  assert.equal(outcome.stop, 'done');
  return { run: outcome.run, calls: ai.count() };
}

test('본문 단계: 제목을 낸 단계가 받아 본 앞 단계의 글이 본문이다', async () => {
  const { run, calls } = await finished(TITLES);
  const steps = stepsOf(pack, run);
  const titleIndex = steps.findIndex((step) => (run.results[step.id]?.final_output ?? '') === TITLES);
  assert.ok(titleIndex > 0, '제목 단계를 찾지 못했어요');
  const expected = steps[titleIndex - 1];
  assert.equal(bodyStepOf(pack, run)?.id, expected?.id);

  const post = seoPost(pack, run);
  assert.ok(post);
  assert.equal(post.body_step_id, expected?.id);
  assert.deepEqual(post.titles, ['카페 창업 비용 총정리', '카페 창업 비용 줄이는 법']);
  // 본문 단계의 답은 제목 단계 바로 앞에서 받은 답이다 (제목 단계는 마지막 호출이었다).
  assert.ok(post.body.includes(`${calls - 1}번째 답의 본문입니다.`));
  assert.ok(post.body.startsWith('[h2]소제목[/h2]'));
  assert.equal(post.slots, 1);
  // 미리 알려 주는 호출 수와 실제로 부른 수가 같다.
  assert.equal(autoCallCount(pack, run), calls);
});

test('본문 단계: 제목을 읽지 못해도 같은 단계를 본문으로 보고, 본문 맨 위의 큰 제목을 제목으로 쓴다', async () => {
  const withTitles = await finished(TITLES);
  const { run, calls } = await finished('제목 후보를 표로 정리했습니다.');
  assert.equal(bodyStepOf(pack, run)?.id, bodyStepOf(pack, withTitles.run)?.id);
  assert.deepEqual(seoPost(pack, run)?.titles, [`큰 제목 ${calls - 1}`]);
});

test('본문 단계: 사람이 정한 제목이 있으면 맨 앞에 둔다', async () => {
  const { run } = await finished(TITLES);
  assert.deepEqual(seoPost(pack, { ...run, selected_title: '내가 정한 제목' })?.titles, ['내가 정한 제목', '카페 창업 비용 총정리', '카페 창업 비용 줄이는 법']);
  assert.deepEqual(seoPost(pack, { ...run, selected_title: '카페 창업 비용 총정리' })?.titles.length, 2);
});

test('본문 단계: 본문 단계까지 가지 못한 글에서는 꺼내지 않는다', async () => {
  const { run } = await finished(TITLES);
  const bodyStep = bodyStepOf(pack, run);
  assert.ok(bodyStep);
  const results = { ...run.results };
  delete results[bodyStep.id];
  assert.equal(seoPost(pack, { ...run, results }), null);
  assert.equal(seoPost(pack, newRun()), null);
});
