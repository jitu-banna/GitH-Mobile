"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import { X, Check, Plus, LogOut, Settings } from "lucide-react";
import {
  switchAccount,
  signOutAll,
} from "@/actions/accounts";
import { useEditStore } from "@/store/useEditStore";
import AccountAvatar from "./AccountAvatar";
import LoginModal from "./LoginModal";
import ManageAccountsModal from "./ManageAccountsModal";
import ConfirmModal from "./ConfirmModal";
import AlertModal from "./AlertModal";
import type { AccountMeta } from "@/lib/auth";

interface AccountSwitcherProps {
  isOpen: boolean;
  onClose: () => void;
  accounts: AccountMeta[];
  activeId: string | null;
}

type PendingAction =
  | { type: "switch"; id: string }
  | { type: "add" }
  | { type: "signout" }
  | null;

export default function AccountSwitcher({
  isOpen,
  onClose,
  accounts,
  activeId,
}: AccountSwitcherProps) {
  const router = useRouter();
  const queue = useEditStore((s) => s.queue);
  const isCommitting = useEditStore((s) => s.isCommitting);
  const resetForAccountSwitch = useEditStore((s) => s.resetForAccountSwitch);

  const [isAddOpen, setIsAddOpen] = useState(false);
  const [isManageOpen, setIsManageOpen] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingAction>(null);

  const [alertConfig, setAlertConfig] = useState<{
    isOpen: boolean;
    message: string;
    type: "info" | "success" | "error" | "warning";
  }>({ isOpen: false, message: "", type: "info" });

  const showAlert = (
    message: string,
    type: "info" | "success" | "error" | "warning" = "info"
  ) => setAlertConfig({ isOpen: true, message, type });

  const doSwitch = async (id: string) => {
    setSwitchingId(id);
    try {
      const res = await switchAccount(id);
      if (res.error) {
        showAlert(res.error, "error");
        return;
      }
      resetForAccountSwitch();
      onClose();
      router.refresh();
    } finally {
      setSwitchingId(null);
      setPending(null);
    }
  };

  const handleAddSuccess = () => {
    setIsAddOpen(false);
    resetForAccountSwitch();
    onClose();
    router.refresh();
  };

  const handleSignOutAll = async () => {
    resetForAccountSwitch();
    await signOutAll();
  };

  const trySwitch = (id: string) => {
    if (id === activeId) return;
    if (isCommitting) {
      showAlert("Commit in progress. Please wait for it to finish.", "error");
      return;
    }
    if (queue.length > 0) {
      setPending({ type: "switch", id });
      return;
    }
    doSwitch(id);
  };

  const tryAdd = () => {
    if (isCommitting) {
      showAlert("Commit in progress. Please wait for it to finish.", "error");
      return;
    }
    if (queue.length > 0) {
      setPending({ type: "add" });
      return;
    }
    setIsAddOpen(true);
  };

  const trySignOutAll = () => {
    if (isCommitting) {
      showAlert("Commit in progress. Please wait for it to finish.", "error");
      return;
    }
    if (queue.length > 0) {
      setPending({ type: "signout" });
      return;
    }
    handleSignOutAll();
  };

  const confirmPending = () => {
    if (!pending) return;
    const p = pending;
    setPending(null);
    if (p.type === "switch") doSwitch(p.id);
    else if (p.type === "add") setIsAddOpen(true);
    else if (p.type === "signout") handleSignOutAll();
  };

  const handleRemoveAccount = async (id: string) => {
    const { removeAccount } = await import("@/actions/accounts");
    const res = await removeAccount(id);
    if (res.error) {
      showAlert(res.error, "error");
      return;
    }
    if (res.wasActive) resetForAccountSwitch();
    router.refresh();
  };

  return (
    <>
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-sm px-0 sm:px-4"
          >
            <motion.div
              initial={{ y: "100%", opacity: 0, scale: 0.98 }}
              animate={{ y: 0, opacity: 1, scale: 1 }}
              exit={{ y: "100%", opacity: 0, scale: 0.98 }}
              transition={{ type: "spring", damping: 30, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-[420px] bg-[#F2F2F7] rounded-t-[20px] sm:rounded-[20px] overflow-hidden shadow-2xl flex flex-col max-h-[85vh]"
            >
              {/* Grabber */}
              <div className="sm:hidden flex justify-center pt-2 pb-1 shrink-0">
                <div className="w-9 h-[5px] rounded-full bg-black/20" />
              </div>

              {/* Header */}
              <div className="flex items-center justify-between px-4 pt-3 pb-3 shrink-0">
                <h2 className="text-[16px] font-semibold text-black tracking-tight">
                  Accounts
                </h2>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => setIsManageOpen(true)}
                    className="w-7 h-7 flex items-center justify-center rounded-full bg-black/5 text-[#8E8E93] active:bg-black/10 transition-colors"
                    aria-label="Manage accounts"
                  >
                    <Settings className="w-3.5 h-3.5" strokeWidth={2.4} />
                  </button>
                  <button
                    onClick={onClose}
                    className="w-7 h-7 flex items-center justify-center rounded-full bg-black/5 text-[#8E8E93] active:bg-black/10 transition-colors"
                    aria-label="Close"
                  >
                    <X className="w-4 h-4" strokeWidth={2.5} />
                  </button>
                </div>
              </div>

              {/* Body */}
              <div className="flex-1 overflow-y-auto px-4 pb-4 flex flex-col gap-2 custom-scrollbar">
                {accounts.map((account) => {
                  const isActive = account.id === activeId;
                  const isSwitching = switchingId === account.id;
                  return (
                    <button
                      key={account.id}
                      onClick={() => trySwitch(account.id)}
                      disabled={isActive || isSwitching}
                      className={`flex items-center gap-3 p-3 rounded-2xl text-left transition-colors ${
                        isActive ? "bg-[#007AFF]/10" : "bg-white active:bg-[#E5E5EA]"
                      }`}
                    >
                      <AccountAvatar
                        src={account.avatarUrl}
                        login={account.login}
                        size={36}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-[14px] font-semibold text-black truncate">
                          {account.name || account.login}
                        </div>
                        <div className="text-[12px] text-[#8E8E93] truncate mt-0.5">
                          @{account.login}
                          {account.needsReauth && (
                            <span className="text-[#FF9500] font-semibold ml-1.5">
                              · Session expired
                            </span>
                          )}
                        </div>
                      </div>
                      {isActive && (
                        <Check
                          className="w-5 h-5 text-[#007AFF] shrink-0"
                          strokeWidth={2.5}
                        />
                      )}
                      {isSwitching && (
                        <svg
                          className="w-4 h-4 animate-spin text-[#8E8E93] shrink-0"
                          viewBox="0 0 24 24"
                          fill="none"
                        >
                          <circle
                            cx="12"
                            cy="12"
                            r="9"
                            stroke="currentColor"
                            strokeWidth="2.5"
                            strokeOpacity="0.25"
                          />
                          <path
                            d="M21 12a9 9 0 0 0-9-9"
                            stroke="currentColor"
                            strokeWidth="2.5"
                            strokeLinecap="round"
                          />
                        </svg>
                      )}
                    </button>
                  );
                })}

                <button
                  onClick={tryAdd}
                  className="flex items-center justify-center gap-2 p-3 mt-1 rounded-2xl bg-white text-[#007AFF] text-[14px] font-semibold active:bg-[#E5E5EA] transition-colors"
                >
                  <Plus className="w-4 h-4" strokeWidth={2.5} />
                  Add Account
                </button>

                {accounts.length > 0 && (
                  <button
                    onClick={trySignOutAll}
                    className="flex items-center justify-center gap-2 p-3 mt-1 rounded-2xl text-[#FF3B30] text-[14px] font-semibold active:bg-[#FF3B30]/10 transition-colors"
                  >
                    <LogOut className="w-4 h-4" strokeWidth={2.5} />
                    Sign Out All
                  </button>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Add account sheet */}
      <LoginModal
        isOpen={isAddOpen}
        onClose={() => setIsAddOpen(false)}
        mode="add"
        onSuccess={handleAddSuccess}
      />

      {/* Manage sheet */}
      <ManageAccountsModal
        isOpen={isManageOpen}
        onClose={() => setIsManageOpen(false)}
        accounts={accounts}
        activeId={activeId}
        onRemove={(id) => handleRemoveAccount(id)}
      />

      {/* Queue warning */}
      <ConfirmModal
        isOpen={pending !== null}
        title="Uncommitted Changes"
        message={`You have ${queue.length} file${
          queue.length === 1 ? "" : "s"
        } in the commit queue. Continuing will discard ${
          queue.length === 1 ? "it" : "them"
        }.`}
        confirmText="Discard & Continue"
        isDestructive
        onCancel={() => setPending(null)}
        onConfirm={confirmPending}
      />

      <AlertModal
        isOpen={alertConfig.isOpen}
        message={alertConfig.message}
        type={alertConfig.type}
        onClose={() => setAlertConfig({ ...alertConfig, isOpen: false })}
      />
    </>
  );
}