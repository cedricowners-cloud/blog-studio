"use client";

/**
 * 로그인은 했지만 허락 목록(prompt_access)에 없는 사람이 보는 화면.
 *
 * 문지기(middleware.ts)가 이런 사람을 모든 화면에서 여기로 보낸다.
 * 여기서는 무엇을 하면 되는지만 알려 준다: 주인에게 이메일을 알리고, 허락을 받은 뒤 다시 확인한다.
 */
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { getBrowserSupabase } from "@/lib/supabase";
import { checkAccess, safeInternalPath } from "@/lib/access";

function WaitingBox() {
  const router = useRouter();
  const params = useSearchParams();
  const from = safeInternalPath(params.get("from"));

  const [email, setEmail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(
    params.get("check") === "failed"
      ? "사용 허락을 확인하지 못했습니다. 잠시 뒤 [다시 확인]을 눌러 주세요."
      : null,
  );

  useEffect(() => {
    getBrowserSupabase()
      .auth.getUser()
      .then(({ data }) => setEmail(data.user?.email ?? null));
  }, []);

  async function checkAgain() {
    setBusy(true);
    setNote(null);
    const sb = getBrowserSupabase();
    const { data } = await sb.auth.getUser();
    if (!data.user) {
      router.push("/login");
      router.refresh();
      return;
    }
    const access = await checkAccess(sb, data.user.id);
    if (access === "allowed") {
      // 화면을 통째로 새로 불러야 문지기가 허락 목록을 다시 본다.
      window.location.assign(from);
      return;
    }
    setBusy(false);
    setNote(
      access === "waiting"
        ? "방금 확인했는데 아직 허락 목록에 없습니다. 주인이 넣어 준 뒤에 다시 눌러 주세요."
        : "사용 허락을 확인하지 못했습니다. 잠시 뒤 다시 눌러 주세요.",
    );
  }

  async function signOut() {
    setBusy(true);
    await getBrowserSupabase().auth.signOut();
    router.push("/login");
    router.refresh();
  }

  return (
    <main className="min-h-screen flex items-center justify-center p-8">
      <div className="w-full max-w-md space-y-4 border rounded-lg p-6 bg-white">
        <h1 className="text-2xl font-bold">허락을 기다리는 중입니다</h1>
        <p className="text-sm text-neutral-700">
          가입과 로그인은 끝났습니다. 다만 이 도구는 주인이 허락한 사람만 쓸 수
          있습니다.
        </p>
        <ol className="list-decimal pl-5 text-sm text-neutral-700 space-y-1">
          <li>이 도구의 주인에게 아래 이메일을 알려 주세요.</li>
          <li>허락을 받았다고 들으면 [다시 확인]을 눌러 주세요.</li>
        </ol>
        <div className="rounded bg-neutral-100 px-3 py-2 text-sm">
          <div className="text-xs text-neutral-500">내 이메일</div>
          <div className="font-medium break-all">
            {email ?? "불러오는 중..."}
          </div>
        </div>
        {note && (
          <p className="text-sm text-amber-700" role="status">
            {note}
          </p>
        )}
        <button
          type="button"
          onClick={checkAgain}
          disabled={busy}
          className="w-full bg-brand text-white rounded py-2 font-medium disabled:opacity-60"
        >
          {busy ? "확인하는 중..." : "다시 확인"}
        </button>
        <button
          type="button"
          onClick={signOut}
          disabled={busy}
          className="w-full border rounded py-2 text-sm disabled:opacity-60"
        >
          로그아웃
        </button>
        <p className="text-xs text-neutral-500">
          크롬 확장 blog_studio 도우미도 같은 허락을 씁니다. 허락을 받으면
          확장에서도 프롬프트를 받을 수 있습니다.
        </p>
      </div>
    </main>
  );
}

// useSearchParams()는 prerender를 중단시키므로 Suspense 경계가 필요하다.
export default function WaitingPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen flex items-center justify-center p-8">
          <p className="text-sm text-gray-500">불러오는 중...</p>
        </main>
      }
    >
      <WaitingBox />
    </Suspense>
  );
}
