import { PROVIDER_GUIDES } from '../../lib/llm/providers';
import { hasAdKeys } from '../../lib/naver/api';
import { serverConfigured } from '../../lib/server/config';
import { isWaitingForAccess, loadSession } from '../../lib/server/session';
import { loadKeys, loadNaverKeys, loadPack, onStoreChange, readyAis } from '../../lib/store';
import { h } from './dom';

// 처음 준비 화면. 글을 만들려면 두 가지가 있어야 한다: 프롬프트(로그인하면 받는다)와 AI 키.
// 둘 다 생기면 이 화면은 다시 나오지 않는다. 실제로 넣는 곳은 설정 화면이고, 여기서는 무엇이 남았는지만 알려 준다.

export interface SetupState {
  /** 프롬프트를 받아 두었는지 (로그인해서 받았거나, 파일로 불러왔거나) */
  hasPack: boolean;
  signedIn: boolean;
  /** 로그인은 했지만 주인의 허락을 기다리는 중인지 */
  waiting: boolean;
  hasAi: boolean;
  /** 쓸 수 있는 AI의 이름. 없으면 빈 글자 */
  aiName: string;
  /** 네이버 검색 수를 볼 수 있는지 (키워드를 골라 줄 때 쓴다) */
  hasNaver: boolean;
}

export type SetupTarget = 'login' | 'ai';

export async function readSetup(): Promise<SetupState> {
  const [pack, keys, naver] = await Promise.all([loadPack(), loadKeys(), loadNaverKeys()]);
  const session = serverConfigured() ? await loadSession() : null;
  const ais = readyAis(keys);
  const first = ais[0];
  return {
    hasPack: !!pack,
    signedIn: !!session,
    waiting: !!session && !pack && (await isWaitingForAccess()),
    hasAi: ais.length > 0,
    aiName: first ? PROVIDER_GUIDES[first.provider].name : '',
    hasNaver: hasAdKeys(naver),
  };
}

export const setupDone = (state: SetupState): boolean => state.hasPack && state.hasAi;

export interface SetupDeps {
  /** 설정 화면의 그 자리를 연다 */
  open: (target: SetupTarget) => void;
  /** 준비 상태를 읽을 때마다 알려 준다 */
  onState: (state: SetupState) => void;
  /** AI 키 없이 써 보기 (프롬프트만 복사해서 쓴다) */
  onSkip: () => void;
}

export function createSetupCard(deps: SetupDeps): HTMLElement {
  const root = h('section', { class: 'card setup' });

  function item(no: string, done: boolean, title: string, text: string, button: HTMLElement | null): HTMLElement {
    return h('div', { class: 'setup-item' + (done ? ' done' : '') },
      h('span', { class: 'setup-no' }, done ? '✓' : no),
      h('div', { class: 'setup-body' },
        h('p', { class: 'label' }, title),
        h('p', { class: 'hint small' }, text),
        button ? h('div', { class: 'buttons' }, button) : null,
      ),
    );
  }

  function go(label: string, target: SetupTarget, primary: boolean): HTMLButtonElement {
    const button = h('button', { type: 'button', class: primary ? 'primary' : '' }, label);
    button.addEventListener('click', () => deps.open(target));
    return button;
  }

  async function draw(): Promise<void> {
    const state = await readSetup();
    deps.onState(state);

    const login = state.hasPack
      ? item('1', true, '로그인', state.hasNaver ? '프롬프트와 네이버 키를 받았어요.' : '프롬프트를 받았어요.', null)
      : !serverConfigured()
        ? item('1', false, '프롬프트 받기', '이 확장에는 서버 주소가 없어요. 설정에서 프롬프트 파일을 불러와 주세요.', go('설정 열기', 'login', true))
        : state.waiting
          ? item('1', false, '로그인', '로그인은 됐어요. 주인이 허락하면 프롬프트를 받아요. 지금은 허락을 기다리는 중이에요.', go('설정에서 보기', 'login', false))
          : state.signedIn
            ? item('1', false, '로그인', '로그인은 됐는데 프롬프트를 아직 받지 못했어요. 설정에서 다시 받아 주세요.', go('설정에서 다시 받기', 'login', true))
            : item('1', false, '로그인', '메일 주소로 로그인하면 글쓰기에 쓰는 프롬프트와 네이버 키를 받아요.', go('로그인하기', 'login', true));

    const ai = state.hasAi
      ? item('2', true, 'AI 연결', `AI 키를 넣었어요 (${state.aiName}).`, null)
      : item(
          '2',
          false,
          'AI 연결',
          '글을 만들 AI의 키를 넣어요. 처음이라면 Gemini(구글)가 쉬워요. 무료로 쓸 수 있는 한도가 있어요. 순서는 설정 화면에 적혀 있어요.',
          // 로그인이 먼저다. 로그인이 끝난 뒤에 이 버튼이 눈에 띄게 한다.
          go('AI 키 넣기', 'ai', state.hasPack),
        );

    const skip = h('button', { type: 'button', class: 'link muted' }, 'AI 키 없이 써 보기 (프롬프트만 복사해서 ChatGPT 같은 곳에 붙여넣어요)');
    skip.addEventListener('click', deps.onSkip);

    root.replaceChildren(
      h('h2', null, '준비는 두 가지예요'),
      h('p', { class: 'hint' }, '한 번만 하면 돼요. 준비가 끝나면 이 화면은 다시 안 나와요.'),
      login,
      ai,
      ...(state.hasPack && !state.hasAi ? [skip] : []),
    );
  }

  onStoreChange(['pack', 'packSource', 'aiKeys', 'session', 'accessWaiting', 'naverKeys'], () => void draw());
  void draw();
  return root;
}
