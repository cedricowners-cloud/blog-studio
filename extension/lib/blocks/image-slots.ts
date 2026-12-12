// 본문에서 이미지 자리 줄을 지운다. 확장에만 있는 기능이다.
//
// AI는 글을 쓸 때 "[IMG: 자리 - 설명]" 줄을 스스로 넣는다. 글쓴이에게 그 자리에 넣을 사진이 없으면
// 자리가 글자로 남으므로, 글쓴이가 자리를 지울 수 있어야 한다.
//
// 자리를 알아보는 규칙은 parseMarkup 과 같아야 한다. 화면의 사진 목록은 parseMarkup 이 찾은 자리를
// 순서대로 보여 주고, 여기서는 그 순서 번호로 지울 줄을 찾기 때문이다 (tests/blocks.test.ts 가 둘을 견준다).
// parseMarkup 은 한 줄씩 보고, 줄 전체가 자리일 때만 자리로 친다. 문장 안에 섞인 [IMG: …] 는 자리가 아니다.

const SLOT_LINE = /^\[IMG:\s*([^\]]*)\]$/;
const LEGACY_LINE = /^\[img\](.*?)\[\/img\]$/;

/** 이 줄이 이미지 자리인지 */
export function isImageSlotLine(line: string): boolean {
  const trimmed = line.trim();
  return SLOT_LINE.test(trimmed) || LEGACY_LINE.test(trimmed);
}

/**
 * 순서 번호(0부터)가 indexes 에 든 이미지 자리 줄을 지운 본문을 돌려준다.
 * 자리 줄을 지워서 빈 줄이 두 개 이어지게 되면 하나를 같이 지운다. 다른 글자는 바꾸지 않는다.
 * 없는 번호는 그냥 지나친다.
 */
export function removeImageSlots(body: string, indexes: Iterable<number>): string {
  const drop = new Set(indexes);
  if (drop.size === 0) return body;
  const out: string[] = [];
  let order = 0;
  /** 바로 앞에서 자리를 지웠고, 그 위가 빈 줄(또는 글의 맨 처음)이었다 */
  let skipBlank = false;
  let removed = false;
  for (const line of body.replace(/\r\n?/g, '\n').split('\n')) {
    if (isImageSlotLine(line)) {
      const index = order;
      order += 1;
      if (drop.has(index)) {
        removed = true;
        skipBlank = out.length === 0 || (out[out.length - 1] ?? '').trim() === '';
        continue;
      }
    }
    if (skipBlank && line.trim() === '') {
      skipBlank = false;
      continue;
    }
    skipBlank = false;
    out.push(line);
  }
  return removed ? out.join('\n') : body;
}

/**
 * 자리를 지운 뒤에, 자리마다 골라 둔 것(사진)의 순서 번호를 다시 매긴다.
 * 지운 자리에 골라 둔 것은 버리고, 그 뒤의 것은 지운 수만큼 앞으로 당긴다.
 */
export function shiftAfterRemoval<T>(chosen: ReadonlyMap<number, T>, removed: Iterable<number>): Map<number, T> {
  const gone = [...new Set(removed)].sort((a, b) => a - b);
  const out = new Map<number, T>();
  for (const [index, value] of [...chosen.entries()].sort((a, b) => a[0] - b[0])) {
    if (gone.includes(index)) continue;
    out.set(index - gone.filter((g) => g < index).length, value);
  }
  return out;
}
