/**
 * 허락 목록 확인.
 *
 * 이 프로젝트는 가입이 열려 있다. 이메일만 있으면 누구나 계정을 만든다.
 * 그래서 "로그인했다"만으로는 웹을 쓰게 하지 않는다.
 * 서버의 허락 목록(prompt_access, 017)에 있는 사람만 쓴다.
 * 크롬 확장이 프롬프트와 공용 키를 받을 때 보는 목록과 같은 목록이다.
 *
 * 목록에 넣고 빼는 일은 Supabase 대시보드에서 주인만 한다 (017 의 설명 참고).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * allowed : 목록에 있다. 웹을 쓴다.
 * waiting : 목록에 없다. 안내 화면만 본다.
 * unknown : 서버에 물어보지 못했다. 이때도 들여보내지 않는다 (모르면 막는다).
 */
export type AccessState = "allowed" | "waiting" | "unknown";

/** 로그인했지만 목록에 없는 사람이 보는 화면 */
export const WAITING_PATH = "/waiting";

export const WAITING_MESSAGE =
  "가입은 끝났지만 아직 사용 허락을 받지 않았습니다. 이 도구의 주인에게 알려 주세요.";
export const UNKNOWN_MESSAGE =
  "사용 허락을 확인하지 못했습니다. 잠시 뒤 다시 해 주세요.";

/**
 * 이 사람이 허락 목록에 있는지 본다.
 * 넘겨받은 client 는 그 사람의 로그인으로 만든 것이어야 한다.
 * prompt_access 는 자기 줄만 읽을 수 있어서, 남이 목록에 있는지는 알 수 없다.
 */
export async function checkAccess(
  client: SupabaseClient,
  userId: string,
): Promise<AccessState> {
  try {
    const { data, error } = await client
      .from("prompt_access")
      .select("user_id")
      .eq("user_id", userId)
      .limit(1);
    if (error) {
      console.error("[access] 허락 목록을 읽지 못함:", error.message);
      return "unknown";
    }
    return data && data.length > 0 ? "allowed" : "waiting";
  } catch (e) {
    console.error("[access] 허락 목록을 읽지 못함:", e);
    return "unknown";
  }
}

/**
 * 안내 화면에서 [다시 확인]을 누르면 돌아갈 곳.
 * 주소창의 값을 그대로 믿으면 다른 사이트로 보낼 수 있으니, 이 사이트 안의 길만 받는다.
 */
export function safeInternalPath(value: string | null | undefined): string {
  if (!value) return "/";
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return "/";
  if (value === WAITING_PATH || value.startsWith(WAITING_PATH + "?")) return "/";
  return value;
}
