// 새 버전 알림에 쓰는 규칙. 배경 코드와 화면이 함께 쓴다. 크롬 기능은 여기서 부르지 않는다.
//
// 크롬은 스토어에서 새 버전을 알아서 받아 온다 (켤 때, 그 뒤로 몇 시간마다 확인한다).
// 다만 확장이 쉬고 있을 때만 새 버전으로 바꾼다. 사이드 패널이 열려 있으면 기다린다.
// 그래서 두 가지를 알려 준다.
//   1. 새 버전을 받아 두었는데 패널이 열려 있어 아직 바뀌지 않았을 때: "새 버전이 준비됐어요" (PendingUpdate)
//   2. 새 버전으로 바뀐 뒤 패널을 처음 열었을 때: "새 버전으로 바뀌었어요"와 바뀐 점 (UpdateNote)
// 스토어에서 심사 중인 버전은 알 수 없다. 크롬이 새 버전을 받아 온 뒤에만 안다.

/** 한 버전에서 바뀐 점. 목록은 lib/release-notes.ts 에 있다 */
export interface ReleaseNote {
  version: string;
  lines: string[];
}

/** 받아 두었지만 아직 바뀌지 않은 새 버전 */
export interface PendingUpdate {
  version: string;
}

/** 새 버전으로 바뀐 뒤 한 번 보여 줄 안내: 어느 버전에서 어느 버전으로 바뀌었는지 */
export interface UpdateNote {
  from: string;
  to: string;
}

/** '0.14.1' → [0, 14, 1]. 뒤에 붙은 글자는 버린다 ('0.14.1 (미리보기)'). 버전이 아니면 빈 배열 */
export function versionParts(text: string): number[] {
  const found = /^\s*(\d+(?:\.\d+){0,3})(?![.\d])/.exec(text)?.[1];
  return found ? found.split('.').map(Number) : [];
}

export const isVersion = (text: unknown): text is string => typeof text === 'string' && versionParts(text).length > 0;

/** 뒤에 붙은 글자를 뗀 버전 글자 */
export const cleanVersion = (text: string): string => versionParts(text).join('.');

/** a가 b보다 새 버전이면 1, 같으면 0, 옛 버전이면 -1. 빠진 자리는 0으로 친다 (1.2 는 1.2.0 과 같다) */
export function compareVersions(a: string, b: string): number {
  const left = versionParts(a);
  const right = versionParts(b);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

/** 받아 둔 새 버전 가운데 알려 줄 것. 지금 버전보다 새것일 때만 알려 준다 (이미 바뀌었으면 남은 기록일 뿐이다) */
export function pendingToShow(saved: unknown, current: string): string | null {
  const version = (saved as Partial<PendingUpdate> | null)?.version;
  return isVersion(version) && compareVersions(version, current) > 0 ? cleanVersion(version) : null;
}

/** 바뀐 뒤에 보여 줄 안내. 지금 버전으로 바뀐 기록일 때만 보여 준다 */
export function noteToShow(saved: unknown, current: string): UpdateNote | null {
  const note = saved as Partial<UpdateNote> | null;
  if (!note || !isVersion(note.from) || !isVersion(note.to)) return null;
  if (compareVersions(note.to, current) !== 0 || compareVersions(note.from, note.to) >= 0) return null;
  return { from: cleanVersion(note.from), to: cleanVersion(note.to) };
}

/**
 * 확장이 새 버전으로 바뀌었을 때 남길 안내. 버전이 오르지 않았으면(같은 버전을 다시 불러왔으면) 남기지 않는다.
 * 아직 읽지 않은 안내가 있으면 그때의 옛 버전을 이어받는다. 한 번도 읽지 않은 채 두 번 바뀌어도 바뀐 점을 다 보여 주려는 것이다.
 */
export function nextNote(unread: unknown, previous: string, current: string): UpdateNote | null {
  if (!isVersion(previous) || !isVersion(current) || compareVersions(previous, current) >= 0) return null;
  const older = (unread as Partial<UpdateNote> | null)?.from;
  const from = isVersion(older) && compareVersions(older, previous) < 0 ? older : previous;
  return { from: cleanVersion(from), to: cleanVersion(current) };
}

/**
 * from 보다 새롭고 to 까지인 버전의 바뀐 점을 새것부터 모은다.
 * 너무 많으면 앞의 limit 줄만 주고, 나머지가 몇 줄인지 알려 준다.
 */
export function notesBetween(notes: ReleaseNote[], from: string, to: string, limit = 6): { lines: string[]; more: number } {
  const all = notes
    .filter((note) => compareVersions(note.version, from) > 0 && compareVersions(note.version, to) <= 0)
    .sort((a, b) => compareVersions(b.version, a.version))
    .flatMap((note) => note.lines);
  return { lines: all.slice(0, limit), more: Math.max(0, all.length - limit) };
}
