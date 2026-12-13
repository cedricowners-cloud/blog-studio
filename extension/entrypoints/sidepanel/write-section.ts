import { llmGenerate, resolveMaxTokens } from '../../lib/llm/client';
import { PROVIDER_GUIDES } from '../../lib/llm/providers';
import { hasAdKeys, keywordTool } from '../../lib/naver/api';
import { autoKeywords, coreWords, keywordKey, topicWords, wordKeywords, type AutoKeywords } from '../../lib/naver/pick';
import type { PackSeoStep, PromptPack } from '../../lib/prompts/pack';
import { createRun, runAll, stepsOf, type AutoOutcome, type AutoSettings, type SeoRun } from '../../lib/seo/engine';
import { autoCallCount, seoPost } from '../../lib/seo/to-post';
import {
  addUsage,
  EMPTY_BASKET,
  loadBasket,
  loadHistory,
  loadNaverKeys,
  loadPack,
  loadSeoAutoForm,
  loadVoice,
  loadWriteForm,
  onStoreChange,
  pushHistory,
  saveBasket,
  saveSeoAutoForm,
  saveSeoRun,
  saveWriteForm,
  type ReadyAi,
  type ResearchBasket,
  type WrittenPost,
} from '../../lib/store';
import type { AxiomFailedItem } from '../../lib/writer/axiom-validator';
import { buildWritePrompt, canUseNews, checkInput, findMethod, hasBodyFormat } from '../../lib/writer/prompt-builder';
import { explainFailure, fixNote } from '../../lib/writer/read-answer';
import { run, type LoopResult } from '../../lib/writer/retry-loop';
import {
  AWARENESS_LEVELS,
  JTBD_TYPES,
  SEARCH_INTENTS,
  type AwarenessLevel,
  type BlogGenerationInput,
  type JtbdType,
  type SearchIntent,
} from '../../lib/writer/types';
import { createAiPicker } from './ai-picker';
import { errorText, field, guarded, h, num, option, seconds, setMessage } from './dom';
import { answerChoiceLists, claimSeoRun, createSeoChat, prepareVoice, SEO_ANSWER_DEFAULTS } from './seo-auto';
import { createSetupCard, setupDone, type SetupState, type SetupTarget } from './setup-section';

// 글쓰기 화면: 글쓰기 방식 6개 중 하나로 글을 만든다. 웹의 "글 생성"과 같은 프롬프트, 같은 검사를 쓴다.
// 프롬프트 맨 뒤에는 확장에만 있는 본문 서식 안내가 붙는다 (줄 나누기, 꾸밈 표시).
// 다른 점: AI를 내 키로 직접 부른다. 업종 설정과 상위 글 조사는 아직 없다 (로그인을 붙인 뒤에 넣는다).
//
// 쓰는 길은 둘이다 (주제 아래의 "어떻게 쓸까요?").
//   빠르게 쓰기      위의 방식 6개 중 하나로 한 번에 쓴다.
//   SEO 8단계로 쓰기  SEO 화면(seo-section.ts)의 "한 번에 끝까지"와 같은 일을 여기서 시작한다.
//                    SEO 프롬프트는 검색어(메인 키워드) 하나만 받는다. 주제를 그대로 그 검색어로 쓴다.
//                    (주제에서 고른 키워드만 넣으면 "법인 전환 절차"가 "법인 전환"이 되어 쓰려던 뜻이 빠진다.)
//                    끝나면 본문 단계의 결과를 글 화면에 보여 준다 (lib/seo/to-post.ts). 중간에 멈추면 SEO 화면에서 잇는다.
//
// 화면은 둘로 나뉜다 (단계 띠의 1 주제, 2 글. main.ts).
//   주제 화면  주제만 적고 [글 만들기]를 누른다. 방식, 키워드, 독자 같은 칸은 [자세히 정하기] 안에 있다.
//              키워드 칸이 비어 있으면 주제를 보고 골라 준다 (lib/naver/pick.ts). 고른 것은 화면에 보여 주고 바꿀 수 있다.
//   글 화면    만든 글을 읽고, 제목을 고르고, 넣기 단계로 보낸다. 전에 만든 글도 여기서 다시 연다.
// 프롬프트나 AI 키가 아직 없으면 두 화면 대신 처음 준비 화면이 나온다 (setup-section.ts).

export type WriteView = 'topic' | 'post';

export interface WriteDeps {
  sendToFill: (title: string, body: string) => void;
  openSettings: () => void;
  /** 처음 준비 화면에서 누른 일을 하러 설정의 그 자리로 간다 */
  openSetup: (target: SetupTarget) => void;
  openResearch: () => void;
  /** SEO 8단계로 만들던 글을 SEO 화면에서 연다 */
  openSeo: (runId: string) => void;
  /** 글을 다 만들었을 때 글 화면으로 넘긴다 */
  showView: (view: WriteView) => void;
}

export interface WriteSection {
  element: HTMLElement;
  setView(view: WriteView): void;
}

/** [자세히 정하기]를 펴 두었는지 기억하는 자리 */
const ADVANCED_MEMORY = 'blogStudioWriteMore';

/** 어떻게 쓸지. quick: 방식 하나로 한 번에 · seo: SEO 8단계를 차례로 */
type Way = 'quick' | 'seo';

const SEO_WAY_LABEL = 'SEO 8단계';
const SEO_SUMMARY = 'SEO 8단계로 만든 글이에요. AI가 적은 숫자와 출처는 실제와 다를 수 있어요. 넣기 전에 직접 확인해 주세요.';
/** 주제 화면에서 시작하는 SEO 글의 모양: 네이버 블로그용, 덤 단계는 뺀다 */
const SEO_SHAPE = { platform: 'naver_blog', include_optional: false } as const;

/** 키워드를 확장이 골라 준 기록. 주제가 바뀌었을 때 다시 골라도 되는지 아는 데 쓴다 (사람이 고친 키워드는 건드리지 않는다) */
interface AutoPick {
  topic: string;
  main: string;
  subs: string;
  /** 메인 키워드의 한 달 검색 수. 네이버에 묻지 못했으면 null */
  volume: number | null;
  how: 'naver' | 'words';
}

const AWARENESS_LABELS: Record<AwarenessLevel, string> = {
  L1: 'L1 · 이 주제를 아직 모름',
  L2: 'L2 · 내가 해당되는지 궁금함',
  L3: 'L3 · 어떻게 하는지 궁금함',
  L4: 'L4 · 해 봤는데 잘 안 됐음',
};

/** 웹에서 쓰던 값. 모델의 한도를 모를 때 쓴다 */
const WEB_MAX_TOKENS = 16000;
/** 모델의 한도를 알 때 바라는 값. 생각하는 데 쓰는 몫까지 넉넉히 준다 */
const WANTED_MAX_TOKENS = 32000;

const FACTS_TEMPLATE = JSON.stringify({ 사업명: '', 주관기관: '', 메모: '자격, 지원 금액, 신청 기한, 필요 서류처럼 글에 꼭 들어갈 사실을 적어 주세요' }, null, 2);

const countNeedsCheck = (body: string): number => (body.match(/확인\s?필요/g) ?? []).length;

/** 검사 코드가 남긴 메모를 쉬운 말로 바꾼다. (메모의 글자는 웹과 같게 두어야 해서 여기서 바꾼다) */
function plainNote(note: string): string {
  const short = /^알고리즘 공리 수 부족: (\d+)\/(\d+)/.exec(note);
  if (short) return `AI가 점검한 조건이 ${short[1]}개예요. 이 방식은 ${short[2]}개를 점검해야 해요. 빠뜨린 조건이 있을 수 있어요.`;
  if (note.startsWith('axiom_check.items')) return 'AI가 조건을 점검한 결과를 보내지 않았어요.';
  return note;
}

interface ShownPost {
  titles: string[];
  body: string;
  summary: string;
  tone: 'ok' | 'warn' | 'bad';
  failed: AxiomFailedItem[];
  notes: string[];
  raw?: string;
  suggestions?: Record<string, unknown>;
  /** SEO 8단계로 만든 글이면 그 진행 기록. 단계별 결과를 보러 갈 때 쓴다 */
  seoRunId?: string;
}

export function createWriteSection(deps: WriteDeps): WriteSection {
  let pack: PromptPack | null = null;
  let stopper: AbortController | null = null;
  let view: WriteView = 'topic';
  /** 처음 준비(프롬프트, AI 키)가 어디까지 됐는지. 아직 읽지 못했으면 null */
  let setup: SetupState | null = null;
  /** [AI 키 없이 써 보기]를 눌렀는지. 프롬프트만 복사해서 쓸 수 있다 */
  let skipSetup = false;
  let auto: AutoPick | null = null;
  let way: Way = 'quick';
  /** SEO 8단계에서 AI가 묻는 것에 미리 적어 둔 답. SEO 화면의 시작 칸과 같은 자리에 저장한다 */
  let seoForm: Record<string, string> = {};
  /** 모아 둔 내 글의 수. "내 말투로 쓰기"를 고를 수 있는지 정한다 */
  let voicePosts = 0;
  /** 자료 탭에서 고른 키워드와 참고 자료 */
  let basket: ResearchBasket = { ...EMPTY_BASKET };
  /** 칸에 옮겨 적은 마지막 [글쓰기에 넣기]의 때. 같은 것을 두 번 옮겨 적지 않는다 */
  let basketApplied: string | null = null;
  const basketBox = h('div', { class: 'notice' });

  const setupCard = createSetupCard({
    open: deps.openSetup,
    onState: (state) => {
      setup = state;
      layout();
      drawSummary();
    },
    onSkip: () => {
      skipSetup = true;
      layout();
    },
  });

  // 입력 칸
  const methodSelect = h('select', { class: 'field' });
  const topic = h('input', { type: 'text', class: 'field', 'aria-label': '주제', placeholder: '예: 2026 소상공인 혁신성장촉진자금 신청 방법' });
  const mainKeyword = h('input', { type: 'text', class: 'field', placeholder: '예: 혁신성장촉진자금' });
  const subKeywords = h('input', { type: 'text', class: 'field', placeholder: '쉼표로 나눠 적어요. 예: 정책자금 신청, 융자 한도' });
  const awareness = h('select', { class: 'field' }, ...AWARENESS_LEVELS.map((v) => option(v, AWARENESS_LABELS[v], v === 'L2')));
  const persona = h('input', { type: 'text', class: 'field', placeholder: '예: 40대 제조업 대표, 운전자금이 급함' });
  const authorPersona = h('input', { type: 'text', class: 'field', placeholder: '예: 경영 컨설턴트 10년, 차분하고 정확한 말투' });
  const facts = h('textarea', { class: 'field prose', rows: '5', placeholder: '글에 들어갈 사실을 적어요. 공고 내용을 붙여넣어도 돼요.' });
  const searchIntent = h('select', { class: 'field' }, option('', '정하지 않음', true), ...SEARCH_INTENTS.map((v) => option(v, v)));
  const jtbd = h('select', { class: 'field' }, option('', '정하지 않음', true), ...JTBD_TYPES.map((v) => option(v, v)));
  const authorIdentity = h('input', { type: 'text', class: 'field', placeholder: '예: 정책자금 전문 컨설턴트' });
  const consultancy = h('input', { type: 'text', class: 'field', placeholder: '예: 가나다 경영연구소' });

  const inputs: Record<string, HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement> = {
    method: methodSelect, topic, mainKeyword, subKeywords, awareness, persona, authorPersona, facts,
    searchIntent, jtbd, authorIdentity, consultancy,
  };

  const factsHint = h('span', { class: 'hint small' });
  const templateButton = h('button', { type: 'button' }, '틀 넣기');
  templateButton.addEventListener('click', () => {
    facts.value = FACTS_TEMPLATE;
    remember();
  });

  // 어떻게 쓸까요? (빠르게 / SEO 8단계)
  const wayQuick = h('input', { type: 'radio', name: 'write-way' });
  const waySeo = h('input', { type: 'radio', name: 'write-way' });
  wayQuick.checked = true;
  const waySeoHint = h('span', { class: 'hint small' });
  const wayBox = h('div', { class: 'ways', role: 'radiogroup', 'aria-label': '어떻게 쓸까요?' },
    h('label', { class: 'way' }, wayQuick, h('span', null, h('strong', null, '빠르게 쓰기'), h('span', { class: 'hint small' }, 'AI가 한 번에 써요. 1~2분쯤 걸려요.'))),
    h('label', { class: 'way' }, waySeo, h('span', null, h('strong', null, 'SEO 8단계로 쓰기'), waySeoHint)),
  );

  // SEO 8단계에서 AI가 중간에 묻는 것. 미리 답해 두면 끝까지 멈추지 않는다. 비워 두면 기본 답을 쓴다.
  const seoChoices = answerChoiceLists('write-seo');
  const seoPurpose = h('input', { type: 'text', class: 'field', list: seoChoices.purposes });
  const seoTone = h('input', { type: 'text', class: 'field', list: seoChoices.tones });
  const seoCta = h('input', { type: 'text', class: 'field', list: seoChoices.ctas });
  const useVoice = h('input', { type: 'checkbox' });
  useVoice.disabled = true;
  const useVoiceLabel = h('span', null, '내 말투로 쓰기');
  const voiceHint = h('p', { class: 'hint small' }, '[더 보기]의 [내 말투]에서 내 글을 모아 두면 고를 수 있어요.');

  const picker = createAiPicker(deps.openSettings);
  const makeButton = h('button', { type: 'button', class: 'primary' }, '글 만들기');
  const stopButton = h('button', { type: 'button' }, '멈추기');
  const promptButton = h('button', { type: 'button' }, '프롬프트 복사');
  const status = h('p', { class: 'message' });
  /** SEO 8단계가 중간에 멈췄을 때: SEO 화면에서 이어 하게 하는 칸 */
  const resumeBox = h('div', { class: 'notice' });
  resumeBox.hidden = true;
  const resultBox = h('div', { class: 'stack' });
  const historyBox = h('div', null);
  stopButton.hidden = true;

  // 주제 아래에 보여 주는 한눈 요약: 어떤 방식으로, 어떤 키워드로 만들지
  const methodLine = h('p', { class: 'hint small' });
  const keywordLine = h('p', { class: 'hint small' });
  /** SEO 8단계로 쓸 때만: AI가 묻는 것에 뭐라고 답할지 */
  const seoLine = h('p', { class: 'hint small' });
  const repickButton = h('button', { type: 'button', class: 'link' }, '키워드 다시 고르기');
  const editButton = h('button', { type: 'button', class: 'link' }, '직접 정하기');
  const summaryBox = h('div', { class: 'notice' }, methodLine, keywordLine, seoLine, h('div', { class: 'buttons' }, repickButton, editButton));

  // 글 화면에 아직 보여 줄 글이 없을 때
  const emptyText = h('p', { class: 'hint' });
  const toTopic = h('button', { type: 'button', class: 'primary' }, '주제 적으러 가기');
  toTopic.addEventListener('click', () => deps.showView('topic'));
  const emptyPost = h('section', { class: 'card' }, h('h2', null, '만든 글'), emptyText, h('div', { class: 'buttons' }, toTopic));
  function drawEmpty(): void {
    emptyPost.hidden = resultBox.childElementCount > 0;
    emptyText.textContent = stopper ? '글을 만들고 있어요. 다 되면 여기에 보여 드려요.' : '아직 만든 글이 없어요. 주제를 적고 [글 만들기]를 눌러 주세요.';
    toTopic.textContent = stopper ? '만드는 것 보러 가기' : '주제 적으러 가기';
  }
  // 받아 둔 묶음에 본문 서식 안내가 없으면(예전 묶음) 알려 준다. 글은 만들 수 있지만 문단이 한 줄에 통째로 나온다.
  const oldPackNote = h('p', { class: 'message warn' }, '받아 둔 프롬프트가 예전 것이라 줄 나누기와 꾸밈 안내 없이 글을 만들어요. 설정에서 [프롬프트 새로 받기]를 눌러 주세요.');
  oldPackNote.hidden = true;

  const say = (text: string, tone: 'ok' | 'warn' | 'bad' | '' = '') => setMessage(status, text, tone);

  function drawMethods(): void {
    const chosen = methodSelect.value;
    methodSelect.replaceChildren(...(pack?.methods.items ?? []).map((m) => option(String(m.id), `${m.id}. ${m.label}`, String(m.id) === chosen)));
    drawFactsHint();
  }

  function drawFactsHint(): void {
    if (!pack) return;
    const isGovInfo = /정부지원/.test(findMethod(pack, Number(methodSelect.value))?.label ?? '');
    factsHint.textContent = isGovInfo
      ? '이 방식은 사실 자료가 꼭 필요해요. 공고의 내용을 붙여넣어 주세요. 링크만 넣으면 내용을 가져오지 못해요 (웹과 다른 점이에요).'
      : '비워도 돼요. 적지 않은 숫자나 날짜는 AI가 "확인 필요"로 표시해요.';
    templateButton.hidden = !isGovInfo;
  }

  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  function remember(): void {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const form = Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, el.value]));
      form.way = way;
      if (auto) Object.assign(form, { autoTopic: auto.topic, autoMain: auto.main, autoSubs: auto.subs, autoVolume: auto.volume === null ? '' : String(auto.volume), autoHow: auto.how });
      void saveWriteForm(form);
    }, 400);
  }
  for (const el of Object.values(inputs)) {
    el.addEventListener('input', () => {
      remember();
      drawSummary();
    });
  }
  methodSelect.addEventListener('change', drawFactsHint);

  // ───────── SEO 8단계로 쓸 때 ─────────

  /** 한 번에 끝까지 돌릴 때 AI를 부르는 수. 묶음에 SEO 단계가 없으면 0 */
  const seoCalls = (): number => (pack ? autoCallCount(pack, SEO_SHAPE) : 0);

  /** AI가 묻는 것에 보낼 답. 칸이 비어 있으면 기본 답을 쓴다 */
  const seoAnswers = (): Pick<AutoSettings, 'purpose' | 'tone' | 'cta'> => ({
    purpose: seoPurpose.value.trim() || SEO_ANSWER_DEFAULTS.purpose,
    tone: seoTone.value.trim() || SEO_ANSWER_DEFAULTS.tone,
    cta: seoCta.value.trim() || SEO_ANSWER_DEFAULTS.cta,
  });
  const voiceWanted = (): boolean => useVoice.checked && !useVoice.disabled;

  let seoSaveTimer: ReturnType<typeof setTimeout> | undefined;
  function rememberSeo(): void {
    clearTimeout(seoSaveTimer);
    seoSaveTimer = setTimeout(() => {
      seoForm = { ...seoForm, ...seoAnswers(), ...(useVoice.disabled ? {} : { useVoice: useVoice.checked ? 'yes' : 'no' }) };
      void saveSeoAutoForm(seoForm);
    }, 400);
  }
  for (const el of [seoPurpose, seoTone, seoCta]) {
    el.addEventListener('input', () => {
      rememberSeo();
      drawSummary();
    });
  }
  useVoice.addEventListener('change', () => {
    rememberSeo();
    drawSummary();
  });

  /** 적어 둔 답과 모아 둔 내 글의 수를 읽어 칸에 옮긴다. 지금 적고 있는 칸은 건드리지 않는다 */
  async function loadSeoSide(): Promise<void> {
    seoForm = await loadSeoAutoForm();
    voicePosts = (await loadVoice()).posts.length;
    const put = (el: HTMLInputElement, value: string) => {
      if (document.activeElement !== el && el.value !== value) el.value = value;
    };
    put(seoPurpose, seoForm.purpose || SEO_ANSWER_DEFAULTS.purpose);
    put(seoTone, seoForm.tone || SEO_ANSWER_DEFAULTS.tone);
    put(seoCta, seoForm.cta || SEO_ANSWER_DEFAULTS.cta);
    useVoice.disabled = voicePosts === 0;
    useVoice.checked = voicePosts > 0 && seoForm.useVoice !== 'no';
    useVoiceLabel.textContent = voicePosts > 0 ? `내 말투로 쓰기 (모아 둔 내 글 ${voicePosts}편에서 배워요)` : '내 말투로 쓰기';
    voiceHint.hidden = voicePosts > 0;
    drawSummary();
  }

  /** 고른 길에 맞춰 화면을 바꾼다: 칸을 보이거나 숨기고, 요약을 다시 적는다 */
  function applyWay(): void {
    const calls = seoCalls();
    // 받아 둔 묶음에 SEO 단계가 없으면 고를 수 없다.
    if (pack && calls === 0) way = 'quick';
    wayQuick.checked = way === 'quick';
    waySeo.checked = way === 'seo';
    waySeo.disabled = stopper !== null || (!!pack && calls === 0);
    waySeoHint.textContent =
      pack && calls === 0
        ? '받아 둔 프롬프트에 SEO 단계가 없어요. 설정에서 [프롬프트 새로 받기]를 눌러 주세요.'
        : `검색 의도, 소제목, 초안, 다듬기, 제목을 차례로 써요. AI를 ${calls || 9}번쯤 불러서 몇 분 걸리고, AI 사용료도 그만큼 더 들어요.`;
    for (const el of quickOnly) el.hidden = way !== 'quick';
    for (const el of seoOnly) el.hidden = way !== 'seo';
    advancedSummary.textContent = way === 'seo' ? '자세히 정하기 (목적, 말투, AI)' : '자세히 정하기 (방식, 키워드, 독자)';
    drawSummary();
    drawBasket();
  }
  for (const [radio, value] of [[wayQuick, 'quick'], [waySeo, 'seo']] as const) {
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      way = value;
      remember();
      applyWay();
    });
  }

  // ───────── 키워드 골라 주기 ─────────

  /** 키워드 칸에 있는 것이 확장이 골라 준 그대로인지 */
  const stillAuto = (): boolean => !!auto && mainKeyword.value.trim() === auto.main && subKeywords.value.trim() === auto.subs;

  function drawSummary(): void {
    const method = pack ? findMethod(pack, Number(methodSelect.value)) : undefined;
    const ai = picker.current();
    const seo = way === 'seo';
    methodLine.textContent =
      `글쓰기 방식: ${seo ? `${SEO_WAY_LABEL} (AI를 ${seoCalls() || 9}번쯤 불러요)` : method ? `${method.id}. ${method.label}` : '고르지 않음'}` +
      (ai ? ` · AI: ${PROVIDER_GUIDES[ai.provider].name}` : '');
    seoLine.hidden = !seo;
    repickButton.hidden = seo;
    if (seo) {
      // SEO 8단계는 키워드를 따로 고르지 않는다. 주제를 그대로 검색어(메인 키워드)로 쓴다.
      const phrase = topic.value.trim();
      const answers = seoAnswers();
      keywordLine.textContent = phrase
        ? `검색어: ${phrase} — 주제를 그대로 검색어(메인 키워드)로 써요.${phrase.length > 25 ? ' 조금 길어요. 검색할 때처럼 짧게 줄이면 더 잘 맞아요.' : ''}`
        : '검색어: 주제를 그대로 검색어(메인 키워드)로 써요. 검색할 때처럼 짧게 적어 주세요 (예: 법인 전환 절차).';
      keywordLine.className = 'hint small';
      seoLine.textContent = `AI가 물으면 이렇게 답해요 — 목적: ${answers.purpose} · 말투: ${answers.tone}${voiceWanted() ? ' (내 글에서 배운 말투도 같이)' : ''} · 행동: ${answers.cta}`;
      return;
    }

    const topicNow = topic.value.trim();
    const main = mainKeyword.value.trim();
    const subs = subKeywords.value.trim();
    let text: string;
    let warn = false;
    if (!main && !subs) {
      text = setup?.hasNaver
        ? '키워드: [글 만들기]를 누르면 네이버 검색 수를 보고 골라 드려요.'
        : '키워드: [글 만들기]를 누르면 주제의 낱말로 골라 드려요. 네이버 키가 있으면 검색 수를 보고 골라요.';
    } else {
      text = `키워드: ${main || '(메인 없음)'} · ${subs || '(서브 없음)'}`;
      if (stillAuto() && auto) {
        text +=
          auto.how === 'naver'
            ? ` — 네이버 검색 수를 보고 골랐어요${auto.volume === null ? '' : ` (메인은 한 달에 ${num(auto.volume)}번 검색)`}.`
            : ' — 주제의 낱말로 골랐어요.';
        if (topicNow && auto.topic !== topicNow) text += ' 주제가 바뀌었어요. [글 만들기]를 누르면 다시 골라요.';
      } else if (topicNow) {
        // 사람이 정한 키워드는 그대로 쓴다. 다만 전에 쓰던 키워드가 남아 있는 것일 수 있어서, 주제와 겹치는 낱말이 없으면 알려 준다.
        // 메인 키워드가 그렇거나, 서브 키워드가 하나도 주제와 겹치지 않을 때다.
        const core = coreWords(topicWords(topicNow)).map((word) => word.toLowerCase());
        const topicKey = keywordKey(topicNow);
        const off = (keyword: string): boolean => {
          const key = keywordKey(keyword);
          return !core.some((word) => key.includes(word)) && !topicKey.includes(key);
        };
        const subList = subs.split(',').map((sub) => sub.trim()).filter(Boolean);
        warn = core.length > 0 && ((!!main && off(main)) || (subList.length > 0 && subList.every(off)));
        if (warn) text += ' — 주제와 키워드가 달라 보여요. 전에 쓰던 키워드라면 [키워드 다시 고르기]를 눌러 주세요.';
      }
    }
    keywordLine.textContent = text;
    keywordLine.className = warn ? 'hint small warn' : 'hint small';
  }

  /**
   * 키워드 칸이 비어 있으면 주제를 보고 채운다. 확장이 골라 둔 것이 그대로 있고 주제만 바뀌었으면 다시 고른다.
   * 사람이 적은 키워드는 바꾸지 않는다 (force 는 [키워드 다시 고르기]를 눌렀을 때).
   * 돌려주는 값: 알려 줄 말. 고르지 않았으면 빈 글자.
   */
  async function ensureKeywords(force: boolean, signal?: AbortSignal): Promise<string> {
    const topicNow = topic.value.trim();
    if (!topicNow) return '';
    const main = mainKeyword.value.trim();
    const subs = subKeywords.value.trim();
    const replace = force || (stillAuto() && auto?.topic !== topicNow);
    if (!replace && main && subs) return '';

    let picked: AutoKeywords | null = null;
    let how: AutoPick['how'] = 'words';
    let trouble = '';
    const keys = await loadNaverKeys();
    if (hasAdKeys(keys)) {
      try {
        picked = await autoKeywords(topicNow, (hints) => keywordTool(keys, hints, { signal }));
        how = 'naver';
      } catch (err) {
        if (signal?.aborted) throw err;
        trouble = ` 네이버에 묻지 못해서 주제의 낱말로 골랐어요 (${errorText(err)}).`;
      }
    }
    picked ??= wordKeywords(topicNow);
    if (!picked) return '';

    if (replace || !main) mainKeyword.value = picked.main;
    if (replace || !subs) subKeywords.value = picked.subs.join(', ');
    auto = { topic: topicNow, main: mainKeyword.value.trim(), subs: subKeywords.value.trim(), volume: how === 'naver' ? picked.mainVolume : null, how };
    remember();
    drawSummary();
    return `키워드를 골랐어요: ${auto.main} · ${auto.subs}.${trouble}`;
  }

  repickButton.addEventListener('click', () =>
    guarded(repickButton, (m) => say(m, 'bad'), async () => {
      if (!topic.value.trim()) {
        say('주제를 먼저 적어 주세요.', 'warn');
        topic.focus();
        return;
      }
      say('주제에 맞는 키워드를 고르고 있어요…');
      const note = await ensureKeywords(true);
      say(note ? `${note} 마음에 들지 않으면 [직접 정하기]로 바꿔 주세요.` : '주제에서 키워드로 쓸 낱말을 찾지 못했어요. [직접 정하기]로 적어 주세요.', note ? 'ok' : 'warn');
    }),
  );

  editButton.addEventListener('click', () => {
    advanced.open = true;
    (way === 'seo' ? seoPurpose : mainKeyword).focus();
  });

  function parseFacts(): Record<string, unknown> | undefined {
    const text = facts.value.trim();
    if (!text) return undefined;
    try {
      const parsed = JSON.parse(text) as unknown;
      return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : { 메모: String(parsed) };
    } catch {
      return { 메모: text };
    }
  }

  function readInput(): BlogGenerationInput {
    const brand = { author_identity: authorIdentity.value.trim() || null, consultancy_name: consultancy.value.trim() || null };
    return {
      method_id: Number(methodSelect.value),
      topic: topic.value.trim(),
      main_keyword: mainKeyword.value.trim(),
      sub_keywords: subKeywords.value.split(',').map((s) => s.trim()).filter(Boolean),
      target_awareness_level: awareness.value as AwarenessLevel,
      search_intent: (searchIntent.value || undefined) as SearchIntent | undefined,
      jtbd_type: (jtbd.value || undefined) as JtbdType | undefined,
      persona: persona.value.trim() || undefined,
      author_persona: authorPersona.value.trim() || undefined,
      brand_voice: brand.author_identity || brand.consultancy_name ? brand : undefined,
      domain_info: parseFacts(),
      // 자료 탭에서 고른 블로그 글은 웹의 "상위 글 조사"와 같은 자리에, 뉴스는 그 뒤에 붙는다.
      ...(basket.blogs.length > 0
        ? { research_context: basket.blogs.map((hit) => ({ title: hit.title, description: hit.description, link: hit.link, bloggername: hit.blogger })) }
        : {}),
      ...(basket.news.length > 0 ? { news_context: basket.news.map((hit) => ({ title: hit.title, description: hit.description, link: hit.link, source: hit.source, date: hit.date })) } : {}),
    };
  }

  /** 자료 탭에서 고른 것을 보여 주고, 새로 넘어온 키워드는 칸에 옮겨 적는다 */
  function drawBasket(): void {
    const blogs = basket.blogs.length;
    const news = basket.news.length;
    basketBox.hidden = blogs === 0 && news === 0;
    if (basketBox.hidden) return;
    if (way === 'seo') {
      basketBox.replaceChildren(
        h('p', { class: 'label' }, '참고 자료'),
        h('p', { class: 'hint small' }, `SEO 8단계로 쓸 때는 자료 탭에서 고른 참고 자료(블로그 글 ${blogs}개, 뉴스 ${news}건)를 보내지 않아요. 참고 자료를 쓰려면 [빠르게 쓰기]를 골라 주세요.`),
      );
      return;
    }
    const look = h('button', { type: 'button' }, '자료 탭에서 보기');
    look.addEventListener('click', deps.openResearch);
    const drop = h('button', { type: 'button' }, '참고 자료 빼기');
    drop.addEventListener('click', () => void saveBasket({ ...basket, blogs: [], news: [] }));
    const newsOff = news > 0 && pack !== null && !canUseNews(pack);
    const parts: (HTMLElement | null)[] = [
      h('p', { class: 'label' }, '참고 자료'),
      h('p', { class: 'hint small' }, `자료 탭에서 고른 블로그 글 ${blogs}개와 뉴스 ${news}건을 글을 만들 때 함께 보내요. AI에게는 베끼지 말고 다르게 쓰라고 해요.`),
      newsOff ? h('p', { class: 'message warn' }, '받아 둔 프롬프트가 예전 것이라 뉴스는 보내지 못해요. 설정에서 [프롬프트 새로 받기]를 눌러 주세요.') : null,
      h('div', { class: 'buttons' }, look, drop),
    ];
    basketBox.replaceChildren(...parts.filter((node): node is HTMLElement => node !== null));
  }

  async function refreshBasket(first = false): Promise<void> {
    basket = await loadBasket();
    // 패널을 처음 열 때는 옮겨 적지 않는다. 그 뒤에 사람이 칸을 고쳤을 수 있다.
    if (first) basketApplied = basket.sent_at;
    if (basket.sent_at && basket.sent_at !== basketApplied) {
      basketApplied = basket.sent_at;
      if (basket.main) {
        mainKeyword.value = basket.main;
        if (!topic.value.trim()) topic.value = basket.main;
      }
      if (basket.subs.length > 0) subKeywords.value = basket.subs.join(', ');
      remember();
      drawSummary();
    }
    drawBasket();
  }

  function showPost(post: ShownPost): void {
    resultBox.replaceChildren();
    const bodyArea = h('textarea', { class: 'field prose tall', rows: '14' });
    bodyArea.value = post.body;
    const counter = h('p', { class: 'hint small' });
    const drawCounter = () => {
      const marks = countNeedsCheck(bodyArea.value);
      counter.textContent = `본문 ${num(bodyArea.value.length)}자` + (marks > 0 ? ` · "확인 필요" 표시 ${marks}곳. 네이버에 넣기 전에 직접 확인해서 고쳐 주세요.` : '');
      counter.className = marks > 0 ? 'hint small warn' : 'hint small';
    };
    bodyArea.addEventListener('input', drawCounter);
    drawCounter();

    const titleInput = h('input', { type: 'text', class: 'field', placeholder: '제목' });
    titleInput.value = post.titles[0] ?? '';
    const titleChoices = h('div', { class: 'choices' },
      ...post.titles.map((t, i) => {
        const radio = h('input', { type: 'radio', name: 'write-title' });
        radio.checked = i === 0;
        radio.addEventListener('change', () => {
          titleInput.value = t;
        });
        return h('label', { class: 'choice' }, radio, h('span', null, t));
      }),
    );

    const fillButton = h('button', { type: 'button', class: 'primary' }, '다음: 네이버에 넣기');
    const copyButton = h('button', { type: 'button' }, '본문 복사');
    const note = h('p', { class: 'message' });
    fillButton.addEventListener('click', () => deps.sendToFill(titleInput.value.trim(), bodyArea.value));
    copyButton.addEventListener('click', () =>
      guarded(copyButton, (m) => setMessage(note, m, 'bad'), async () => {
        await navigator.clipboard.writeText(bodyArea.value);
        setMessage(note, '본문을 복사했어요.', 'ok');
      }),
    );

    const card = h('section', { class: 'card' },
      h('h2', null, '만든 글'),
      h('p', { class: 'message ' + post.tone }, post.summary),
      ...post.notes.map((n) => h('p', { class: 'hint small' }, n)),
    );
    if (post.seoRunId) {
      const runId = post.seoRunId;
      const steps = h('button', { type: 'button', class: 'link' }, '단계별 결과 보기 (검색 의도, 제목과 같이 나온 소개 글)');
      steps.addEventListener('click', () => deps.openSeo(runId));
      card.append(h('div', { class: 'buttons' }, steps));
    }

    if (post.failed.length > 0) {
      card.append(
        h('details', null,
          h('summary', null, `채우지 못한 조건 ${post.failed.length}개`),
          h('ul', { class: 'plain' },
            ...post.failed.map((f) =>
              h('li', null, `${f.number ?? '-'}. ${f.rule}`, f.evidence ? h('span', { class: 'hint small' }, ' · ' + f.evidence) : null),
            ),
          ),
        ),
      );
    }

    if (post.body) {
      if (post.titles.length > 0) card.append(h('p', { class: 'label' }, '제목을 하나 골라 주세요'));
      card.append(
        titleChoices,
        titleInput,
        h('p', { class: 'label' }, '본문 (여기서 고쳐도 돼요)'),
        bodyArea,
        counter,
        h('div', { class: 'buttons' }, fillButton, copyButton),
        h('p', { class: 'hint small' }, '다음 단계에서 네이버 글쓰기 화면에 넣어요. 발행은 네이버에서 직접 눌러요.'),
        note,
      );
    }
    if (post.suggestions && Object.keys(post.suggestions).length > 0) {
      card.append(h('details', null, h('summary', null, 'AI의 제안'), h('pre', { class: 'output' }, JSON.stringify(post.suggestions, null, 2))));
    }
    if (post.raw) {
      const raw = post.raw;
      const copyRaw = h('button', { type: 'button' }, '답 복사');
      const rawNote = h('p', { class: 'message' });
      copyRaw.addEventListener('click', () =>
        guarded(copyRaw, (m) => setMessage(rawNote, m, 'bad'), async () => {
          await navigator.clipboard.writeText(raw);
          setMessage(rawNote, 'AI가 보낸 답을 복사했어요.', 'ok');
        }),
      );
      card.append(
        h('details', null,
          h('summary', null, 'AI가 보낸 답 그대로 보기'),
          h('div', { class: 'buttons' }, copyRaw),
          rawNote,
          h('pre', { class: 'output' }, raw),
        ),
      );
    }
    resultBox.append(card);
    drawEmpty();
  }

  function showLoop(loop: LoopResult): ShownPost {
    const axiom = loop.final_axiom;
    const last = loop.attempts[loop.attempts.length - 1];
    /** 보여 줄 글을 낸 시도 */
    const chosen = loop.attempts.find((a) => a.attempt === loop.final_attempt_number);
    const notes: string[] = [
      `시도 ${loop.attempts.length}번 · ${seconds(loop.total_duration_ms)} · 모델 ${loop.model} · 보낸 글 ${num(loop.usage.input_tokens)}토큰 · 받은 글 ${num(loop.usage.output_tokens)}토큰`,
    ];
    const titles = loop.final.titles.map((t) => (typeof t.title === 'string' ? t.title : '')).filter(Boolean);
    const fixes = chosen?.fixes ?? [];
    let summary: string;
    let tone: ShownPost['tone'];
    let failed = false;

    if (chosen?.failure || !loop.final.body) {
      // 글을 얻지 못했다. 왜 그런지 가려서 알려 준다 (거절, 잘림, 빈 답, 어긋난 틀).
      const why = explainFailure(chosen?.failure ?? 'unreadable', chosen?.problem ?? null);
      summary = why.summary;
      tone = 'bad';
      failed = true;
      notes.push(...why.notes);
    } else {
      notes.push(...axiom.notes.map(plainNote));
      const fixed = fixNote(fixes);
      if (fixed) notes.push(fixed);
      const unread = loop.attempts.filter((a) => a.failure === 'unreadable' || a.failure === 'empty').length;
      if (unread > 0) notes.push(`${unread}번은 AI의 답을 읽지 못했어요. 읽은 답 가운데 가장 나은 글을 보여 드려요.`);
      if (last?.failure === 'blocked') notes.push('AI가 글을 다시 쓰다가 멈췄어요. 그 전에 쓴 글을 보여 드려요.');
      if (last?.truncated) notes.push('AI의 답이 길이 한도에 걸려 중간에 잘렸어요. 설정에서 더 큰 모델을 고르면 나아질 수 있어요.');
      if (loop.needs_human_review) {
        summary = `조건 ${axiom.total}개 중 ${axiom.passed}개만 채웠어요. 꼭 읽어 보고 고쳐 주세요.`;
        tone = 'warn';
      } else {
        summary = `조건 ${axiom.total}개를 모두 채웠어요 (AI가 스스로 점검한 결과예요. 사실은 직접 확인해 주세요).`;
        tone = 'ok';
      }
    }
    return {
      titles,
      body: failed ? '' : loop.final.body,
      summary,
      tone,
      failed: axiom.failed_items,
      notes,
      // 읽지 못했거나 고쳐 읽은 답은 받은 그대로도 볼 수 있게 한다.
      raw: failed || !loop.final.parse_ok || fixes.length > 0 ? loop.final.raw : undefined,
      suggestions: loop.final.suggestions,
    };
  }

  async function drawHistory(): Promise<void> {
    const list = await loadHistory();
    historyBox.replaceChildren();
    if (list.length === 0) return;
    historyBox.append(
      h('section', { class: 'card' },
        h('details', null,
          h('summary', null, `최근에 만든 글 ${list.length}개 (이 컴퓨터에만 있어요)`),
          h('ul', { class: 'plain' },
            ...list.map((post) => {
              const open = h('button', { type: 'button', class: 'link' }, post.titles[0] || post.topic);
              open.addEventListener('click', () => {
                showPost({
                  titles: post.titles,
                  body: post.body,
                  summary:
                    post.way === 'seo'
                      ? SEO_SUMMARY
                      : post.needs_review
                        ? `조건 ${post.total}개 중 ${post.passed}개만 채운 글이에요. 꼭 읽어 보고 고쳐 주세요.`
                        : `조건 ${post.total}개를 모두 채운 글이에요.`,
                  tone: post.needs_review ? 'warn' : 'ok',
                  failed: [],
                  notes: [`${post.created_at.slice(0, 16).replace('T', ' ')} · ${post.method_label} · 모델 ${post.model}`],
                  seoRunId: post.seo_run_id,
                });
                deps.showView('post');
              });
              return h('li', null, open, h('span', { class: 'hint small' }, ` · ${post.created_at.slice(5, 10)} · ${post.method_label}`));
            }),
          ),
        ),
      ),
    );
  }

  /** 칸에 빠진 것이 있으면 알려 주고 false 를 돌려준다. 빠진 칸은 [자세히 정하기] 안에 있을 수 있어서 펴 준다 */
  function inputReady(activePack: PromptPack, input: BlogGenerationInput): boolean {
    const problems = checkInput(activePack, input);
    if (problems.length === 0) return true;
    say(problems.join(' '), 'warn');
    advanced.open = true;
    return false;
  }

  /** 만드는 동안 버튼을 잠근다 */
  function lock(on: boolean): void {
    makeButton.disabled = on;
    repickButton.disabled = on;
    stopButton.hidden = !on;
    wayQuick.disabled = on;
    waySeo.disabled = on || (!!pack && seoCalls() === 0);
  }

  /** SEO 8단계가 끝까지 가지 못했을 때, SEO 화면에서 이어 하게 한다 */
  function offerResume(runId: string, label = 'SEO 화면에서 이어 하기'): void {
    const open = h('button', { type: 'button' }, label);
    open.addEventListener('click', () => deps.openSeo(runId));
    resumeBox.replaceChildren(
      h('p', { class: 'hint small' }, '지금까지 한 단계는 이 컴퓨터에 남아 있어요. SEO 화면([더 보기] → SEO 8단계)의 "하던 글 이어 하기"에도 있어요.'),
      h('div', { class: 'buttons' }, open),
    );
    resumeBox.hidden = false;
  }

  /** 끝까지 가지 못한 까닭을 쉬운 말로 */
  function seoStopText(outcome: AutoOutcome, steps: PackSeoStep[]): string {
    const index = steps.findIndex((step) => step.id === outcome.step_id) + 1;
    const where = index > 0 ? `${index}단계` : '중간';
    if (outcome.stop === 'stopped') return `${where}에서 멈췄어요. SEO 화면에서 멈춘 곳부터 이어서 할 수 있어요.`;
    if (outcome.stop === 'truncated') return `${where}에서 AI의 답이 길이 한도에 걸려 잘렸어요. SEO 화면에서 "이어서 써 줘"라고 보내거나 그 단계를 다시 한 뒤, 이어서 돌려 주세요.`;
    if (outcome.stop === 'needs-title') return `${where}에 쓸 제목을 찾지 못했어요. SEO 화면에서 제목을 정한 뒤, 이어서 돌려 주세요.`;
    return `${where}는 직접 답해야 해요. SEO 화면에서 답을 보낸 뒤, 이어서 돌려 주세요.`;
  }

  /**
   * SEO 8단계로 만든다: 주제를 검색어(메인 키워드)로 삼아 단계를 끝까지 돌리고, 본문 단계의 결과를 글 화면에 보여 준다.
   * 진행 상황은 단계마다 저장해서, 중간에 멈춰도 SEO 화면에서 이어 할 수 있다.
   */
  async function makeSeo(activePack: PromptPack, ai: ReadyAi): Promise<void> {
    const controller = new AbortController();
    stopper = controller;
    const signal = controller.signal;
    const startedAt = Date.now();
    const now = () => new Date().toISOString();
    /** 지금 돌리는 글. 오류가 나도 어디까지 했는지 알 수 있게 밖에 둔다 */
    const going: { run: SeoRun | null } = { run: null };
    let phase = '';
    const chatter = createSeoChat({ ai: () => ai, signal: () => signal, say: (text) => say(text), phase: () => phase });
    lock(true);

    try {
      const keyword = topic.value.trim();
      say('SEO 8단계를 시작해요…');
      resultBox.replaceChildren();
      drawEmpty();
      const notes: string[] = [];
      let settings: AutoSettings = { ...seoAnswers(), voice_card: '', past_titles: [] };
      if (voiceWanted()) {
        const voice = await prepareVoice(activePack, () => ai, signal, (text) => say(text));
        settings = { ...settings, voice_card: voice.voice_card, past_titles: voice.past_titles };
        notes.push(...voice.notes);
      }

      let run = createRun({ id: `seo-${startedAt}`, ...SEO_SHAPE, mode: 'api', main_keyword: keyword, llm_provider: ai.provider, now: now(), auto: settings });
      going.run = run;
      claimSeoRun(run.id);
      await saveSeoRun(run);
      const steps = stepsOf(activePack, run);
      const outcome = await runAll(activePack, run, {
        chat: chatter.chat,
        now,
        shouldStop: () => signal.aborted,
        wasTruncated: chatter.truncated,
        onChange: async (next, step, doing) => {
          going.run = next;
          await saveSeoRun(next);
          phase = `SEO ${steps.findIndex((s) => s.id === step.id) + 1}/${steps.length}단계 · ${step.short_label}` + (doing === 'answering' ? ' · AI의 질문에 대신 답하는 중' : '');
        },
      });
      run = outcome.run;
      going.run = run;
      await saveSeoRun(run);

      if (outcome.stop !== 'done') {
        say(seoStopText(outcome, steps), 'warn');
        offerResume(run.id);
        return;
      }
      const post = seoPost(activePack, run);
      if (!post) {
        say('단계는 모두 끝났는데, 본문이 든 단계를 찾지 못했어요. SEO 화면에서 단계별 결과를 보고, 본문이 있는 단계에서 [넣기로 보내기]를 눌러 주세요.', 'warn');
        offerResume(run.id, 'SEO 화면에서 보기');
        return;
      }

      const used = chatter.usage();
      showPost({
        titles: post.titles,
        body: post.body,
        summary: SEO_SUMMARY,
        tone: 'ok',
        failed: [],
        notes: [
          `${steps.length}단계 · AI ${chatter.calls()}번 · ${seconds(Date.now() - startedAt)} · 모델 ${ai.model} · 보낸 글 ${num(used.input_tokens)}토큰 · 받은 글 ${num(used.output_tokens)}토큰`,
          ...notes,
          ...(post.slots > 0 ? [`AI가 제안한 사진 ${post.slots}곳을 사진 자리로 바꿨어요 ("[IMG: 그림1 - …]" 같은 줄). 넣을 사진이 없으면 다음 단계에서 자리를 지우면 돼요.`] : []),
          ...(post.titles.length === 0 ? ['AI의 답에서 제목을 찾지 못했어요. 제목을 직접 적어 주세요.'] : []),
        ],
        seoRunId: run.id,
      });
      await pushHistory({
        id: String(startedAt),
        created_at: now(),
        method_label: SEO_WAY_LABEL,
        topic: keyword,
        titles: post.titles,
        body: post.body,
        passed: 0,
        total: 0,
        needs_review: false,
        model: ai.model,
        way: 'seo',
        seo_run_id: run.id,
      } satisfies WrittenPost);
      await drawHistory();
      say('다 만들었어요. [2 글]에서 읽어 보고 [다음: 네이버에 넣기]를 눌러 주세요.', 'ok');
      deps.showView('post');
    } catch (err) {
      const kept = going.run ? ' 지금까지 한 단계는 남아 있어요.' : '';
      say(errorText(err) + kept, signal.aborted ? 'warn' : 'bad');
      if (going.run) offerResume(going.run.id);
    } finally {
      // 다른 화면이 이 글을 열 수 있게 놓아 주고, 목록이 새로 그려지게 한 번 더 저장한다.
      claimSeoRun(null);
      if (going.run) void saveSeoRun(going.run).catch(() => {});
      stopper = null;
      lock(false);
      drawEmpty();
    }
  }

  async function make(): Promise<void> {
    if (!pack || stopper) return;
    if (!topic.value.trim()) {
      say('주제를 적어 주세요.', 'warn');
      topic.focus();
      return;
    }
    const ai = picker.current();
    if (!ai) {
      say('AI 키가 없어요. 설정에서 키를 넣고 [확인]을 눌러 주세요.', 'warn');
      return;
    }
    resumeBox.hidden = true;
    if (way === 'seo') {
      await makeSeo(pack, ai);
      return;
    }

    const activePack = pack;
    stopper = new AbortController();
    const startedAt = Date.now();
    let attempt = 1;
    let chars = 0;
    let waiting = '';
    let picked = '';
    const draw = () =>
      say(`${picked ? picked + ' ' : ''}${attempt}번째 시도 · ${waiting || (chars > 0 ? `받은 글 ${num(chars)}자` : 'AI가 생각하는 중')} · ${seconds(Date.now() - startedAt)} · 만드는 동안 이 창을 닫지 마세요`);
    let ticker: ReturnType<typeof setInterval> | undefined;
    lock(true);

    try {
      // 키워드 칸이 비어 있으면 먼저 골라 채운다. 돈이 들지 않는다 (네이버에 묻거나, 주제의 낱말을 쓴다).
      say('주제에 맞는 키워드를 고르고 있어요…');
      picked = await ensureKeywords(false, stopper.signal);
      const input = readInput();
      if (!inputReady(activePack, input)) return;

      resultBox.replaceChildren();
      drawEmpty();
      ticker = setInterval(draw, 1000);
      draw();
      const loop = await run(activePack, input, {
        generate: async (prompt, n) => {
          attempt = n;
          chars = 0;
          const result = await llmGenerate(prompt, {
            provider: ai.provider,
            model: ai.model,
            apiKey: ai.key,
            temperature: 0.7,
            maxTokens: resolveMaxTokens(WANTED_MAX_TOKENS, WEB_MAX_TOKENS, ai.modelInfo),
            signal: stopper?.signal,
            onProgress: (count) => {
              chars = count;
              waiting = '';
            },
            onRetry: (waitMs, why) => {
              waiting = `${why} · ${seconds(waitMs)} 뒤에 다시 시도`;
            },
          });
          await addUsage(ai.provider, result.usage);
          return result;
        },
        onAttempt: (record, willRetry) => {
          if (!willRetry) return;
          waiting = record.failure
            ? 'AI의 답을 읽지 못해서 한 번 더 만드는 중'
            : `조건 ${record.axiom.total}개 중 ${record.axiom.passed}개 통과 · 다시 쓰게 하는 중`;
        },
      });

      const shown = showLoop(loop);
      showPost(shown);
      if (shown.body) {
        await pushHistory({
          id: String(startedAt),
          created_at: new Date().toISOString(),
          method_label: findMethod(activePack, input.method_id)?.label ?? '',
          topic: input.topic,
          titles: shown.titles,
          body: shown.body,
          passed: loop.final_axiom.passed,
          total: loop.final_axiom.total,
          needs_review: loop.needs_human_review,
          model: loop.model,
        } satisfies WrittenPost);
        await drawHistory();
      }
      say(shown.body ? '다 만들었어요. [2 글]에서 읽어 보고 [다음: 네이버에 넣기]를 눌러 주세요.' : '글을 만들지 못했어요. [2 글]에서 까닭을 볼 수 있어요.', shown.body ? 'ok' : 'bad');
      // 만든 글(또는 못 만든 까닭)을 보여 주는 화면으로 넘긴다.
      deps.showView('post');
    } catch (err) {
      say(errorText(err), 'bad');
    } finally {
      clearInterval(ticker);
      stopper = null;
      lock(false);
      drawEmpty();
    }
  }

  makeButton.addEventListener('click', () => void make());
  stopButton.addEventListener('click', () => stopper?.abort());

  promptButton.addEventListener('click', () =>
    guarded(promptButton, (m) => say(m, 'bad'), async () => {
      if (!pack) return;
      await ensureKeywords(false);
      const input = readInput();
      if (!inputReady(pack, input)) return;
      const prompt = buildWritePrompt(pack, input);
      await navigator.clipboard.writeText(prompt);
      say(`프롬프트를 복사했어요 (${num(prompt.length)}자). ChatGPT나 Claude 화면에 붙여넣어 직접 써도 돼요.`, 'ok');
    }),
  );

  // 만드는 중에 창을 닫으면 멈춘다. 닫기 전에 한 번 묻는다.
  window.addEventListener('beforeunload', (event) => {
    if (stopper) event.preventDefault();
  });

  // 주제만 적어도 되게, 나머지 칸은 접어 둔다. 펴 두었으면 다음에도 펴져 있다.
  // 빠르게 쓸 때만 쓰는 칸과, SEO 8단계로 쓸 때만 쓰는 칸을 나눠 둔다 (applyWay 가 보이거나 숨긴다).
  const methodField = field('글쓰기 방식', methodSelect);
  const quickFields = h('div', null,
    field('서브 키워드', subKeywords),
    field('독자 단계', awareness),
    field('글을 읽는 사람', persona, '비워 두면 웹과 같은 기본값을 써요.'),
    field('글쓴이의 말투', authorPersona),
    h('label', { class: 'labeled' }, h('span', { class: 'label' }, '사실 자료'), facts, factsHint),
    h('div', { class: 'buttons' }, templateButton),
    h('details', { class: 'more' },
      h('summary', null, '더 자세히'),
      field('검색 의도', searchIntent),
      field('독자가 얻으려는 것', jtbd),
      field('글쓴이 소개', authorIdentity),
      field('소속', consultancy),
    ),
  );
  const seoFields = h('div', null,
    h('p', { class: 'hint small' }, 'SEO 8단계는 주제를 그대로 검색어(메인 키워드)로 삼아 글을 써요. 쓰다가 AI가 묻는 것은 아래에 적어 둔 대로 대신 답해요.'),
    field('이 글의 목적', seoPurpose),
    field('바라는 말투', seoTone),
    field('읽은 사람이 했으면 하는 행동', seoCta),
    ...seoChoices.elements,
    h('label', { class: 'check' }, useVoice, useVoiceLabel),
    voiceHint,
  );
  const promptRow = h('div', { class: 'buttons' }, promptButton);
  const mainKeywordField = field('메인 키워드', mainKeyword, '비워 두면 주제를 보고 골라 드려요.');
  const quickOnly: HTMLElement[] = [methodField, mainKeywordField, quickFields, promptRow];
  const seoOnly: HTMLElement[] = [seoFields];
  const advancedSummary = h('summary', null, '자세히 정하기 (방식, 키워드, 독자)');
  const advanced = h('details', { class: 'more' },
    advancedSummary,
    methodField,
    mainKeywordField,
    quickFields,
    seoFields,
    h('label', { class: 'labeled' }, h('span', { class: 'label' }, '글을 만들 AI'), picker.element),
    promptRow,
  );
  try {
    advanced.open = localStorage.getItem(ADVANCED_MEMORY) === '1';
  } catch {
    // 기억하지 못해도 쓰는 데는 문제없다
  }
  advanced.addEventListener('toggle', () => {
    try {
      localStorage.setItem(ADVANCED_MEMORY, advanced.open ? '1' : '');
    } catch {
      // 위와 같다
    }
  });

  const form = h('section', { class: 'card' },
    h('h2', null, '무엇에 대해 쓸까요?'),
    h('p', { class: 'hint' }, '주제만 적으면 돼요. 나머지는 알아서 정하고, 바꾸고 싶으면 아래 [자세히 정하기]를 열어요.'),
    topic,
    h('p', { class: 'label' }, '어떻게 쓸까요?'),
    wayBox,
    summaryBox,
    basketBox,
    oldPackNote,
    h('div', { class: 'buttons' }, makeButton, stopButton),
    status,
    resumeBox,
    advanced,
  );

  const postView = h('div', { class: 'stack' }, emptyPost, resultBox, historyBox);
  const root = h('div', { class: 'stack' }, setupCard, form, postView);

  /** 무엇을 보여 줄지: 준비가 덜 됐으면 준비 화면만, 다 됐으면 지금 단계의 화면 */
  function layout(): void {
    const ready = !!pack && (!!setup?.hasAi || skipSetup);
    setupCard.hidden = !setup || setupDone(setup) || (skipSetup && !!pack);
    form.hidden = !ready || view !== 'topic';
    postView.hidden = !ready || view !== 'post';
  }

  async function reload(): Promise<void> {
    pack = await loadPack();
    oldPackNote.hidden = !pack || hasBodyFormat(pack);
    if (pack) drawMethods();
    layout();
    applyWay();
  }

  void (async () => {
    await reload();
    const savedForm = await loadWriteForm();
    for (const [key, el] of Object.entries(inputs)) {
      const value = savedForm[key];
      if (typeof value === 'string' && value) el.value = value;
    }
    if (savedForm.autoTopic && savedForm.autoMain) {
      auto = {
        topic: savedForm.autoTopic,
        main: savedForm.autoMain,
        subs: savedForm.autoSubs ?? '',
        volume: savedForm.autoVolume ? Number(savedForm.autoVolume) : null,
        how: savedForm.autoHow === 'naver' ? 'naver' : 'words',
      };
    }
    if (pack) drawFactsHint();
    if (savedForm.way === 'seo') way = 'seo';
    await loadSeoSide();
    applyWay();
    await refreshBasket(true);
    await drawHistory();
  })();
  onStoreChange(['pack'], () => void reload().then(drawBasket));
  onStoreChange(['research'], () => void refreshBasket());
  // SEO 화면에서 목적·말투를 고치거나, 내 글을 모으면 여기 칸도 따라 바꾼다.
  onStoreChange(['seoAuto', 'voice'], () => void loadSeoSide());
  // 설정에서 쓸 AI를 바꾸면 요약 줄의 AI 이름도 따라 바꾼다. (고르는 칸이 먼저 새로 읽는다)
  onStoreChange(['aiKeys', 'lastProvider'], () => void picker.refresh().then(drawSummary));
  methodSelect.addEventListener('change', drawSummary);
  picker.element.addEventListener('change', drawSummary);

  layout();
  drawEmpty();
  return {
    element: root,
    setView(next) {
      view = next;
      layout();
      drawEmpty();
    },
  };
}
