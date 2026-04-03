"use client";

import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, Trash2 } from "lucide-react";
import AccountAvatar from "./AccountAvatar";
import ConfirmModal from "./ConfirmModal";
import type { AccountMeta } from "@/lib/auth";

interface ManageAccountsModalProps {
  isOpen: boolean;
  onClose: () => void;
  accounts: AccountMeta[];
  activeId: string | null;
  onRemove: (id: string) => void | Promise<void>;
}

export default function ManageAccountsModal({
  isOpen,
  onClose,
  accounts,
  activeId,
  onRemove,
}: ManageAccountsModalProps) {
  const [pendingRemove, setPendingRemove] = useState<AccountMeta | null>(null);
  const [isRemoving, setIsRemoving] = useState(false);

  const confirmRemove = async () => {
    if (!pendingRemove) return;
    setIsRemoving(true);
    try {
      await onRemove(pendingRemove.id);
      setPendingRemove(null);
    } finally {
      setIsRemoving(false);
    }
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
            className="fixed inset-0 z-[10000] flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-sm px-0 sm:px-4"
          >
            <motion.div
              initial={{ y: "100%", opacity: 0, scale: 0.98 }}
              animate={{ y: 0, opacity: 1, scale: 1 }}
              exit={{ y: "100%", opacity: 0, scale: 0.98 }}
              transition={{ type: "spring", damping: 30, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-[420px] bg-[#F2F2F7] rounded-t-[20px] sm:rounded-[20px] overflow-hidden shadow-2xl flex flex-col max-h-[85vh]"
            >
              <div className="sm:hidden flex justify-center pt-2 pb-1 shrink-0">
                <div className="w-9 h-[5px] rounded-full bg-black/20" />
              </div>

              <div className="flex items-center justify-between px-4 pt-3 pb-3 shrink-0">
                <h2 className="text-[16px] font-semibold text-black tracking-tight">
                  Manage Accounts
                </h2>
                <button
                  onClick={onClose}
                  className="w-7 h-7 flex items-center justify-center rounded-full bg-black/5 text-[#8E8E93] active:bg-black/10 transition-colors"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" strokeWidth={2.5} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto px-4 pb-4 flex flex-col gap-2 custom-scrollbar">
                {accounts.length === 0 ? (
                  <div className="text-center text-[13px] text-[#8E8E93] py-8 bg-white rounded-2xl">
                    No accounts
                  </div>
                ) : (
                  accounts.map((account) => (
                    <div
                      key={account.id}
                      className="flex items-center gap-3 p-3 rounded-2xl bg-white"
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
                          {account.id === activeId && (
                            <span className="text-[#007AFF] font-semibold ml-1.5">
                              · Active
                            </span>
                          )}
                          {account.needsReauth && (
                            <span className="text-[#FF9500] font-semibold ml-1.5">
                              · Expired
                            </span>
                          )}
                        </div>
                      </div>
                      <button
                        onClick={() => setPendingRemove(account)}
                        className="w-8 h-8 flex items-center justify-center rounded-full bg-[#FF3B30]/15 text-[#FF3B30] active:bg-[#FF3B30]/25 transition-colors shrink-0"
                        aria-label={`Remove ${account.login}`}
                      >
                        <Trash2 className="w-4 h-4" strokeWidth={2.2} />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <ConfirmModal
        isOpen={pendingRemove !== null}
        title="Remove Account"
        message={
          pendingRemove
            ? `@${pendingRemove.login} will be signed out from this device. The token will be deleted.`
            : ""
        }
        confirmText="Remove"
        isDestructive
        loading={isRemoving}
        onCancel={() => setPendingRemove(null)}
        onConfirm={confirmRemove}
      />
    </>
  );
}