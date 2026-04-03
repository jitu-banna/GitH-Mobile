"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import AccountAvatar from "./AccountAvatar";
import AccountSwitcher from "./AccountSwitcher";
import type { AccountMeta } from "@/lib/auth";

interface NavbarProps {
  accounts: AccountMeta[];
  activeId: string | null;
}

export default function Navbar({ accounts, activeId }: NavbarProps) {
  const [isSwitcherOpen, setIsSwitcherOpen] = useState(false);
  const activeAccount = accounts.find((a) => a.id === activeId);

  return (
    <>
      <header className="sticky top-0 z-50 w-full bg-[#F2F2F7]/80 backdrop-blur-xl border-b border-[#C6C6C8]/40">
        <div className="flex h-12 items-center justify-between px-4 max-w-screen-md mx-auto w-full">
          {/* Brand */}
          <div className="flex items-center gap-2 min-w-0">
            <img
              src="/logo.png"
              alt="GitH Mobile"
              className="w-7 h-7 rounded-[7px] object-cover shrink-0"
            />
            <span className="text-[17px] font-semibold text-black tracking-tight truncate">
              GitH Mobile
            </span>
          </div>

          {/* Account switcher trigger */}
          {activeAccount && (
            <button
              onClick={() => setIsSwitcherOpen(true)}
              className="flex items-center gap-2 pl-1 pr-2.5 h-8 rounded-full bg-white border border-[#C6C6C8]/50 active:bg-[#E5E5EA] transition-colors shrink-0"
              aria-label="Switch account"
            >
              <AccountAvatar
                src={activeAccount.avatarUrl}
                login={activeAccount.login}
                size={24}
              />
              <span className="text-[13px] font-medium text-black truncate max-w-[100px]">
                @{activeAccount.login}
              </span>
              <ChevronDown
                className="w-3.5 h-3.5 text-[#8E8E93] shrink-0"
                strokeWidth={2.5}
              />
            </button>
          )}
        </div>
      </header>

      <AccountSwitcher
        isOpen={isSwitcherOpen}
        onClose={() => setIsSwitcherOpen(false)}
        accounts={accounts}
        activeId={activeId}
      />
    </>
  );
}