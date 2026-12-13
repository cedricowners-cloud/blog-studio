// 버전마다 바뀐 점. 새 버전으로 바뀐 뒤 패널을 처음 열 때 보여 준다
// (규칙은 lib/update.ts, 화면은 entrypoints/sidepanel/update-notice.ts).
//
// 버전을 올릴 때마다 맨 위에 한 항목을 더한다. 빠뜨리면 tests/update.test.ts 가 알려 준다.
// 쓰는 사람이 읽는 글이다. 쉬운 말로, 한 줄에 하나씩, 눈에 보이는 변화만 적는다.
import type { ReleaseNote } from './update.ts';

export const RELEASE_NOTES: ReleaseNote[] = [
  {
    version: '0.14.1',
    lines: ['새 버전이 나오면 패널 맨 위에서 알려 드려요.'],
  },
  {
    version: '0.14.0',
    lines: [
      '맨 위가 [1 주제 · 2 글 · 3 넣기]로 바뀌었어요. 다른 화면은 [더 보기] 안에 있어요.',
      '글쓰기는 주제만 적으면 돼요. 키워드는 알아서 골라 드려요.',
      '"채우기"의 이름이 "넣기"로 바뀌었어요.',
    ],
  },
  {
    version: '0.13.4',
    lines: ['필요 없는 사진 자리를 지울 수 있어요.'],
  },
  {
    version: '0.13.2',
    lines: ['AI의 답이 조금 어긋나도 고쳐 읽어요. 못 읽으면 까닭을 알려 드려요.'],
  },
  {
    version: '0.13.1',
    lines: ['줄 나누는 방법을 고를 수 있고, 소제목을 인용구와 색으로 꾸밀 수 있어요.'],
  },
  {
    version: '0.13.0',
    lines: ['확장에서 바로 가입할 수 있어요.'],
  },
];
