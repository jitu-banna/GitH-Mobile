"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import LoginModal from "./LoginModal";

interface ExpiredSessionBannerProps {
  accountId: string;
  login: string;
}

export default function ExpiredSessionBanner({
  accountId,
  login,
}: ExpiredSessionBannerProps) {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);

  return (
    <>
      <div className="max-w-screen-md mx-auto px-4 pt-2">
        <div className="flex items-center gap-3 p-3 bg-[#FF9500]/10 rounded-2xl border border-[#FF9500]/25">
          <AlertTriangle
            className="w-5 h-5 text-[#FF9500] shrink-0"
            strokeWidth={2.4}
          />
          <div className="flex-1 min-w-0">
            <p className="text-[13px] font-semibold text-black">
              @{login} session expired
            </p>
            <p className="text-[12px] text-[#8E8E93] mt-0.5 leading-snug">
              Re-authenticate to continue using this account.
            </p>
          </div>
          <button
            onClick={() => setIsOpen(true)}
            className="px-3 py-1.5 bg-[#FF9500] active:bg-[#E08600] text-white text-[12px] font-semibold rounded-full shrink-0"
          >
            Re-auth
          </button>
        </div>
      </div>

      <LoginModal
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        mode="reauth"
        accountId={accountId}
        accountLogin={login}
        onSuccess={() => {
          setIsOpen(false);
          router.refresh();
        }}
      />
    </>
  );
}