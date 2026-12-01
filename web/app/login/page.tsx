"use client";

import { Suspense, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { getBrowserSupabase } from "@/lib/supabase";

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const redirect = params.get("redirect") || "/";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  // /auth/callback 이 실패 사유를 error 파라미터로 넘겨준다.
  const [error, setError] = useState<string | null>(params.get("error"));
  const [info, setInfo] = useState<string | null>(null);
  // 브라우저가 이메일을 자동으로 채우면 위의 email 상태가 따라오지 않을 때가 있다.
  // 그래서 매직 링크를 보낼 때는 칸에 실제로 적힌 값을 읽는다.
  const emailInput = useRef<HTMLInputElement>(null);

  async function signIn(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const sb = getBrowserSupabase();
    const { error } = await sb.auth.signInWithPassword({ email, password });
    setLoading(false);
    if (error) {
      setError(error.message);
      return;
    }
    router.push(redirect);
    router.refresh();
  }

  async function sendMagicLink() {
    setError(null);
    setInfo(null);
    const address = (emailInput.current?.value ?? email).trim();
    if (!address) {
      setError("이메일을 먼저 적어 주세요.");
      emailInput.current?.focus();
      return;
    }
    if (address !== email) setEmail(address);
    setLoading(true);
    const sb = getBrowserSupabase();
    // PKCE 플로우라 ?code= 를 /auth/callback 에서 세션으로 교환해야 한다.
    // 루트로 바로 돌려보내면 미들웨어가 /login 으로 리다이렉트하면서 code를 버린다.
    const { error } = await sb.auth.signInWithOtp({
      email: address,
      options: {
        emailRedirectTo: `${location.origin}/auth/callback?next=${encodeURIComponent(redirect)}`,
      },
    });
    setLoading(false);
    if (error) {
      // 메일을 연달아 요청하면 서버가 잠시 막는다. 영어 원문 대신 기다리면 된다고 알려 준다.
      setError(
        error.status === 429 || /rate limit|security purposes/i.test(error.message)
          ? "메일을 너무 자주 요청했습니다. 1분쯤 뒤에 다시 해 주세요. 그래도 안 되면 한 시간쯤 뒤에 해 주세요."
          : error.message,
      );
      return;
    }
    setInfo(
      `${address} 로 로그인 링크를 보냈습니다. 이 브라우저에서 메일의 링크를 눌러 주세요. 처음 쓰는 이메일이면 가입 확인 메일이 옵니다.`,
    );
  }

  return (
    <main className="min-h-screen flex items-center justify-center p-8">
      <form
        onSubmit={signIn}
        className="w-full max-w-sm space-y-4 border rounded-lg p-6 bg-white"
      >
        <h1 className="text-2xl font-bold">로그인</h1>
        <div>
          <label className="text-sm font-medium">이메일</label>
          <input
            ref={emailInput}
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="mt-1 w-full border rounded px-3 py-2"
          />
        </div>
        <div>
          <label className="text-sm font-medium">비밀번호</label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1 w-full border rounded px-3 py-2"
          />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        {info && <p className="text-sm text-green-700">{info}</p>}
        <button
          type="submit"
          disabled={loading}
          className="w-full bg-brand text-white rounded py-2 font-medium disabled:opacity-60"
        >
          {loading ? "처리 중..." : "이메일 로그인"}
        </button>
        <button
          type="button"
          onClick={sendMagicLink}
          disabled={loading}
          className="w-full border rounded py-2 text-sm disabled:opacity-60"
        >
          매직 링크 받기 (비밀번호 없이)
        </button>
      </form>
    </main>
  );
}

// useSearchParams()는 prerender를 중단시키므로 Suspense 경계가 필요하다.
export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen flex items-center justify-center p-8">
          <p className="text-sm text-gray-500">불러오는 중...</p>
        </main>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
