import { browser } from 'wxt/browser';
import { refreshStaleModels, upgradeDefaults } from '../../lib/llm/refresh';
import { onStoreChange } from '../../lib/store';
import { h } from './dom';
import { createFillSection } from './fill-section';
import type { PreparedImage } from '../../lib/editor/image-file';
import { createReaderSection } from './reader-section';
import { createResearchSection } from './research-section';
import { createReviewSection } from './review-section';
import { createSeoSection } from './seo-section';
import { createSettingsSection } from './settings-section';
import { readSetup, type SetupTarget } from './setup-section';
import { createUpdateNotice } from './update-notice';
import { createVoiceSection } from './voice-section';
import { createWriteSection, type WriteView } from './write-section';

// 사이드 패널 화면. 맨 위에 단계 띠가 있고, 나머지 화면은 [더 보기] 안에 있다.
// 단계 띠 바로 아래에는 새 버전 알림이 나올 때가 있다 (update-notice.ts). 어느 화면에서나 보인다.
//
// 단계 띠: 글 하나를 만들어 네이버에 넣기까지의 차례
//   1 주제    주제를 적고 글 만들기 (write-section.ts 의 주제 화면). 처음에는 준비 화면이 나온다 (setup-section.ts)
//   2 글      만든 글 읽기, 제목 고르기 (write-section.ts 의 글 화면)
//   3 넣기    만든 글을 네이버 글쓰기 화면에 넣기 (fill-section.ts), 에디터 점검 (reader-section.ts)
//
// 더 보기
//   자료        네이버에서 키워드의 검색 수, 블로그 글, 뉴스 찾기 (research-section.ts)
//   사진 리뷰   내가 찍은 제품 사진과 메모로 리뷰 글 만들기 (review-section.ts)
//   SEO 8단계   프롬프트 8개를 차례로 돌려 글 만들기 (seo-section.ts)
//   내 말투     내 글 모으기, 말투 카드 (voice-section.ts)
//   설정        프롬프트 묶음, AI 키 (settings-section.ts)

type TabId = 'research' | 'write' | 'review' | 'seo' | 'fill' | 'voice' | 'settings';
type StepId = WriteView | 'fill';

const STEPS: { id: StepId; label: string; tab: TabId }[] = [
  { id: 'topic', label: '주제', tab: 'write' },
  { id: 'post', label: '글', tab: 'write' },
  { id: 'fill', label: '넣기', tab: 'fill' },
];

const MORE: { id: TabId; label: string }[] = [
  { id: 'research', label: '자료' },
  { id: 'review', label: '사진 리뷰' },
  { id: 'seo', label: 'SEO 8단계' },
  { id: 'voice', label: '내 말투' },
  { id: 'settings', label: '설정' },
];

const ALL_TABS: TabId[] = ['write', 'fill', ...MORE.map((tab) => tab.id)];

const TAB_MEMORY = 'blogStudioTab';
const MORE_MEMORY = 'blogStudioMore';

const recall = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const keep = (key: string, value: string): void => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // 기억하지 못해도 쓰는 데는 문제없다
  }
};

const app = document.getElementById('app') as HTMLElement;
const stage = document.querySelector('.stage');
if (stage) stage.textContent = `시험판 · 버전 ${browser.runtime.getManifest().version}`;

const stepButtons = new Map<StepId, HTMLButtonElement>();
const moreButtons = new Map<TabId, HTMLButtonElement>();
const panels = new Map<TabId, HTMLElement>();

let current: TabId = 'write';
/** 글쓰기 화면에서 보고 있던 것: 주제를 적는 화면, 만든 글을 읽는 화면 */
let writeView: WriteView = 'topic';
/** 처음 준비 화면에서 설정으로 넘어와 있는지. 그 일이 끝나면 준비 화면으로 돌려보낸다 */
let setupTrip: SetupTarget | null = null;

const moreRow = h('div', { class: 'more-row' });
const moreToggle = h('button', { type: 'button', class: 'more-toggle' }, '더 보기');
/** 사람이 [더 보기]를 펴 두었는지. 펴 두었으면 다음에도 펴져 있다 */
let moreWanted = recall(MORE_MEMORY) === '1';

function setMore(open: boolean): void {
  moreRow.hidden = !open;
  moreToggle.setAttribute('aria-expanded', String(open));
  moreToggle.classList.toggle('on', open);
  // 줄이 늘거나 줄었으니 높이를 바로 다시 잰다. 이 바로 뒤에 화면을 그 자리로 옮기는 일이 있다 (openSetup).
  noteTabsHeight();
}

function show(id: TabId, view?: WriteView): void {
  if (id !== 'settings') setupTrip = null;
  current = id;
  if (id === 'write') {
    if (view) writeView = view;
    write.setView(writeView);
  }
  const step: StepId | null = id === 'write' ? writeView : id === 'fill' ? 'fill' : null;
  for (const [stepId, button] of stepButtons) {
    button.classList.toggle('active', stepId === step);
    if (stepId === step) button.setAttribute('aria-current', 'step');
    else button.removeAttribute('aria-current');
  }
  for (const [tabId, button] of moreButtons) button.classList.toggle('active', tabId === id);
  for (const tabId of ALL_TABS) {
    const panel = panels.get(tabId);
    if (panel) panel.hidden = tabId !== id;
  }
  // 더 보기 안의 화면을 보고 있으면, 어디에 있는지 보이게 그 줄을 펴 둔다. (사람이 펴 둔 것으로 치지는 않는다)
  setMore(moreWanted || moreButtons.has(id));
  keep(TAB_MEMORY, id);
  window.scrollTo({ top: 0 });
}

const openSettings = () => show('settings');

/** 처음 준비 화면에서 누른 일을 하러 설정의 그 자리로 간다 */
const openSetup = (target: SetupTarget) => {
  show('settings');
  setupTrip = target;
  panels.get('settings')?.querySelector(`[data-setup="${target}"]`)?.scrollIntoView({ block: 'start' });
};

const fill = createFillSection({ openSettings });
const sendToFill = (title: string, body: string, images?: Map<string, PreparedImage>) => {
  fill.setContent(title, body, images);
  show('fill');
};

const seo = createSeoSection({ sendToFill, openSettings });

const write = createWriteSection({
  sendToFill,
  openSettings,
  openSetup,
  openResearch: () => show('research'),
  // 주제 화면에서 SEO 8단계로 만들던 글을 SEO 화면에서 연다 (멈춘 곳부터 잇거나, 단계별 결과를 볼 때).
  openSeo: (runId) => {
    show('seo');
    void seo.openRun(runId);
  },
  // 글을 다 만들면 글 화면으로 넘긴다. 다른 화면을 보고 있으면 끌고 오지 않고, 돌아왔을 때 그 화면이 보이게만 해 둔다.
  showView: (view) => {
    if (current === 'write') show('write', view);
    else writeView = view;
  },
});

panels.set('research', createResearchSection({ openSettings, openWrite: () => show('write', 'topic') }));
panels.set('write', write.element);
panels.set('review', createReviewSection({ sendToFill, openSettings }));
panels.set('seo', seo.element);
panels.set('fill', h('div', { class: 'stack' }, fill.element, createReaderSection()));
panels.set('voice', createVoiceSection({ openSettings }));
panels.set('settings', createSettingsSection());

const stepRow = h('div', { class: 'steps-row' },
  ...STEPS.map((step, index) => {
    const button = h('button', { type: 'button', class: 'step' }, h('span', { class: 'step-no' }, String(index + 1)), step.label);
    button.addEventListener('click', () => (step.id === 'fill' ? show('fill') : show('write', step.id)));
    stepButtons.set(step.id, button);
    return button;
  }),
  moreToggle,
);

for (const tab of MORE) {
  const button = h('button', { type: 'button', class: 'tab' }, tab.label);
  button.addEventListener('click', () => show(tab.id));
  moreButtons.set(tab.id, button);
  moreRow.append(button);
}
moreToggle.addEventListener('click', () => {
  moreWanted = moreRow.hidden;
  keep(MORE_MEMORY, moreWanted ? '1' : '');
  setMore(moreWanted);
});

const tabBar = h('nav', { class: 'tabs' }, stepRow, moreRow);

app.append(tabBar, createUpdateNotice(), ...ALL_TABS.map((tab) => panels.get(tab) as HTMLElement));

// 탭 줄의 높이를 알려 둔다. 자료 탭 안의 작은 탭이 이 줄 바로 아래에 붙어 있게 하는 데 쓴다.
// [더 보기]를 펴거나 패널이 좁아서 줄이 늘면 높이가 달라지므로, 바뀔 때마다 다시 잰다.
function noteTabsHeight(): void {
  document.documentElement.style.setProperty('--tabs-h', `${tabBar.offsetHeight}px`);
}
new ResizeObserver(noteTabsHeight).observe(tabBar);

const remembered = recall(TAB_MEMORY);
show(ALL_TABS.some((tab) => tab === remembered) ? (remembered as TabId) : 'write');
noteTabsHeight();

// 처음 준비 화면에서 설정으로 넘어와 그 일을 끝냈으면(프롬프트를 받았거나 AI 키를 넣었으면) 준비 화면으로 돌아간다.
// 다음에 할 일이 거기에 보인다. 설정을 직접 열어서 한 일에는 끼어들지 않는다.
onStoreChange(['pack', 'aiKeys'], () => {
  void (async () => {
    const trip = setupTrip;
    if (!trip || current !== 'settings') return;
    const state = await readSetup();
    if (setupTrip !== trip || current !== 'settings') return;
    if (trip === 'login' ? state.hasPack : state.hasAi) show('write', 'topic');
  })();
});

// 추천 모델이 바뀌었으면, 전에 자동으로 골라진 모델을 새 추천으로 한 번 옮겨 준다.
// 그다음 받은 지 오래된 모델 목록을 새로 받는다 (새 모델이 보이고, 꺼진 모델은 빠진다). 둘 다 돈이 들지 않는다.
void upgradeDefaults()
  .catch(() => [])
  .then(() => refreshStaleModels())
  .catch(() => undefined);
