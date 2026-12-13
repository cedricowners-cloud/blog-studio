// 크롬이 보내는 새 버전 소식을 저장소에 적는 일 (lib/update-events.ts)을 가짜 저장소로 시험한다.
// 적힌 것을 화면이 쓰는 규칙(pendingToShow, noteToShow)으로 다시 읽어, 알림이 뜰지까지 본다.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const store: Record<string, unknown> = {};
const asList = (key: string | string[]) => (Array.isArray(key) ? key : [key]);
(globalThis as any).chrome = {
  runtime: { id: 'test' },
  storage: {
    local: {
      get: async (key: string | string[]) => Object.fromEntries(asList(key).filter((k) => k in store).map((k) => [k, structuredClone(store[k])])),
      set: async (values: Record<string, unknown>) => void Object.assign(store, structuredClone(values)),
      remove: async (key: string | string[]) => {
        for (const k of asList(key)) delete store[k];
      },
    },
  },
};

const { clearUpdateNote, loadPendingUpdate, loadUpdateNote } = await import('../lib/store.ts');
const { noteInstalled, noteUpdateReady } = await import('../lib/update-events.ts');
const { noteToShow, pendingToShow } = await import('../lib/update.ts');

beforeEach(() => {
  for (const key of Object.keys(store)) delete store[key];
});

test('새 버전을 받아 두면 "준비됐어요"가 뜬다', async () => {
  await noteUpdateReady('0.14.2');
  assert.equal(pendingToShow(await loadPendingUpdate(), '0.14.1'), '0.14.2');
  // 버전이 아닌 값은 적지 않는다
  for (const key of Object.keys(store)) delete store[key];
  await noteUpdateReady('');
  assert.deepEqual(store, {});
});

test('새 버전으로 바뀌면 "준비됐어요"는 사라지고 "바뀌었어요"가 뜬다', async () => {
  await noteUpdateReady('0.14.2');
  await noteInstalled('update', '0.14.1', '0.14.2');
  assert.equal(pendingToShow(await loadPendingUpdate(), '0.14.2'), null);
  assert.deepEqual(noteToShow(await loadUpdateNote(), '0.14.2'), { from: '0.14.1', to: '0.14.2' });
});

test('알림 기능이 없던 옛 버전에서 올라와도 "바뀌었어요"가 뜬다', async () => {
  await noteInstalled('update', '0.12.3', '0.14.1');
  assert.deepEqual(noteToShow(await loadUpdateNote(), '0.14.1'), { from: '0.12.3', to: '0.14.1' });
});

test('처음 깔았을 때와 같은 버전을 다시 불러왔을 때는 안내를 남기지 않는다', async () => {
  await noteInstalled('install', undefined, '0.14.1');
  assert.deepEqual(store, {});
  await noteInstalled('update', '0.14.1', '0.14.1');
  assert.deepEqual(store, {});
  await noteInstalled('chrome_update', undefined, '0.14.1');
  assert.deepEqual(store, {});
});

test('안내를 읽지 않은 채 한 번 더 바뀌면, 처음의 옛 버전부터 바뀐 점을 보여 준다', async () => {
  await noteInstalled('update', '0.12.3', '0.14.1');
  await noteInstalled('update', '0.14.1', '0.14.2');
  assert.deepEqual(noteToShow(await loadUpdateNote(), '0.14.2'), { from: '0.12.3', to: '0.14.2' });
});

test('안내를 닫은 뒤에 바뀌면 그 버전부터만 보여 준다', async () => {
  await noteInstalled('update', '0.12.3', '0.14.1');
  await clearUpdateNote();
  assert.equal(noteToShow(await loadUpdateNote(), '0.14.1'), null);
  await noteInstalled('update', '0.14.1', '0.14.2');
  assert.deepEqual(noteToShow(await loadUpdateNote(), '0.14.2'), { from: '0.14.1', to: '0.14.2' });
});
