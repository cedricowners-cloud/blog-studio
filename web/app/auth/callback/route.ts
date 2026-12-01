import { NextResponse } from "next/server";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { cookies } from "next/headers";

type CookieToSet = { name: string; value: string; options: CookieOptions };

/**
 * 매직 링크 이메일에서 복귀할 때 세션 교환 처리.
 *
 * 실패를 삼키면 미들웨어가 세션 없음으로 판단해 /login 으로 되돌리기 때문에
 * 원인을 알 수 없다. 모든 실패 경로를 /login?error= 로 드러낸다.
 */
function fail(url: URL, reason: string) {
  console.error("[auth/callback]", reason);
  return NextResponse.redirect(
    new URL(`/login?error=${encodeURIComponent(reason)}`, url),
  );
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const next = url.searchParams.get("next") || "/";

  // 링크 검증 단계에서 실패하면 Supabase가 code 대신 error 파라미터로 돌려보낸다.
  const providerError =
    url.searchParams.get("error_description") || url.searchParams.get("error");
  if (providerError) return fail(url, `Supabase: ${providerError}`);

  if (!code) {
    return fail(
      url,
      "인증 코드가 없습니다. 링크가 이미 사용됐거나 만료됐을 수 있습니다.",
    );
  }

  const store = cookies();
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => store.getAll(),
        setAll: (cookiesToSet: CookieToSet[]) =>
          cookiesToSet.forEach(({ name, value, options }) =>
            store.set(name, value, options),
          ),
      },
    },
  );

  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    // 대표 사례: code_verifier 쿠키 부재 (링크를 요청한 브라우저와 다른
    // 브라우저에서 열었을 때). 이때는 계정에 문제가 없다: 메일의 링크를 누른 순간
    // 이메일 확인(가입)은 서버에서 끝났고, 이 브라우저에서 로그인만 이어지지 않은 것이다.
    // 영어 원문은 겁을 주기만 해서, 무엇을 하면 되는지로 바꿔 보여 준다.
    if (/code verifier/i.test(error.message)) {
      return fail(
        url,
        "이메일 확인은 끝났습니다. 다만 이 브라우저는 로그인 링크를 요청한 브라우저가 아니라서 로그인이 이어지지 않았습니다. 이 브라우저에서 이메일을 적고 [매직 링크 받기]를 다시 누른 뒤, 같은 브라우저에서 메일의 링크를 눌러 주세요.",
      );
    }
    return fail(url, `세션 교환 실패: ${error.message}`);
  }

  return NextResponse.redirect(new URL(next, url));
}
