// 주제에서 키워드를 골라 주는 규칙 (lib/naver/pick.ts). 네이버는 부르지 않고 가짜 검색 수로 확인한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { KeywordRow } from '../lib/naver/api.ts';
import { autoKeywords, coreWords, keywordKey, noteVolumes, pickMain, pickSubs, respace, topicPhrases, topicWords, wordKeywords, type Volumes } from '../lib/naver/pick.ts';

const row = (keyword: string, total: number): KeywordRow => ({ keyword, pc: total, mobile: 0, total, competition: '중간' });
const volumesOf = (rows: KeywordRow[]): Volumes => {
  const volumes: Volumes = new Map();
  noteVolumes(volumes, rows);
  return volumes;
};

test('키워드 고르기: 주제를 낱말로 나누고, 흔한 말과 숫자는 뜻 있는 낱말로 치지 않는다', () => {
  assert.deepEqual(topicWords('  "아이폰 16" 배터리 교체 비용!  '), ['아이폰', '16', '배터리', '교체', '비용']);
  assert.deepEqual(topicWords('카페/창업, 비용'), ['카페', '창업', '비용']);
  assert.deepEqual(coreWords(['2026', '소상공인', '혁신성장촉진자금', '신청', '방법']), ['소상공인', '혁신성장촉진자금']);
  assert.deepEqual(coreWords(['3박4일', '집', '10만원', '여행']), ['3박4일', '여행']);
  assert.equal(topicWords('하나 둘 셋 넷 다섯 여섯 일곱 여덟 아홉').length, 7);
});

test('키워드 고르기: 이웃한 낱말을 셋까지 묶고, 긴 것부터 준다', () => {
  const texts = topicPhrases(['카페', '창업', '비용']).map((phrase) => phrase.text);
  assert.deepEqual(texts, ['카페 창업 비용', '카페 창업', '창업 비용', '카페', '창업', '비용']);
  assert.equal(topicPhrases(['가', '나', '다', '라']).filter((phrase) => phrase.words.length === 3).length, 2);
});

test('메인 키워드: 검색 수가 100 이상인 묶음 가운데 가장 긴 것을 고른다', () => {
  const phrases = topicPhrases(['카페', '창업', '비용']);
  const main = pickMain(phrases, volumesOf([row('카페창업비용', 1610), row('카페창업', 30000), row('카페', 900000)]));
  assert.equal(main?.text, '카페 창업 비용');
  // 긴 묶음이 거의 검색되지 않으면 그다음 긴 것 가운데 검색 수가 많은 것.
  const next = pickMain(phrases, volumesOf([row('카페창업비용', 20), row('카페창업', 30000), row('창업비용', 500)]));
  assert.equal(next?.text, '카페 창업');
});

test('메인 키워드: 주제의 첫 낱말이 든 묶음을 먼저 본다', () => {
  const phrases = topicPhrases(['아이폰', '16', '배터리', '교체', '비용']);
  const main = pickMain(phrases, volumesOf([row('배터리교체비용', 450), row('아이폰16배터리', 240), row('16배터리교체', 300)]));
  assert.equal(main?.text, '아이폰 16 배터리');
});

test('메인 키워드: 검색되는 묶음이 없으면 흔한 말과 숫자를 빼고 가장 긴 낱말을 고른다', () => {
  const phrases = topicPhrases(['2026', '소상공인', '혁신성장촉진자금', '신청', '방법']);
  assert.equal(pickMain(phrases, volumesOf([row('신청방법', 30), row('소상공인', 15710)]))?.text, '혁신성장촉진자금');
  // 숫자로 시작하는 묶음은 메인으로 삼지 않는다.
  assert.equal(pickMain(phrases, volumesOf([row('2026소상공인', 5000)]))?.text, '혁신성장촉진자금');
  assert.equal(pickMain(topicPhrases(['추천', '방법']), new Map()), null);
});

test('띄어쓰기: 붙여 쓴 키워드를 주제의 낱말로 띄어 쓴다', () => {
  assert.equal(respace('노트북도킹스테이션', ['도킹스테이션', '추천']), '노트북 도킹스테이션');
  assert.equal(respace('강남역근처맛집', ['강남역', '파스타', '맛집']), '강남역 근처 맛집');
  assert.equal(respace('혈압낮추는법', ['혈압', '낮추는', '음식']), '혈압 낮추는법');
  assert.equal(respace('고혈압', ['혈압']), '고혈압');
  assert.equal(respace('SSD도킹스테이션', ['도킹스테이션']), 'SSD 도킹스테이션');
});

test('서브 키워드: 주제의 낱말 둘이 든 연관 키워드를 먼저 고르고, 딴 주제의 말은 뺀다', () => {
  const words = ['카페', '창업', '비용'];
  const phrases = topicPhrases(words);
  const main = phrases[0]!;
  const related = [row('카페창업비용', 1610), row('카페매매', 3000), row('프랜차이즈카페창업', 900), row('카페창업컨설팅', 300), row('개인카페창업비용', 200), row('치킨집창업', 5000)];
  const subs = pickSubs(main, phrases, words, related, volumesOf(related));
  assert.deepEqual(subs, ['프랜차이즈 카페 창업', '카페 창업 컨설팅', '개인 카페 창업 비용']);
});

test('서브 키워드: 다른 숫자가 든 말, 거의 검색되지 않는 말, 띄어쓰기를 믿기 어려운 말은 뺀다', () => {
  const words = ['제주도', '3박4일', '여행', '코스'];
  const phrases = topicPhrases(words);
  const main = phrases.find((phrase) => phrase.text === '제주도 3박4일')!;
  const related = [row('제주도2박3일여행코스', 4000), row('제주도여행코스', 9000), row('제주도여행경비', 20), row('남제주도에좋은여행', 800)];
  const subs = pickSubs(main, phrases, words, related, volumesOf(related));
  assert.deepEqual(subs, ['제주도 여행 코스']);
});

test('서브 키워드: 다른 물음에서 받은 말은 메인의 첫 낱말이 있어야 쓴다', () => {
  const words = ['아이폰', '16', '배터리', '교체', '비용'];
  const phrases = topicPhrases(words);
  const main = phrases.find((phrase) => phrase.text === '아이폰 16 배터리')!;
  const extra = [row('자동차배터리교체비용', 9000), row('아이폰배터리교체', 7000)];
  const subs = pickSubs(main, phrases, words, [], volumesOf([...extra, row('배터리교체비용', 450)]), extra);
  assert.deepEqual(subs, ['아이폰 배터리 교체', '배터리 교체 비용']);
});

test('서브 키워드: 고를 것이 없어도 하나는 준다 (웹의 규칙은 서브 키워드가 하나는 있어야 한다)', () => {
  const words = ['도킹스테이션', '추천'];
  const phrases = topicPhrases(words);
  assert.equal(keywordKey(phrases[0]!.text), '도킹스테이션추천');
  assert.deepEqual(pickSubs(phrases[0]!, phrases, words, [], new Map()), ['도킹스테이션']);
  const one = topicPhrases(['도킹스테이션']);
  assert.deepEqual(pickSubs(one[0]!, one, ['도킹스테이션'], [], new Map()), ['도킹스테이션']);
  const single = topicPhrases(['혁신성장촉진자금', '소상공인']);
  const main = single.find((phrase) => phrase.text === '혁신성장촉진자금')!;
  assert.deepEqual(pickSubs(main, single, ['혁신성장촉진자금', '소상공인'], [], new Map()), ['소상공인']);
});

test('키워드 고르기: 네이버에 다섯 개씩 묻고, 메인 하나만 따로 한 번 더 묻는다', async () => {
  const asked: string[][] = [];
  const lookup = async (hints: string[]): Promise<KeywordRow[]> => {
    asked.push(hints);
    if (hints.length === 1 && hints[0] === '카페창업비용') return [row('카페창업비용', 1610), row('프랜차이즈카페창업', 900), row('카페창업컨설팅', 300)];
    return hints.map((hint) => row(hint, hint === '카페창업비용' ? 1610 : 50));
  };
  const got = await autoKeywords('카페 창업 비용', lookup);
  assert.ok(asked.every((hints) => hints.length <= 5 && hints.every((hint) => !/\s/.test(hint))));
  assert.deepEqual(asked.at(-1), ['카페창업비용']);
  assert.deepEqual(got, { main: '카페 창업 비용', mainVolume: 1610, subs: ['프랜차이즈 카페 창업', '카페 창업 컨설팅'] });
  assert.equal(asked.length, 3);
  assert.equal(await autoKeywords('  !!  ', lookup), null);
});

test('키워드 고르기: 네이버에 묻지 못하면 주제의 낱말로 고른다', () => {
  assert.deepEqual(wordKeywords('카페 창업 비용'), { main: '카페 창업', mainVolume: null, subs: ['창업 비용'] });
  assert.deepEqual(wordKeywords('아이폰 16 배터리 교체 비용'), { main: '아이폰 16 배터리', mainVolume: null, subs: ['배터리 교체 비용'] });
  assert.deepEqual(wordKeywords('도킹스테이션 추천'), { main: '도킹스테이션', mainVolume: null, subs: ['도킹스테이션 추천'] });
  assert.deepEqual(wordKeywords('도킹스테이션'), { main: '도킹스테이션', mainVolume: null, subs: ['도킹스테이션'] });
  assert.deepEqual(wordKeywords('추천 방법'), { main: '추천 방법', mainVolume: null, subs: ['추천 방법'] });
  assert.equal(wordKeywords('   '), null);
});
