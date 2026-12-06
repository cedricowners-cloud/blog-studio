import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import {
  checkAccess,
  UNKNOWN_MESSAGE,
  WAITING_MESSAGE,
  WAITING_PATH,
} from "@/lib/access";

type CookieToSet = { name: string; value: string; options: CookieOptions };

// "/privacy" 는 크롬 확장의 개인정보 처리방침. 크롬 웹 스토어의 심사에서 로그인 없이 열려야 한다.
const PUBLIC_PATHS = ["/login", "/auth/callback", "/privacy"];

export async function middleware(req: NextRequest) {
  let res = NextResponse.next({ request: { headers: req.headers } });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return req.cookies.getAll();
        },
        setAll(cookiesToSet: CookieToSet[]) {
          cookiesToSet.forEach(({ name, value }) =>
            req.cookies.set(name, value),
          );
          res = NextResponse.next({ request: { headers: req.headers } });
          cookiesToSet.forEach(({ name, value, options }) =>
            res.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // 로그인 토큰이 새로 바뀌면 그 쿠키가 res 에 담긴다.
  // 다른 응답(돌려보내기, 거절)을 줄 때도 그 쿠키를 같이 줘야 로그인이 풀리지 않는다.
  const withCookies = (other: NextResponse) => {
    res.cookies.getAll().forEach((c) => other.cookies.set(c));
    return other;
  };

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const path = req.nextUrl.pathname;
  const isPublic = PUBLIC_PATHS.some((p) => path.startsWith(p));
  if (!user && !isPublic) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("redirect", req.nextUrl.pathname);
    return NextResponse.redirect(url);
  }

  // 로그인만으로는 쓰지 못한다. 허락 목록(prompt_access)에 있는 사람만 쓴다.
  // 가입이 열려 있어서, 이 확인이 없으면 모르는 사람이 가입해 글 생성과 검색을 쓸 수 있다.
  if (user && !isPublic) {
    const access = await checkAccess(supabase, user.id);
    const onWaiting = path === WAITING_PATH;

    if (access === "allowed") {
      if (onWaiting) {
        const url = req.nextUrl.clone();
        url.pathname = "/";
        url.search = "";
        return withCookies(NextResponse.redirect(url));
      }
      return res;
    }

    // API 는 화면으로 돌려보내지 않고, 까닭을 적어 거절한다.
    if (path.startsWith("/api/")) {
      const message = access === "waiting" ? WAITING_MESSAGE : UNKNOWN_MESSAGE;
      return withCookies(
        NextResponse.json(
          { detail: message, error: message },
          { status: access === "waiting" ? 403 : 503 },
        ),
      );
    }

    if (!onWaiting) {
      const url = req.nextUrl.clone();
      url.pathname = WAITING_PATH;
      url.search = "";
      if (path !== "/") url.searchParams.set("from", path);
      if (access === "unknown") url.searchParams.set("check", "failed");
      return withCookies(NextResponse.redirect(url));
    }
  }

  return res;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
