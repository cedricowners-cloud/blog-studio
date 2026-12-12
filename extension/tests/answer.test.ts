// AI의 답을 읽는 코드(read-answer)를 시험한다. 틀이 어긋난 답을 고쳐 읽는지, 못 읽은 까닭을 알려 주는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { explainFailure, failureOf, fixNote, readAnswer, readLoose } from '../lib/writer/read-answer.ts';
import { parse } from '../lib/writer/response-parser.ts';

const good = {
  mapping: { a: 1 },
  titles: [{ rank: 1, title: '제목' }],
  body: '[h2]소제목[/h2]\n\n첫 문장입니다.\n둘째 문장입니다.\n\n| 구분 | 내용 |\n|---|---|\n| 기한 | 3개월 |\n\n[quote]결론입니다.[/quote]',
  axiom_check: { items: [{ number: 1, rule: '규칙', passed: true, evidence: '있음' }] },
  suggestions: {},
  meta: {},
};
const json = JSON.stringify(good, null, 2);
/** 글 안의 \n 을 진짜 줄바꿈으로 바꾼 것 (틀에 맞지 않는 글) */
const realNewlines = json.replace(/\\n/g, '\n');

const fields = (raw: string) => {
  const { raw: _raw, ...rest } = readAnswer(raw).parsed;
  return rest;
};
const expected = (() => {
  const { raw: _raw, ...rest } = parse(json);
  return rest;
})();

test('답 읽기: 틀에 맞는 답은 웹과 똑같이 읽고, 고쳤다고 하지 않는다', () => {
  const shapes = [
    json,
    '```json\n' + json + '\n```',
    '아래에 결과를 정리했습니다.\n\n```json\n' + json + '\n```',
    '분석을 마쳤습니다. 결과는 다음과 같습니다.\n\n' + json,
    json + '\n\n참고: 수치는 공식 공고에서 확인하세요.',
    '```json\n' + json + '\n```\n\n참고: 확인 필요.',
  ];
  for (const raw of shapes) {
    const read = readAnswer(raw);
    assert.deepEqual(read.parsed, parse(raw));
    assert.deepEqual(read.fixes, []);
    assert.equal(read.problem, null);
    assert.equal(read.parsed.body, good.body);
  }
});

test('답 읽기: 앞뒤에 중괄호가 든 다른 글이 붙어도 읽는다', () => {
  for (const raw of ['주제 {topic} 에 맞춰 작성했습니다.\n\n' + json, json + '\n\n참고: {확인 필요} 항목이 있습니다.']) {
    assert.equal(parse(raw).body, '', '웹의 방법으로는 못 읽는 답이어야 한다');
    const read = readAnswer(raw);
    assert.deepEqual(fields(raw), expected);
    assert.deepEqual(read.fixes, ['outside']);
    assert.equal(read.parsed.raw, raw, '받은 답은 그대로 남겨 둔다');
  }
});

test('답 읽기: 글 안에서 줄을 진짜로 바꿔도 읽는다. 글자는 그대로다', () => {
  assert.equal(parse(realNewlines).body, '');
  const read = readAnswer(realNewlines);
  assert.deepEqual(fields(realNewlines), expected);
  assert.deepEqual(read.fixes, ['newline']);
  // 코드 표시로 감싸고 앞에 말을 붙여도 같다.
  assert.deepEqual(fields('정리했습니다.\n```json\n' + realNewlines + '\n```'), expected);
});

test('답 읽기: 글 안에 큰따옴표를 그냥 써도 읽는다', () => {
  const bodies = [
    '"가업 승계"란 무엇일까요.',
    '그는 "가능합니다", "됩니다" 라고 했습니다.',
    '담당자는 "됩니다."라고 답했습니다. 정말 "끝"',
    '줄 앞에 "✅ " 또는 "- " 를 붙입니다.\n표는 "| 구분 | 내용 |" 처럼 씁니다.',
    '이름표처럼 보이는 "대상": 중소기업, 그리고 "기한", 둘 다 확인하세요.',
  ];
  for (const body of bodies) {
    const strict = JSON.stringify({ ...good, body }, null, 2);
    // 본문 안의 \" 를 " 로 되돌려서 틀을 깨뜨린다.
    const broken = strict.replace(JSON.stringify(body), `"${JSON.stringify(body).slice(1, -1).replace(/\\"/g, '"')}"`);
    assert.notEqual(broken, strict);
    assert.equal(parse(broken).body, '');
    const read = readAnswer(broken);
    assert.equal(read.parsed.body, body);
    assert.deepEqual(read.parsed.axiom_check, good.axiom_check);
    assert.deepEqual(read.parsed.titles, good.titles);
    assert.ok(read.fixes.includes('quote'));
  }
});

test('답 읽기: 남는 쉼표, 없는 이스케이프, 한 겹 더 싸인 답도 읽는다', () => {
  const comma = json.replace(/\n}$/, ',\n}').replace(/\n {4}}\n {2}]/, ',\n    },\n  ]');
  assert.equal(parse(comma).body, '');
  assert.deepEqual(fields(comma), expected);
  assert.deepEqual(readAnswer(comma).fixes, ['comma']);

  const escaped = json.replace('[h2]소제목[/h2]', '\\[h2\\]소제목\\[/h2\\]');
  assert.equal(parse(escaped).body, '');
  assert.deepEqual(fields(escaped), expected);
  assert.deepEqual(readAnswer(escaped).fixes, ['escape']);

  const wrapped = JSON.stringify({ result: good });
  assert.equal(parse(wrapped).body, '');
  assert.deepEqual(fields(wrapped), expected);
  assert.deepEqual(readAnswer(wrapped).fixes, ['wrapper']);
});

test('답 읽기: 닫는 괄호를 하나 더 써서 답이 일찍 닫혀도 읽는다', () => {
  // 2026-12 에 Claude Opus 5.5 의 진짜 답에서 본 모양: "titles":[...]} 뒤에 ,"body":... 가 이어진다. 끝의 } 는 그대로 있다.
  const mini = JSON.stringify(good);
  const afterTitles = mini.replace('],"body":', ']},"body":');
  assert.notEqual(afterTitles, mini);
  assert.match(parse(afterTitles).parse_errors[0] ?? '', /JSON 파싱 실패/);
  assert.deepEqual(fields(afterTitles), expected);
  assert.deepEqual(readAnswer(afterTitles).fixes, ['brace']);
  assert.equal(readAnswer(afterTitles).parsed.raw, afterTitles);

  // 줄을 나눠 쓴 답, 코드 표시로 감싼 답, 본문 뒤에서 닫힌 답도 같다.
  const pretty = json.replace(/\n {2}\],\n {2}"body":/, '\n  ]\n},\n  "body":');
  assert.notEqual(pretty, json);
  assert.deepEqual(fields(pretty), expected);
  assert.deepEqual(fields('```json\n' + pretty + '\n```'), expected);
  const afterBody = mini.replace(',"axiom_check":', '},"axiom_check":');
  assert.deepEqual(fields(afterBody), expected);
  assert.deepEqual(readAnswer(afterBody).fixes, ['brace']);

  // 두 번 닫혀도 읽는다.
  const twice = afterTitles.replace(',"suggestions":', '},"suggestions":');
  assert.deepEqual(fields(twice), expected);

  // 안쪽 칸이 일찍 닫혀도 본문과 조건 점검은 그대로 읽는다 (mapping 의 뒤쪽 칸은 바깥으로 밀려난다).
  const deep = JSON.stringify({ ...good, mapping: { a: { x: 1 }, b: 2 } }).replace('{"x":1},"b":2}', '{"x":1}},"b":2}');
  const deepRead = readAnswer(deep);
  assert.equal(deepRead.parsed.body, good.body);
  assert.deepEqual(deepRead.parsed.axiom_check, good.axiom_check);
  assert.deepEqual(deepRead.parsed.mapping, { a: { x: 1 } });
  assert.ok(deepRead.fixes.includes('brace'));
});

test('답 읽기: 남는 괄호 뒤가 답의 칸이 아니면 이어서 읽지 않는다', () => {
  // 본문 안에 "} 와 , "이름": 이 든 글. 남는 괄호로 보고 이어 읽으면 본문이 "앞 글" 에서 끊긴다.
  // 마지막 것은 뒤에 진짜 meta 칸이 또 나와서 이름이 겹친다.
  for (const body of ['앞 글"}, "k": "뒤 글', '앞 글"}, "note": "뒤 글', '앞 글"}, "body": "뒤 글', '앞 글"}, "meta": "뒤 글']) {
    const raw = JSON.stringify({ ...good, body }).replace(JSON.stringify(body), `"${body}"`);
    const read = readAnswer(raw);
    assert.equal(read.parsed.body, '', `${body} 는 끊긴 본문을 내주지 않는다`);
    assert.ok(read.problem);
  }
  // 남는 괄호 뒤의 칸들이 끝까지 닫히지 않으면 (잘린 답) 살리지 않는다.
  const cut = JSON.stringify(good).replace('],"body":', ']},"body":').slice(0, -1);
  assert.equal(readAnswer(cut).parsed.body, '');
  assert.match(readAnswer(cut).problem?.reason ?? '', /닫히지 않은 채 끝났어요/);
  // 이름을 주지 않으면 예전처럼 닫힌 곳에서 멈춘다.
  const loose = readLoose('{"a":1},"body":"글"}');
  assert.deepEqual(loose.value, { a: 1 });
  assert.equal(loose.end, 7);
  assert.equal(loose.fixes.size, 0);
  const resumed = readLoose('{"a":1},"body":"글"}', 0, ['body']);
  assert.deepEqual(resumed.value, { a: 1, body: '글' });
  assert.equal(resumed.end, 19);
  assert.deepEqual([...resumed.fixes], ['brace']);
});

test('답 읽기: 여러 군데가 한꺼번에 어긋나도 읽는다', () => {
  const body = '첫 줄입니다.\n그는 "좋아요"라고 했습니다.\n\n[h2]둘째[/h2]';
  const raw =
    '주제 {가업 승계} 로 썼습니다.\n```json\n{\n  "mapping": {},\n  "titles": [{"rank": 1, "title": "제목 "하나""},],\n  "body": "' +
    body +
    '",\n  "axiom_check": {"items": [{"number": 1, "rule": "규칙", "passed": true, "evidence": "본문에 "좋아요" 있음"}]},\n  "suggestions": {},\n  "meta": {},\n}\n```\n끝.';
  const read = readAnswer(raw);
  assert.equal(read.parsed.body, body);
  assert.equal(read.parsed.parse_ok, true);
  assert.deepEqual(read.parsed.titles, [{ rank: 1, title: '제목 "하나"' }]);
  assert.deepEqual(read.parsed.axiom_check, { items: [{ number: 1, rule: '규칙', passed: true, evidence: '본문에 "좋아요" 있음' }] });
  assert.deepEqual([...read.fixes].sort(), ['comma', 'newline', 'quote']);
});

test('답 읽기: 잘린 답은 살리지 않고, 어디서 끊겼는지 알려 준다', () => {
  for (const ratio of [0.3, 0.55, 0.7, 0.95]) {
    const cut = json.slice(0, Math.floor(json.length * ratio));
    const read = readAnswer(cut);
    assert.equal(read.parsed.body, '');
    assert.equal(read.parsed.parse_ok, false);
    assert.ok(read.problem);
    assert.match(read.problem.reason, /닫히지 않은 채 끝났어요/);
  }
});

test('답 읽기: 틀이 없는 답과 본문이 없는 답은 까닭을 알려 준다', () => {
  const refusal = readAnswer('죄송하지만 이 요청은 도와드릴 수 없습니다.');
  assert.equal(refusal.parsed.body, '');
  assert.match(refusal.problem?.reason ?? '', /묶인 부분이 없어요/);
  assert.match(refusal.problem?.near ?? '', /죄송하지만/);

  const noBody = readAnswer(JSON.stringify({ ...good, body: '' }));
  assert.equal(noBody.parsed.body, '');
  assert.match(noBody.problem?.reason ?? '', /본문\(body\) 칸이 없거나 비어 있어요/);

  const broken = readAnswer(json.replace('"body":', '"body" ='));
  assert.equal(broken.parsed.body, '');
  assert.match(broken.problem?.reason ?? '', /쌍점/);
  assert.match(broken.problem?.near ?? '', /body/);

  assert.equal(readAnswer('').problem, null);
});

test('답 읽기: 본문이 중간에서 끊긴 채로 읽히면 버리고 알려 준다', () => {
  // 본문 안의 "} 를 닫는 따옴표로 보면 본문이 "앞 글" 에서 끝나고, 뒤의 칸들이 남는다.
  const body = '앞 글"} 그리고 뒤 글';
  const raw = JSON.stringify({ ...good, body }, null, 2).replace(JSON.stringify(body), `"${body}"`);
  const read = readAnswer(raw);
  assert.equal(read.parsed.body, '', '끊긴 본문을 내주지 않는다');
  assert.match(read.problem?.reason ?? '', /어디까지가 본문인지/);
});

test('느슨하게 읽기: 틀에 맞는 글은 JSON.parse 와 같은 값을 준다', () => {
  const samples = [
    json,
    JSON.stringify(good),
    '{"a":"줄\\n바꿈 \\"따옴표\\" \\\\ \\/ \\t \\u00e9 \\ud83d\\ude00","b":[1,-2.5,3e2,0,true,false,null,[],{}],"c":{"d":{"e":[{"f":"g"}]}}, "":"빈 이름"}',
    '{ "__proto__": {"x": 1}, "constructor": "글", "a": {"__proto__": 2} }',
    '{}',
  ];
  for (const sample of samples) {
    const got = readLoose(sample);
    assert.deepEqual(got.value, JSON.parse(sample));
    assert.equal(JSON.stringify(got.value), JSON.stringify(JSON.parse(sample)));
    assert.equal(got.fixes.size, 0);
    assert.equal(got.end, sample.length);
  }
  assert.equal(({} as { x?: number }).x, undefined, '__proto__ 가 다른 객체를 더럽히지 않는다');
  for (const bad of ['', '[1]', '{"a": 01}', '{"a": NaN}', '{"a" 1}', '{"a": 1 "b": 2}', '{a: 1}', '{"a": [1, 2}', '['.repeat(500)]) {
    assert.throws(() => readLoose(bad), `${bad.slice(0, 20)} 는 읽지 못해야 한다`);
  }
});

test('실패한 까닭: 거절, 잘림, 빈 답, 어긋난 틀을 가려서 알려 준다', () => {
  const ok = readAnswer(json);
  assert.equal(failureOf(ok, 'end'), null);
  assert.equal(failureOf(ok, 'blocked'), null, '본문을 얻었으면 실패가 아니다');

  const cut = readAnswer(json.slice(0, 200));
  assert.equal(failureOf(cut, 'blocked'), 'blocked');
  assert.equal(failureOf(cut, 'length'), 'truncated');
  assert.equal(failureOf(cut, 'end'), 'unreadable');
  assert.equal(failureOf(cut, 'other'), 'unreadable');
  assert.equal(failureOf(readAnswer('  \n'), 'end'), 'empty');
  assert.equal(failureOf(readAnswer(''), 'blocked'), 'blocked');

  assert.match(explainFailure('blocked', null).summary, /멈췄어요/);
  assert.match(explainFailure('blocked', null).notes.join(' '), /다시 시도하지 않았어요/);
  assert.match(explainFailure('truncated', null).summary, /잘렸어요/);
  assert.match(explainFailure('empty', null).summary, /빈 답/);
  const why = explainFailure('unreadable', cut.problem);
  assert.match(why.summary, /틀에 맞지 않아/);
  assert.equal(why.notes.length, 2);
  assert.match(why.notes[0] as string, /어긋난 까닭/);
  assert.deepEqual(explainFailure('unreadable', null).notes, []);

  assert.equal(fixNote([]), '');
  assert.match(fixNote(['newline', 'quote', 'newline']), /글 안의 줄바꿈, 글 안의 큰따옴표\)/);
});
