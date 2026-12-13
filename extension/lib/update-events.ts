// 크롬이 보내는 새 버전 소식을 저장소에 적는다. 배경 코드(entrypoints/background.ts)가 부른다.
// 무엇을 적을지는 lib/update.ts 의 규칙이 정한다. 적어 둔 것은 화면(update-notice.ts)이 읽는다.
import { clearPendingUpdate, loadUpdateNote, savePendingUpdate, saveUpdateNote } from './store.ts';
import { isVersion, nextNote } from './update.ts';

/**
 * 크롬이 새 버전을 받아 왔는데 확장이 쓰이는 중이라(패널이 열려 있어서) 바로 바꾸지 못했을 때.
 * 적어 두면 패널이 "새 버전이 준비됐어요"를 보여 준다. 패널을 닫아 두면 크롬이 알아서 바꾼다.
 */
export async function noteUpdateReady(version: string): Promise<void> {
  if (isVersion(version)) await savePendingUpdate({ version });
}

/**
 * 확장이 새로 깔리거나 바뀌었을 때. 받아 둔 새 버전은 이제 지난 일이니 지운다.
 * 버전이 올랐으면 "새 버전으로 바뀌었어요" 안내를 남긴다. 처음 깔았을 때와, 같은 버전을 다시 불러왔을 때는 남기지 않는다.
 */
export async function noteInstalled(reason: string, previousVersion: string | undefined, current: string): Promise<void> {
  await clearPendingUpdate();
  if (reason !== 'update' || !previousVersion) return;
  const note = nextNote(await loadUpdateNote(), previousVersion, current);
  if (note) await saveUpdateNote(note);
}
