// 실행: npm test  (Node 24 가 .ts 파일을 바로 돌린다)
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { countDecor, decorateBlocks, DEFAULT_DECOR, PLAIN_DECOR, QUOTE_STYLE_COUNT, resolveDecor } from '../lib/blocks/decorate.ts';
import { isImageSlotLine, removeImageSlots, shiftAfterRemoval } from '../lib/blocks/image-slots.ts';
import { isLineBreakMode, layoutBlocks, mergeBrokenSentences, sentenceRanges, splitRuns } from '../lib/blocks/layout.ts';
import { parseInline, parseMarkup } from '../lib/blocks/parse-markup.ts';
import type { Block } from '../lib/blocks/types.ts';
import { blocksToHtml, blocksToText } from '../lib/clipboard.ts';
import { buildComponents, flattenText, QUOTE_LAYOUTS } from '../lib/editor/build.ts';
import { contrastRatio, DEFAULT_PALETTE, normalizeHex, readableOnWhite, resolvePalette } from '../lib/color.ts';

const here = dirname(fileURLToPath(import.meta.url));

const BODY = `[h2]큰 소제목[/h2]
보통 글 [bold]굵게[/bold] [italic]기울임[/italic] [underline]밑줄[/underline] 끝
둘째 문단

### 작은 소제목
[quote]기본[/quote]
[quote2]라인[/quote2]
[quote3]말풍선[/quote3]
[hr]
[center]가운데[/center]
앞글 [right]오른쪽[/right] 뒷글
[hr2]
| 구분 | 내용 |
|---|---|
| 첫째 | 값 |
| 둘째 | |
---
[IMG: 섹션1 - 설명 글]
[img_placeholder: 아직]
**마크다운 굵게** 와 보통`;

test('마크업을 블록으로 나눈다', () => {
  const { blocks, warnings } = parseMarkup(BODY);
  assert.deepEqual(warnings, []);
  assert.deepEqual(
    blocks.map((b) => b.kind),
    [
      'heading', 'paragraph', 'paragraph', 'paragraph', 'heading',
      'quote', 'quote', 'quote', 'divider',
      'paragraph', 'paragraph', 'paragraph', 'paragraph',
      'divider', 'table', 'divider', 'image', 'paragraph',
    ],
  );
  assert.deepEqual(blocks[0], { kind: 'heading', level: 2, text: '큰 소제목' });
  assert.deepEqual(blocks[4], { kind: 'heading', level: 3, text: '작은 소제목' });
  assert.deepEqual(blocks[1], {
    kind: 'paragraph',
    runs: [
      { text: '보통 글 ' },
      { text: '굵게', bold: true },
      { text: ' ' },
      { text: '기울임', italic: true },
      { text: ' ' },
      { text: '밑줄', underline: true },
      { text: ' 끝' },
    ],
  });
  assert.deepEqual(blocks[3], { kind: 'paragraph', runs: [] }, '빈 줄은 빈 문단');
  assert.deepEqual(blocks.slice(5, 8).map((b) => (b.kind === 'quote' ? b.style : 0)), [1, 2, 3]);
  assert.deepEqual(blocks[9], { kind: 'paragraph', runs: [{ text: '가운데' }], align: 'center' });
  assert.deepEqual(blocks[10], { kind: 'paragraph', runs: [{ text: '앞글' }] });
  assert.deepEqual(blocks[11], { kind: 'paragraph', runs: [{ text: '오른쪽' }], align: 'right' });
  assert.deepEqual(blocks[13], { kind: 'divider', style: 2 });
  assert.deepEqual(blocks[14], {
    kind: 'table',
    rows: [['구분', '내용'], ['첫째', '값'], ['둘째', '']],
    headerRow: true,
  });
  assert.deepEqual(blocks[16], { kind: 'image', slot: '섹션1', alt: '설명 글' });
  assert.deepEqual(blocks[17], { kind: 'paragraph', runs: [{ text: '마크다운 굵게', bold: true }, { text: ' 와 보통' }] });
});

test('짝이 맞지 않는 태그는 지우고 알려 준다', () => {
  const warnings: string[] = [];
  const runs = parseInline('앞 [/h2] 뒤', warnings);
  assert.deepEqual(runs, [{ text: '앞  뒤' }]);
  assert.equal(warnings.length, 1);
});

test('블록을 에디터 부품으로 바꾼다', () => {
  const comps = buildComponents(parseMarkup(BODY).blocks, DEFAULT_PALETTE);
  assert.deepEqual(
    comps.map((c) => `${c['@ctype']}/${c.layout}`),
    [
      'text/default',
      'quotation/default', 'quotation/quotation_line', 'quotation/quotation_bubble',
      'horizontalLine/default',
      'text/default',
      'horizontalLine/line1',
      'table/default',
      'horizontalLine/default',
      'text/default',
    ],
  );

  // 연달아 나온 소제목과 문단은 한 부품에 모인다.
  const first = comps[0] as { value: any[] };
  assert.equal(first.value.length, 5);
  assert.deepEqual(first.value[0].nodes[0], {
    value: '큰 소제목',
    style: { fontSizeCode: 'fs24', bold: true, '@ctype': 'nodeStyle' },
    '@ctype': 'textNode',
  });
  assert.deepEqual(first.value[1].nodes[1], { value: '굵게', style: { bold: true, '@ctype': 'nodeStyle' }, '@ctype': 'textNode' });
  assert.deepEqual(first.value[1].nodes[0], { value: '보통 글 ', '@ctype': 'textNode' }, '꾸밈이 없으면 style 이 없다');
  assert.deepEqual(first.value[3], { nodes: [{ value: '', '@ctype': 'textNode' }], '@ctype': 'paragraph' }, '빈 문단');
  assert.equal(first.value[4].nodes[0].style.fontSizeCode, 'fs19');

  const aligned = comps[5] as { value: any[] };
  assert.deepEqual(aligned.value[0].style, { align: 'center', '@ctype': 'paragraphStyle' });
  assert.equal(aligned.value[1].style, undefined, '왼쪽 정렬은 style 이 없다');
  assert.deepEqual(aligned.value[2].style, { align: 'right', '@ctype': 'paragraphStyle' });

  const table = comps[7] as { rows: any[]; columnCount: number };
  assert.equal(table.columnCount, 2);
  assert.equal(table.rows.length, 3);
  assert.equal(table.rows[0].cells[0].width, 50);
  assert.equal(table.rows[0].cells[0].value[0].nodes[0].style.bold, true, '머리 줄은 굵게');
  assert.equal(table.rows[1].cells[0].value[0].nodes[0].style, undefined);
  assert.equal(table.rows[2].cells[1].value, null, '빈 칸은 null');

  assert.equal(flattenText(comps[9]), '[이미지 자리: 섹션1 - 설명 글]마크다운 굵게 와 보통');
  assert.ok(!JSON.stringify(comps).includes('"id"'), '여기서는 id 를 붙이지 않는다');
});

// 내 에디터에서 읽은 견본과 모양이 같은지 견준다. 견본 파일은 git 에 없으니, 없으면 건너뛴다.
const fixtureDir = join(here, '..', 'fixtures');
const sampleFiles = existsSync(fixtureDir)
  ? readdirSync(fixtureDir).filter((f) => /^editor-sample-.*\.json$/.test(f)).sort()
  : [];

test('만든 부품의 칸이 견본과 같다', { skip: sampleFiles.length ? false : '견본 파일이 없어요' }, () => {
  // 견본이 여러 개면 모두 합쳐서 본다.
  const sampleComps: any[] = sampleFiles.flatMap(
    (f) => JSON.parse(readFileSync(join(fixtureDir, f), 'utf8')).document.document.components,
  );
  const built: any[] = buildComponents(parseMarkup(BODY).blocks, DEFAULT_PALETTE);
  const keysOf = (o: any) => Object.keys(o).filter((k) => k !== 'id').sort();

  for (const ctype of ['text', 'quotation', 'horizontalLine', 'table']) {
    const mine = built.find((c) => c['@ctype'] === ctype);
    const theirs = sampleComps.find((c) => c['@ctype'] === ctype);
    assert.ok(mine && theirs, `${ctype} 부품이 양쪽에 있어야 한다`);
    assert.deepEqual(keysOf(mine), keysOf(theirs), `${ctype} 의 칸`);
  }

  // 문단, 글자 조각, 꾸밈의 칸은 견본에 나온 것만 쓴다.
  const seen = { paragraph: new Set<string>(), textNode: new Set<string>(), nodeStyle: new Set<string>(), paragraphStyle: new Set<string>(), tableCell: new Set<string>(), tableRow: new Set<string>() };
  const walk = (node: any, into: typeof seen) => {
    if (Array.isArray(node)) return node.forEach((n) => walk(n, into));
    if (!node || typeof node !== 'object') return;
    const bucket = (into as any)[node['@ctype']] as Set<string> | undefined;
    if (bucket) Object.keys(node).filter((k) => k !== 'id').forEach((k) => bucket.add(k));
    Object.values(node).forEach((v) => walk(v, into));
  };
  walk(sampleComps, seen);
  const mine = { paragraph: new Set<string>(), textNode: new Set<string>(), nodeStyle: new Set<string>(), paragraphStyle: new Set<string>(), tableCell: new Set<string>(), tableRow: new Set<string>() };
  walk(built, mine);
  for (const kind of Object.keys(mine) as (keyof typeof mine)[]) {
    for (const key of mine[kind]) {
      assert.ok(seen[kind].has(key), `${kind} 에 견본에 없는 칸을 썼다: ${key}`);
    }
  }

  // 인용구와 구분선의 모양 이름도 견본에 나온 것이어야 한다.
  const layouts = (ctype: string, list: any[]) => new Set(list.filter((c) => c['@ctype'] === ctype).map((c) => c.layout));
  for (const ctype of ['quotation', 'horizontalLine']) {
    for (const layout of layouts(ctype, built)) {
      assert.ok(layouts(ctype, sampleComps).has(layout), `${ctype} 모양 ${layout} 이 견본에 없다`);
    }
  }
});

test('색 강조: 뜻을 읽고 설정의 색으로 바꾼다', () => {
  const { blocks, warnings } = parseMarkup('[pos]좋은 점[/pos]과 [neg]주의할 점[/neg], 그리고 [mark]꼭 기억[/mark]할 것\n[quote][neg]불가[/neg]합니다[/quote]');
  assert.deepEqual(warnings, []);
  assert.deepEqual(blocks[0], {
    kind: 'paragraph',
    runs: [
      { text: '좋은 점', tone: 'positive' },
      { text: '과 ' },
      { text: '주의할 점', tone: 'negative' },
      { text: ', 그리고 ' },
      { text: '꼭 기억', highlight: true },
      { text: '할 것' },
    ],
  });
  const palette = { positive: '#0a7d4f', negative: '#cc0000', highlight: '#ffee99' };
  const comps: any[] = buildComponents(blocks, palette);
  const nodes = comps[0].value[0].nodes;
  assert.deepEqual(nodes[0].style, { fontColor: '#0a7d4f', bold: true, '@ctype': 'nodeStyle' }, '색 강조는 굵게와 같이');
  assert.deepEqual(nodes[2].style, { fontColor: '#cc0000', bold: true, '@ctype': 'nodeStyle' });
  assert.deepEqual(nodes[4].style, { backgroundColor: '#ffee99', '@ctype': 'nodeStyle' }, '형광펜은 굵게를 더하지 않는다');
  assert.equal(nodes[1].style, undefined);
  assert.equal(comps[1].value[0].nodes[0].style.fontColor, '#cc0000', '인용구 안에서도 된다');
});

test('색 도우미', () => {
  assert.equal(normalizeHex('#ABC'), '#aabbcc');
  assert.equal(normalizeHex('1E3A8A'), '#1e3a8a');
  assert.equal(normalizeHex('빨강'), null);
  assert.deepEqual(resolvePalette({ positive: '#00FF00', negative: 12 as unknown as string }), {
    positive: '#00ff00',
    negative: DEFAULT_PALETTE.negative,
    highlight: DEFAULT_PALETTE.highlight,
  });
  assert.deepEqual(resolvePalette(undefined), DEFAULT_PALETTE);
  assert.equal(Math.round(contrastRatio('#000000', '#ffffff')), 21);
  assert.equal(readableOnWhite(DEFAULT_PALETTE.positive).ok, true);
  assert.equal(readableOnWhite(DEFAULT_PALETTE.negative).ok, true);
  assert.equal(readableOnWhite('#ffe600').ok, false, '밝은 노랑은 글자색으로 읽기 어렵다');
});

// ───────── 줄 나누기 (lib/blocks/layout.ts) ─────────

const textsOf = (blocks: Block[]): string[] =>
  blocks.map((b) => (b.kind === 'paragraph' ? b.runs.map((r) => r.text).join('') : b.kind === 'heading' ? `# ${b.text}` : `<${b.kind}>`));

test('줄 나누기: 문장이 끝나는 자리만 찾는다', () => {
  const cut = (text: string) => sentenceRanges(text).map(([a, b]) => text.slice(a, b));
  assert.deepEqual(cut('첫 문장입니다. 둘째 문장이에요! 셋째인가요? 넷째.'), ['첫 문장입니다.', '둘째 문장이에요!', '셋째인가요?', '넷째.']);
  // 숫자 뒤의 마침표, 소수점, 날짜는 문장의 끝이 아니다
  assert.deepEqual(cut('금리는 2.5%입니다. 기한은 2026. 3. 31. 까지입니다.'), ['금리는 2.5%입니다.', '기한은 2026. 3. 31. 까지입니다.']);
  // 짧은 영어 낱말과 글자 하나 뒤의 마침표
  assert.deepEqual(cut('A vs. B 를 견줍니다. 네. 맞습니다.'), ['A vs. B 를 견줍니다.', '네. 맞습니다.']);
  // 말줄임표에서는 나누지 않는다
  assert.deepEqual(cut('그런데... 정말일까요? 확인해 봤습니다.'), ['그런데... 정말일까요?', '확인해 봤습니다.']);
  // 괄호와 따옴표 안에서는 나누지 않는다
  assert.deepEqual(cut('조건이 있습니다 (업력 7년 미만. 일부 업종 제외) 꼭 보세요. 끝.'), ['조건이 있습니다 (업력 7년 미만. 일부 업종 제외) 꼭 보세요.', '끝.']);
  assert.deepEqual(cut('"우리도 될까요?" 이런 질문을 받습니다. 답은 이렇습니다.'), ['"우리도 될까요?" 이런 질문을 받습니다.', '답은 이렇습니다.']);
  assert.deepEqual(cut('“좋아요.” 라고 했습니다. 그래서 진행했습니다.'), ['“좋아요.” 라고 했습니다.', '그래서 진행했습니다.']);
  // 빈칸 없이 붙은 마침표, 문장이 하나뿐인 글
  assert.deepEqual(cut('주소는 example.com입니다'), ['주소는 example.com입니다']);
  assert.deepEqual(cut('  한 문장뿐입니다.  '), ['한 문장뿐입니다.']);
  // 마침표마다 잘라 놓은 조각을 다시 잇는다. 마침표 없이 끝난 조각(줄바꿈으로 나뉜 것)은 그대로 둔다
  assert.deepEqual(
    mergeBrokenSentences(['기한은 2026.', '12.', '31.', '까지입니다.', '목록의 한 줄', ' 다음 문장입니다. ', '', 'A vs.', 'B 입니다.', '끝이 잘린 3.']),
    ['기한은 2026. 12. 31. 까지입니다.', '목록의 한 줄', '다음 문장입니다.', 'A vs. B 입니다.', '끝이 잘린 3.'],
  );
});

test('줄 나누기: 문단을 문장마다 한 줄로 나누고, 꾸밈은 그대로 따라간다', () => {
  const runs = parseInline('첫 문장은 [bold]굵게 시작해서. 둘째 문장까지[/bold] 이어집니다. [pos]셋째[/pos]입니다.');
  assert.deepEqual(splitRuns(runs), [
    [{ text: '첫 문장은 ' }, { text: '굵게 시작해서.', bold: true }],
    [{ text: '둘째 문장까지', bold: true }, { text: ' 이어집니다.' }],
    [{ text: '셋째', tone: 'positive' }, { text: '입니다.' }],
  ]);
  // 목록과 번호로 시작하는 줄은 나누지 않는다
  for (const line of ['- 서류를 챙깁니다. 미리 준비하세요.', '1. 신청합니다. 그리고 기다립니다.', '✅ 업력 7년 미만. 매출 조건 없음.', 'Q. 누가 받나요? 소상공인입니다.']) {
    assert.equal(splitRuns(parseInline(line)).length, 1, line);
  }
});

test('줄 나누기: 나눈 문단과 소제목의 앞뒤를 한 줄 띄고, 글자는 바꾸지 않는다', () => {
  const body = [
    '도입 문장입니다. 둘째 문장입니다.',
    '[h2]소제목[/h2]',
    '첫째입니다. 둘입니다. 셋입니다. 넷입니다. 다섯입니다.',
    '한 문장뿐인 문단입니다.',
    '[IMG: 사진 - 설명]',
    '',
    '',
    '끝 문단입니다. 정말 끝입니다.',
    '[quote]인용은 그대로. 나누지 않습니다.[/quote]',
  ].join('\n');
  const before = parseMarkup(body).blocks;
  const after = layoutBlocks(before);
  assert.deepEqual(textsOf(after), [
    '도입 문장입니다.',
    '둘째 문장입니다.',
    '',
    '# 소제목',
    '',
    // 다섯 문장은 3줄 + 2줄로 묶는다
    '첫째입니다.',
    '둘입니다.',
    '셋입니다.',
    '',
    '넷입니다.',
    '다섯입니다.',
    '',
    '한 문장뿐인 문단입니다.',
    '<image>',
    '',
    '',
    '끝 문단입니다.',
    '정말 끝입니다.',
    '',
    '<quote>',
  ]);
  // 글자는 그대로다: 빈칸과 줄만 다르다
  const letters = (blocks: Block[]) => textsOf(blocks).join('').replace(/\s/g, '');
  assert.equal(letters(after), letters(before));
  // 이미지 자리, 인용구는 건드리지 않는다
  assert.deepEqual(after.filter((b) => b.kind === 'image' || b.kind === 'quote'), before.filter((b) => b.kind === 'image' || b.kind === 'quote'));
  // 이미 나눠 놓은 글에 다시 해도 같다
  assert.deepEqual(layoutBlocks(after), after);
  // "그대로 넣기"를 고르면 아무것도 바꾸지 않는다
  assert.equal(layoutBlocks(before, 'keep'), before);
  assert.equal(isLineBreakMode('sentence'), true);
  assert.equal(isLineBreakMode('아무거나'), false);
});

test('줄 나누기: 문장이 많으면 두세 줄씩 묶는다', () => {
  const count = (n: number) => {
    const body = Array.from({ length: n }, (_, i) => `${'가나다라마바사'[i]}번째 문장입니다.`).join(' ');
    const lines = textsOf(layoutBlocks(parseMarkup(body).blocks));
    return lines.join('\n').split('\n\n').map((group) => group.split('\n').length);
  };
  assert.deepEqual(count(2), [2]);
  assert.deepEqual(count(3), [3]);
  assert.deepEqual(count(4), [2, 2]);
  assert.deepEqual(count(5), [3, 2]);
  assert.deepEqual(count(7), [3, 2, 2]);
});

const DECOR_BODY = [
  '[h2]증여세 계산[/h2]',
  '증여세는 **10년 동안 5천만 원**까지 공제됩니다.',
  '기한을 넘기면 [neg]가산세[/neg]가 붙고, [pos]미리 신고하면[/pos] 줄어듭니다.',
  '[h3]준비할 서류[/h3]',
  '[quote]결론은 [bold]미리 준비[/bold]입니다.[/quote]',
  '| 구분 | 내용 |',
  '|---|---|',
  '| 기한 | 3개월 |',
].join('\n');

test('꾸밈: 큰 소제목을 인용구에 넣고, 소제목과 굵은 글자에 브랜드 색을 입힌다', () => {
  const written = parseMarkup(DECOR_BODY).blocks;
  const blocks = decorateBlocks(written, DEFAULT_DECOR);
  assert.equal(QUOTE_STYLE_COUNT, QUOTE_LAYOUTS.length);
  assert.deepEqual(blocks[0], { kind: 'heading', level: 2, text: '증여세 계산', quote: 2, tone: 'positive' });
  // 작은 소제목은 인용구에 넣지 않고 색만 입힌다
  assert.deepEqual(blocks.find((b) => b.kind === 'heading' && b.level === 3), { kind: 'heading', level: 3, text: '준비할 서류', tone: 'positive' });

  const runs = blocks.flatMap((b) => (b.kind === 'paragraph' || b.kind === 'quote' ? b.runs : []));
  const tone = (text: string) => runs.find((r) => r.text === text)?.tone;
  assert.equal(tone('10년 동안 5천만 원'), 'positive');
  assert.equal(tone('미리 준비'), 'positive');
  // 색 강조가 이미 있는 글자는 그대로 둔다
  assert.equal(tone('가산세'), 'negative');
  assert.equal(tone('미리 신고하면'), 'positive');
  // 굵지 않은 글자에는 색을 입히지 않는다
  assert.equal(tone('증여세는 '), undefined);
  assert.deepEqual(countDecor(written, DEFAULT_DECOR), { quoted: 1, headings: 2, bold: 2 });

  // 글자는 하나도 바뀌지 않는다. 받은 블록 목록도 바꾸지 않는다
  assert.equal(blocksToText(blocks), blocksToText(written));
  assert.deepEqual(written, parseMarkup(DECOR_BODY).blocks);
  // 꾸미지 않는 설정이면 그대로다
  assert.deepEqual(decorateBlocks(written, PLAIN_DECOR), written);
  assert.deepEqual(countDecor(written, PLAIN_DECOR), { quoted: 0, headings: 0, bold: 0 });
  // 하나씩 따로 켤 수 있다
  const quoteOnly = decorateBlocks(written, { headingQuote: 5, headingColor: false, boldColor: false });
  assert.deepEqual(quoteOnly[0], { kind: 'heading', level: 2, text: '증여세 계산', quote: 5 });
  assert.deepEqual(quoteOnly.slice(1), written.slice(1));
});

test('꾸밈: 인용구에 넣은 소제목은 인용구 부품이 되고, 색은 설정의 색을 쓴다', () => {
  const palette = { positive: '#0a7d4f', negative: '#cc0000', highlight: '#ffee99' };
  const written = parseMarkup(DECOR_BODY).blocks;
  const plain: any[] = buildComponents(written, palette);
  const built: any[] = buildComponents(decorateBlocks(written, DEFAULT_DECOR), palette);

  // 꾸미지 않으면 전과 같다: 소제목은 글 부품 안의 큰 굵은 글자다
  assert.equal(plain[0]['@ctype'], 'text');
  assert.deepEqual(plain[0].value[0].nodes[0].style, { fontSizeCode: 'fs24', bold: true, '@ctype': 'nodeStyle' });

  // 꾸미면 소제목이 인용구 부품으로 따로 나온다. 모양은 본문의 인용구와 같다
  assert.deepEqual(Object.keys(built[0]), ['layout', 'value', 'source', '@ctype']);
  assert.equal(built[0]['@ctype'], 'quotation');
  assert.equal(built[0].layout, 'quotation_line');
  assert.equal(built[0].source, null);
  assert.deepEqual(built[0].value[0].nodes, [
    { value: '증여세 계산', style: { fontSizeCode: 'fs19', bold: true, fontColor: '#0a7d4f', '@ctype': 'nodeStyle' }, '@ctype': 'textNode' },
  ]);
  const bodyQuote = built.find((c) => c['@ctype'] === 'quotation' && c.layout === 'default');
  assert.deepEqual(Object.keys(bodyQuote), Object.keys(built[0]));

  // 굵은 글자에 색이 들어간다
  const nodes: any[] = built.filter((c) => c['@ctype'] === 'text').flatMap((c) => c.value.flatMap((para: any) => para.nodes));
  assert.deepEqual(nodes.find((n) => n.value === '10년 동안 5천만 원').style, { bold: true, fontColor: '#0a7d4f', '@ctype': 'nodeStyle' });
  assert.deepEqual(nodes.find((n) => n.value === '가산세').style, { bold: true, fontColor: '#cc0000', '@ctype': 'nodeStyle' });
  // 작은 소제목은 글 부품 안에 남고, 색만 들어간다
  assert.deepEqual(nodes.find((n) => n.value === '준비할 서류').style, { fontSizeCode: 'fs19', bold: true, fontColor: '#0a7d4f', '@ctype': 'nodeStyle' });

  // 넣는 글자는 꾸미기 전과 같다 (넣은 뒤 다시 읽어 견줄 때 쓰는 값)
  assert.equal(flattenText(built), flattenText(plain));

  // 복사하기도 같은 모양으로 나온다
  const html = blocksToHtml(decorateBlocks(written, DEFAULT_DECOR), palette);
  assert.ok(html.startsWith('<blockquote><b><span style="font-size:19px;color:#0a7d4f">증여세 계산</span></b></blockquote>'));
  assert.ok(html.includes('<p><b><span style="font-size:19px;color:#0a7d4f">준비할 서류</span></b></p>'));
  assert.ok(html.includes('<b><span style="color:#0a7d4f">10년 동안 5천만 원</span></b>'));
  assert.ok(blocksToHtml(written, palette).startsWith('<p><b><span style="font-size:24px">증여세 계산</span></b></p>'));
});

test('꾸밈: 줄 나누기와 같이 써도 소제목의 앞뒤를 띈다', () => {
  const body = '[h2]하나[/h2]\n첫 문장입니다. **둘째** 문장입니다.\n[h2]둘[/h2]\n끝입니다.';
  const blocks = decorateBlocks(layoutBlocks(parseMarkup(body).blocks), DEFAULT_DECOR);
  const shape = blocks.map((b) => (b.kind === 'heading' ? (b.quote ? 'Q' : 'H') : b.kind === 'paragraph' ? (b.runs.length ? 'p' : '_') : '?')).join('');
  assert.equal(shape, 'Q_pp_Q_p');
  const built: any[] = buildComponents(blocks, DEFAULT_PALETTE);
  assert.deepEqual(built.map((c) => c['@ctype']), ['quotation', 'text', 'quotation', 'text']);
});

test('꾸밈: 저장된 값이 이상하면 기본값을 쓴다', () => {
  assert.deepEqual(resolveDecor(undefined), DEFAULT_DECOR);
  assert.deepEqual(resolveDecor('x'), DEFAULT_DECOR);
  assert.deepEqual(resolveDecor({ headingQuote: 9, headingColor: 'yes', boldColor: null }), DEFAULT_DECOR);
  assert.deepEqual(resolveDecor({ headingQuote: 1.5 }), DEFAULT_DECOR);
  assert.deepEqual(resolveDecor({ headingQuote: 0, headingColor: false, boldColor: false }), PLAIN_DECOR);
  assert.deepEqual(resolveDecor({ headingQuote: 6, boldColor: false }), { headingQuote: 6, headingColor: true, boldColor: false });
});

// ───────── 이미지 자리 지우기 ─────────

const SLOT_BODY = [
  '[IMG: 썸네일 - 신청 절차 정리]',
  '',
  '첫 문단입니다. 문장 안의 [IMG: 이건 자리가 아님] 은 그대로 둡니다.',
  '',
  '[h2]첫 소제목[/h2]',
  '[IMG: 섹션1 - 서류 목록]',
  '둘째 문단입니다.',
  '',
  '| 구분 | 내용 |',
  '| --- | --- |',
  '| 한도 | 확인 필요 |',
  '[IMG: 사진]',
  '',
  '[img_placeholder_2]',
  '[img]/Users/someone/a.png[/img]',
  '',
  '[IMG: 사진]',
  '',
  '마지막 문단입니다.',
].join('\n');

const imagesOf = (body: string) => parseMarkup(body).blocks.flatMap((b) => (b.kind === 'image' ? [`${b.slot}|${b.alt}`] : []));
const textOf = (body: string) => parseMarkup(body).blocks.filter((b) => b.kind !== 'image' && !(b.kind === 'paragraph' && b.runs.length === 0));

test('이미지 자리 지우기: 자리를 세는 순서가 본문 읽기(parseMarkup)와 같다', () => {
  const lines = SLOT_BODY.split('\n');
  const slotLines = lines.filter(isImageSlotLine);
  const before = imagesOf(SLOT_BODY);
  assert.equal(before.length, 5);
  assert.equal(slotLines.length, before.length);
  assert.equal(isImageSlotLine('문장 안의 [IMG: 자리] 입니다'), false);
  assert.equal(isImageSlotLine('[img_placeholder_2]'), false);
  assert.equal(isImageSlotLine('  [IMG: 사진]  '), true);

  // 자리를 하나씩 지워 본다. 그 자리만 빠지고, 다른 자리와 글은 그대로다.
  for (let index = 0; index < before.length; index += 1) {
    const after = removeImageSlots(SLOT_BODY, [index]);
    assert.deepEqual(imagesOf(after), before.filter((_, i) => i !== index), `${index}번 자리`);
    assert.deepEqual(textOf(after), textOf(SLOT_BODY), `${index}번 자리를 지워도 글은 그대로`);
  }
});

test('이미지 자리 지우기: 같은 이름의 자리가 둘이어도 고른 쪽만 지운다', () => {
  const body = '앞 글\n\n[IMG: 사진]\n\n가운데 글\n\n[IMG: 사진]\n\n뒤 글';
  assert.equal(removeImageSlots(body, [0]), '앞 글\n\n가운데 글\n\n[IMG: 사진]\n\n뒤 글');
  assert.equal(removeImageSlots(body, [1]), '앞 글\n\n[IMG: 사진]\n\n가운데 글\n\n뒤 글');
  assert.equal(removeImageSlots(body, [0, 1]), '앞 글\n\n가운데 글\n\n뒤 글');
});

test('이미지 자리 지우기: 빈 줄이 두 개 이어지지 않게 하나를 같이 지운다', () => {
  assert.equal(removeImageSlots('[IMG: 썸네일]\n\n첫 글', [0]), '첫 글');
  assert.equal(removeImageSlots('글\n[IMG: a]\n\n다음 글', [0]), '글\n\n다음 글');
  assert.equal(removeImageSlots('글\n\n[IMG: a]\n다음 글', [0]), '글\n\n다음 글');
  assert.equal(removeImageSlots('글\n[IMG: a]\n다음 글', [0]), '글\n다음 글');
  assert.equal(removeImageSlots('글\n\n[IMG: a]\n\n[IMG: b]\n\n다음 글', [0, 1]), '글\n\n다음 글');
  assert.equal(removeImageSlots('글\n\n[IMG: a]\n', [0]), '글\n');
  // 윈도우 줄바꿈
  assert.equal(removeImageSlots('글\r\n\r\n[IMG: a]\r\n\r\n다음 글', [0]), '글\n\n다음 글');
});

test('이미지 자리 지우기: 지울 것이 없으면 본문을 그대로 돌려준다', () => {
  assert.equal(removeImageSlots(SLOT_BODY, []), SLOT_BODY);
  assert.equal(removeImageSlots(SLOT_BODY, [99]), SLOT_BODY);
  assert.equal(removeImageSlots('자리가 없는 글\r\n둘째 줄', [0]), '자리가 없는 글\r\n둘째 줄');
});

test('이미지 자리 지우기: 골라 둔 사진의 순서 번호를 다시 매긴다', () => {
  const chosen = new Map([[0, 'a'], [2, 'c'], [3, 'd'], [5, 'f']]);
  assert.deepEqual([...shiftAfterRemoval(chosen, [1])], [[0, 'a'], [1, 'c'], [2, 'd'], [4, 'f']]);
  assert.deepEqual([...shiftAfterRemoval(chosen, [2])], [[0, 'a'], [2, 'd'], [4, 'f']]);
  assert.deepEqual([...shiftAfterRemoval(chosen, [1, 4])], [[0, 'a'], [1, 'c'], [2, 'd'], [3, 'f']]);
  assert.deepEqual([...shiftAfterRemoval(chosen, [0, 2, 3, 5])], []);
  assert.deepEqual([...shiftAfterRemoval(chosen, [])], [...chosen]);
  // 사진을 고르지 않은 자리만 지우면, 고른 사진은 앞에서부터 차례로 남는다.
  assert.deepEqual([...shiftAfterRemoval(chosen, [1, 4])].map(([i]) => i), [0, 1, 2, 3]);
});
