import type { Metadata } from "next";
import Navbar from "@/components/Navbar";
import EditModal from "@/components/EditModal";
import ExpiredSessionBanner from "@/components/ExpiredSessionBanner";
import { readAccounts, readActiveId, getActiveAccountMeta } from "@/lib/auth";

export const metadata: Metadata = {
  title: "Dashboard",
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: {
      index: false,
      follow: false,
      noimageindex: true,
    },
  },
};

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const accounts = readAccounts();
  const activeId = readActiveId();
  const activeAccount = getActiveAccountMeta();

  return (
    <div className="min-h-screen bg-[#F2F2F7] relative">
      <Navbar accounts={accounts} activeId={activeId} />

      {activeAccount?.needsReauth && (
        <ExpiredSessionBanner
          accountId={activeAccount.id}
          login={activeAccount.login}
        />
      )}

      <main className="max-w-screen-md mx-auto px-4 pt-3 pb-6 pb-safe">
        {children}
      </main>

      <EditModal />
    </div>
  );
}