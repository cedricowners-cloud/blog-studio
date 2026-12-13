// 새 버전 알림의 규칙 (lib/update.ts)과 바뀐 점 목록 (lib/release-notes.ts). 크롬은 부르지 않는다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { RELEASE_NOTES } from '../lib/release-notes.ts';
import { cleanVersion, compareVersions, isVersion, nextNote, notesBetween, noteToShow, pendingToShow, versionParts, type ReleaseNote } from '../lib/update.ts';

const here = dirname(fileURLToPath(import.meta.url));
const packageVersion = (JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8')) as { version: string }).version;

test('버전 글자를 숫자로 읽는다', () => {
  assert.deepEqual(versionParts('0.14.1'), [0, 14, 1]);
  assert.deepEqual(versionParts('1.2'), [1, 2]);
  // 미리보기는 버전 뒤에 글자를 붙인다
  assert.deepEqual(versionParts('0.14.1 (미리보기)'), [0, 14, 1]);
  assert.equal(cleanVersion('0.14.1 (미리보기)'), '0.14.1');
  assert.deepEqual(versionParts(''), []);
  assert.deepEqual(versionParts('새 버전'), []);
  // 크롬의 버전은 숫자 네 자리까지다
  assert.deepEqual(versionParts('1.2.3.4.5'), []);
  assert.equal(isVersion('0.14.1'), true);
  assert.equal(isVersion('v0.14.1'), false);
  assert.equal(isVersion(undefined), false);
  assert.equal(isVersion(14), false);
});

test('버전을 견준다', () => {
  assert.equal(compareVersions('0.14.1', '0.14.0'), 1);
  assert.equal(compareVersions('0.14.0', '0.14.1'), -1);
  assert.equal(compareVersions('0.14.0', '0.14.0'), 0);
  // 글자가 아니라 숫자로 견준다
  assert.equal(compareVersions('0.14.0', '0.9.9'), 1);
  assert.equal(compareVersions('0.100.0', '0.99.0'), 1);
  assert.equal(compareVersions('1.0.0', '0.99.99'), 1);
  // 빠진 자리는 0이다
  assert.equal(compareVersions('1.2', '1.2.0'), 0);
  assert.equal(compareVersions('1.2.0.1', '1.2'), 1);
  assert.equal(compareVersions('0.14.1 (미리보기)', '0.14.1'), 0);
});

test('받아 둔 새 버전은 지금 버전보다 새것일 때만 알려 준다', () => {
  assert.equal(pendingToShow({ version: '0.14.2' }, '0.14.1'), '0.14.2');
  assert.equal(pendingToShow({ version: '0.15.0' }, '0.14.1 (미리보기)'), '0.15.0');
  // 이미 그 버전으로 바뀌었으면 남은 기록일 뿐이다
  assert.equal(pendingToShow({ version: '0.14.1' }, '0.14.1'), null);
  assert.equal(pendingToShow({ version: '0.14.0' }, '0.14.1'), null);
  assert.equal(pendingToShow(null, '0.14.1'), null);
  assert.equal(pendingToShow({}, '0.14.1'), null);
  assert.equal(pendingToShow({ version: 15 }, '0.14.1'), null);
  assert.equal(pendingToShow('0.15.0', '0.14.1'), null);
});

test('바뀐 뒤의 안내는 지금 버전으로 바뀐 기록일 때만 보여 준다', () => {
  assert.deepEqual(noteToShow({ from: '0.12.3', to: '0.14.1' }, '0.14.1'), { from: '0.12.3', to: '0.14.1' });
  assert.deepEqual(noteToShow({ from: '0.12.3', to: '0.14.1' }, '0.14.1 (미리보기)'), { from: '0.12.3', to: '0.14.1' });
  // 다른 버전으로 바뀐 기록
  assert.equal(noteToShow({ from: '0.12.3', to: '0.14.0' }, '0.14.1'), null);
  // 버전이 오르지 않은 기록
  assert.equal(noteToShow({ from: '0.14.1', to: '0.14.1' }, '0.14.1'), null);
  assert.equal(noteToShow({ from: '0.15.0', to: '0.14.1' }, '0.14.1'), null);
  assert.equal(noteToShow(null, '0.14.1'), null);
  assert.equal(noteToShow({ to: '0.14.1' }, '0.14.1'), null);
});

test('새 버전으로 바뀌면 안내를 남긴다', () => {
  assert.deepEqual(nextNote(null, '0.12.3', '0.14.1'), { from: '0.12.3', to: '0.14.1' });
  // 같은 버전을 다시 불러온 것은 바뀐 것이 아니다 (개발할 때 [새로 고침])
  assert.equal(nextNote(null, '0.14.1', '0.14.1'), null);
  assert.equal(nextNote(null, '0.14.2', '0.14.1'), null);
  assert.equal(nextNote(null, '', '0.14.1'), null);
});

test('읽지 않은 안내가 있으면 그때의 옛 버전을 이어받는다', () => {
  // 0.12.3 → 0.14.0 안내를 읽지 않은 채 0.14.1 로 바뀌었다
  assert.deepEqual(nextNote({ from: '0.12.3', to: '0.14.0' }, '0.14.0', '0.14.1'), { from: '0.12.3', to: '0.14.1' });
  // 읽지 않은 안내가 더 새것이면 쓰지 않는다
  assert.deepEqual(nextNote({ from: '0.14.0', to: '0.14.1' }, '0.13.0', '0.14.1'), { from: '0.13.0', to: '0.14.1' });
  assert.deepEqual(nextNote({ from: '엉뚱한 값' }, '0.14.0', '0.14.1'), { from: '0.14.0', to: '0.14.1' });
});

const SAMPLE: ReleaseNote[] = [
  { version: '0.3.0', lines: ['셋-가', '셋-나'] },
  { version: '0.1.0', lines: ['하나'] },
  { version: '0.2.0', lines: ['둘'] },
];

test('옛 버전보다 새롭고 지금 버전까지인 바뀐 점을 새것부터 모은다', () => {
  assert.deepEqual(notesBetween(SAMPLE, '0.1.0', '0.3.0'), { lines: ['셋-가', '셋-나', '둘'], more: 0 });
  assert.deepEqual(notesBetween(SAMPLE, '0.2.0', '0.3.0'), { lines: ['셋-가', '셋-나'], more: 0 });
  // 지금 버전보다 새로운 항목은 넣지 않는다
  assert.deepEqual(notesBetween(SAMPLE, '0.0.1', '0.2.0'), { lines: ['둘', '하나'], more: 0 });
  // 그 사이에 적어 둔 것이 없으면 빈 목록
  assert.deepEqual(notesBetween(SAMPLE, '0.3.0', '0.3.1'), { lines: [], more: 0 });
});

test('바뀐 점이 많으면 앞의 몇 줄만 주고 나머지 수를 알려 준다', () => {
  assert.deepEqual(notesBetween(SAMPLE, '0.0.1', '0.3.0', 2), { lines: ['셋-가', '셋-나'], more: 2 });
  assert.deepEqual(notesBetween(SAMPLE, '0.0.1', '0.3.0', 4), { lines: ['셋-가', '셋-나', '둘', '하나'], more: 0 });
});

test('바뀐 점 목록은 새 버전부터 차례로 적혀 있고, 빈 항목이 없다', () => {
  assert.ok(RELEASE_NOTES.length > 0);
  for (const note of RELEASE_NOTES) {
    assert.ok(isVersion(note.version) && cleanVersion(note.version) === note.version, `버전 글자가 이상해요: ${note.version}`);
    assert.ok(note.lines.length > 0, `${note.version}에 적은 것이 없어요`);
    for (const line of note.lines) assert.ok(line.trim().length > 0 && line.length <= 80, `${note.version}의 줄이 비었거나 너무 길어요 (80자까지)`);
  }
  const versions = RELEASE_NOTES.map((note) => note.version);
  versions.slice(1).forEach((version, index) => {
    const above = versions[index] ?? '';
    assert.equal(compareVersions(above, version), 1, `${above} 다음에 ${version}: 새 버전이 위에 오게, 겹치지 않게 적어 주세요`);
  });
});

test('지금 버전의 바뀐 점이 적혀 있다', () => {
  const newest = RELEASE_NOTES[0]?.version;
  assert.equal(
    newest,
    packageVersion,
    `package.json 의 버전은 ${packageVersion}인데 lib/release-notes.ts 의 맨 위는 ${newest}이에요. ` +
      '버전을 올렸으면 lib/release-notes.ts 맨 위에 그 버전에서 바뀐 점을 한 줄 적어 주세요.',
  );
});
