// 새 버전 알림. 단계 띠 바로 아래에 있어서 어느 화면에서나 보인다. 알릴 것이 없으면 아무것도 보이지 않는다.
//   1. "새 버전이 준비됐어요": 크롬이 새 버전을 받아 왔는데 패널이 열려 있어 아직 바꾸지 못했을 때.
//      패널을 닫아 두면 크롬이 알아서 바꾼다. [지금 바꾸기]를 누르면 확장을 새로 시작해서 바로 바꾼다.
//   2. "새 버전으로 바뀌었어요": 바뀐 뒤 패널을 처음 열었을 때. 바뀐 점을 보여 주고, [알겠어요]를 누르면 사라진다.
// 소식은 배경 코드(background.ts)가 저장소에 적어 둔다. 규칙은 lib/update.ts, 바뀐 점 목록은 lib/release-notes.ts.
import { browser } from 'wxt/browser';
import { RELEASE_NOTES } from '../../lib/release-notes';
import { clearUpdateNote, loadPendingUpdate, loadUpdateNote, onStoreChange } from '../../lib/store';
import { notesBetween, noteToShow, pendingToShow, type PendingUpdate } from '../../lib/update';
import { h } from './dom';

export function createUpdateNotice(): HTMLElement {
  const current = browser.runtime.getManifest().version;
  /** 패널이 열려 있는 동안 크롬에게서 직접 들은 새 버전. 저장소에 적히기 전에도 바로 보여 주려고 둔다 */
  let heard: PendingUpdate | null = null;

  // ───────── 1. 새 버전이 준비됐어요 ─────────
  const readyTitle = h('p', { class: 'update-title' });
  const reloadButton = h('button', { type: 'button', class: 'primary' }, '지금 바꾸기');
  const ready = h('section', { class: 'card update' },
    readyTitle,
    h('p', { class: 'hint' }, '이 패널을 닫아 두면 알아서 바뀌어요. 지금 바꾸려면 아래 버튼을 눌러 주세요. 누르면 패널이 닫히니, 확장 아이콘을 눌러 다시 열어 주세요.'),
    h('p', { class: 'hint small' }, '글을 만들거나 네이버에 넣는 중이면 끝난 뒤에 눌러 주세요. 만든 글은 [2 글]의 목록에 남아 있어요. 넣기 화면에 올려 둔 글과 사진은 다시 가져와야 해요.'),
    h('div', { class: 'buttons' }, reloadButton),
  );
  reloadButton.addEventListener('click', () => {
    reloadButton.disabled = true;
    // 확장을 새로 시작한다. 받아 둔 새 버전이 이때 들어온다.
    browser.runtime.reload();
  });

  // ───────── 2. 새 버전으로 바뀌었어요 ─────────
  const doneTitle = h('p', { class: 'update-title' });
  const doneLines = h('ul', { class: 'update-lines' });
  const closeButton = h('button', { type: 'button' }, '알겠어요');
  const done = h('section', { class: 'card update' }, doneTitle, doneLines, h('div', { class: 'buttons' }, closeButton));
  closeButton.addEventListener('click', () => {
    done.hidden = true;
    root.hidden = ready.hidden;
    void clearUpdateNote().catch((err: unknown) => console.error('새 버전 안내 지우기 실패:', err));
  });

  const root = h('div', { class: 'stack', role: 'status' }, ready, done);
  ready.hidden = true;
  done.hidden = true;
  root.hidden = true;

  let turn = 0;
  async function draw(): Promise<void> {
    const mine = ++turn;
    const [pending, saved] = await Promise.all([loadPendingUpdate(), loadUpdateNote()]);
    if (mine !== turn) return;

    const version = pendingToShow(heard, current) ?? pendingToShow(pending, current);
    ready.hidden = !version;
    if (version) readyTitle.textContent = `새 버전(${version})이 준비됐어요.`;

    const note = noteToShow(saved, current);
    done.hidden = !note;
    if (note) {
      doneTitle.textContent = `새 버전(${note.to})으로 바뀌었어요.`;
      const { lines, more } = notesBetween(RELEASE_NOTES, note.from, note.to);
      doneLines.replaceChildren(
        ...lines.map((line) => h('li', null, line)),
        ...(more > 0 ? [h('li', null, `그 밖에 ${more}가지가 더 바뀌었어요.`)] : []),
      );
      doneLines.hidden = lines.length === 0;
    }

    root.hidden = ready.hidden && done.hidden;
  }

  // 패널이 열려 있는 동안 새 버전을 받아 오면 바로 알려 준다. 배경 코드도 같은 소식을 저장소에 적는다
  // (패널을 닫았다가 다시 열어도 보이게). 둘 가운데 먼저 온 것으로 그린다.
  browser.runtime.onUpdateAvailable?.addListener((details) => {
    heard = { version: details.version };
    void draw();
  });
  onStoreChange(['pendingUpdate', 'updateNote'], () => void draw());
  void draw();

  return root;
}
