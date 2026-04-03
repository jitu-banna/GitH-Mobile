"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import {
  readAccounts,
  readActiveId,
  readTokenFor,
  writeTokenFor,
  addOrUpdateAccount,
  removeAccountById,
  setActiveAccount,
  clearAllAuth,
  clearNeedsReauth,
  fetchGHUser,
} from "@/lib/auth";

export async function addAccount(token: string) {
  if (!token || token.trim().length === 0) {
    return { error: "Token is required" };
  }

  const trimmed = token.trim();
  const user = await fetchGHUser(trimmed);
  if (!user) {
    return { error: "Invalid PAT. Please check permissions." };
  }

  const account = addOrUpdateAccount(
    {
      login: user.login,
      githubId: user.id,
      name: user.name,
      avatarUrl: user.avatar_url,
    },
    trimmed
  );

  setActiveAccount(account.id);
  revalidatePath("/dashboard");
  return { success: true as const, account };
}

export async function switchAccount(id: string) {
  const accounts = readAccounts();
  const target = accounts.find((a) => a.id === id);
  if (!target) return { error: "Account not found" };
  if (target.needsReauth) {
    return { error: "Session expired. Please re-authenticate." };
  }
  if (!readTokenFor(id)) {
    return { error: "No token stored for this account." };
  }

  setActiveAccount(id);
  revalidatePath("/dashboard");
  return { success: true as const };
}

export async function removeAccount(id: string) {
  const result = removeAccountById(id);
  if (!result.removed) return { error: "Account not found" };

  revalidatePath("/dashboard");
  return {
    success: true as const,
    wasActive: result.wasActive,
    nextActiveId: result.nextActiveId,
  };
}

export async function signOutCurrent() {
  const activeId = readActiveId();
  if (!activeId) redirect("/");
  removeAccountById(activeId);
  revalidatePath("/dashboard");
  redirect("/");
}

export async function signOutAll() {
  clearAllAuth();
  redirect("/");
}

export async function reauthenticate(id: string, token: string) {
  if (!token || token.trim().length === 0) {
    return { error: "Token is required" };
  }

  const accounts = readAccounts();
  const target = accounts.find((a) => a.id === id);
  if (!target) return { error: "Account not found" };

  const trimmed = token.trim();
  const user = await fetchGHUser(trimmed);
  if (!user) return { error: "Invalid PAT." };
  if (user.id !== target.githubId) {
    return { error: "This token belongs to a different GitHub account." };
  }

  writeTokenFor(id, trimmed);
  clearNeedsReauth(id);
  revalidatePath("/dashboard");
  return { success: true as const };
}