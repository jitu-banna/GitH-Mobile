"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { saveToken } from "@/actions/github";
import { addAccount, reauthenticate } from "@/actions/accounts";
import { KeyRound, Eye, EyeOff, AlertCircle } from "lucide-react";

type Mode = "first-time" | "add" | "reauth";

interface TokenFormProps {
  mode?: Mode;
  accountId?: string;
  onSuccess?: () => void;
}

export default function TokenForm({
  mode = "first-time",
  accountId,
  onSuccess,
}: TokenFormProps) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showToken, setShowToken] = useState(false);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    const formData = new FormData(e.currentTarget);
    const rawToken = (formData.get("token") as string) || "";

    if (mode === "first-time") {
      try {
        const result = await saveToken(formData);
        if (result?.error) {
          setError(result.error);
          setLoading(false);
        }
      } catch (err: any) {
        // Re-throw Next.js redirect
        if (
          typeof err?.digest === "string" &&
          err.digest.startsWith("NEXT_REDIRECT")
        ) {
          throw err;
        }
        setError(err?.message || "Sign in failed. Please try again.");
        setLoading(false);
      }
      return;
    }

    try {
      if (mode === "reauth") {
        if (!accountId) {
          setError("Missing account reference.");
          setLoading(false);
          return;
        }
        const res = await reauthenticate(accountId, rawToken);
        if (res.error) {
          setError(res.error);
          setLoading(false);
          return;
        }
        onSuccess?.();
        router.refresh();
      } else if (mode === "add") {
        const res = await addAccount(rawToken);
        if (res.error) {
          setError(res.error);
          setLoading(false);
          return;
        }
        onSuccess?.();
        router.refresh();
      }
    } catch (err: any) {
      setError(err?.message || "Something went wrong.");
      setLoading(false);
    }
  };

  const labels: Record<Mode, { idle: string; busy: string }> = {
    "first-time": { idle: "Sign In", busy: "Signing in…" },
    add: { idle: "Add Account", busy: "Adding…" },
    reauth: { idle: "Re-authenticate", busy: "Re-authenticating…" },
  };
  const label = labels[mode];

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3">
      <div className="relative">
        <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
          <KeyRound
            className="w-[18px] h-[18px] text-[#8E8E93]"
            strokeWidth={2.2}
          />
        </div>
        <input
          type={showToken ? "text" : "password"}
          name="token"
          id="token"
          required
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          placeholder="ghp_xxxxxxxxxxxxxxxxxxxx"
          className="block w-full pl-11 pr-11 py-3 bg-white rounded-[10px] text-[15px] text-black placeholder:text-[#8E8E93] outline-none focus:ring-2 focus:ring-[#007AFF66] transition-all"
        />
        <button
          type="button"
          onClick={() => setShowToken(!showToken)}
          className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-[#8E8E93] active:text-black transition-colors"
          aria-label={showToken ? "Hide token" : "Show token"}
          tabIndex={-1}
        >
          {showToken ? (
            <EyeOff className="w-[18px] h-[18px]" strokeWidth={2.2} />
          ) : (
            <Eye className="w-[18px] h-[18px]" strokeWidth={2.2} />
          )}
        </button>
      </div>

      {error && (
        <div className="flex items-start gap-2 px-3 py-2.5 bg-[#FF3B301A] rounded-[10px]">
          <AlertCircle
            className="w-4 h-4 text-[#FF3B30] shrink-0 mt-0.5"
            strokeWidth={2.4}
          />
          <p className="text-[13px] text-[#FF3B30] leading-snug font-medium">
            {error}
          </p>
        </div>
      )}

      <button
        type="submit"
        disabled={loading}
        className="w-full py-3 bg-[#007AFF] active:bg-[#0062CC] text-white text-[16px] font-semibold rounded-2xl transition-colors disabled:opacity-40 flex items-center justify-center gap-2"
      >
        {loading && (
          <svg
            className="w-4 h-4 animate-spin"
            viewBox="0 0 24 24"
            fill="none"
          >
            <circle
              cx="12"
              cy="12"
              r="9"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeOpacity="0.3"
            />
            <path
              d="M21 12a9 9 0 0 0-9-9"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
            />
          </svg>
        )}
        {loading ? label.busy : label.idle}
      </button>
    </form>
  );
}