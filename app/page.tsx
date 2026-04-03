import LandingPage from "@/components/landing/LandingPage";
import { readAccounts, getActiveSession } from "@/lib/auth";
import { redirect } from "next/navigation";

export default function Home() {
  const session = getActiveSession();
  if (session) redirect("/dashboard");

  const accounts = readAccounts();
  // Accounts exist but active session needs reauth — go to dashboard for banner
  if (accounts.length > 0) redirect("/dashboard");

  return <LandingPage />;
}