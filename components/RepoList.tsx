"use client";

import { useState, useMemo, useEffect } from "react";
import { Plus } from "lucide-react";
import RepoCard from "./RepoCard";
import RepoSearch from "./RepoSearch";
import AlertModal from "./AlertModal";
import CreateRepoModal from "./CreateRepoModal";
import { filterAndRankRepos } from "@/lib/utils";
import { searchGitHubRepos } from "@/actions/github";

export default function RepoList({
  initialRepos,
  activeLogin,
}: {
  initialRepos: any[];
  activeLogin?: string | null;
}) {
  const [sortBy, setSortBy] = useState<"latest" | "name">("latest");
  const [query, setQuery] = useState("");
  const [isCreateOpen, setIsCreateOpen] = useState(false);

  const [serverResults, setServerResults] = useState<any[] | null>(null);
  const [isSearchingServer, setIsSearchingServer] = useState(false);
  const [alertConfig, setAlertConfig] = useState({
    isOpen: false,
    message: "",
    type: "info" as "info" | "success" | "error" | "warning",
  });

  const total = initialRepos?.length || 0;
  const isSearching = query.trim().length > 0;

  const existingRepoNames = useMemo(
    () => (initialRepos || []).map((r) => String(r?.name || "")),
    [initialRepos]
  );

  // Reset server results when query changes
  useEffect(() => {
    setServerResults(null);
  }, [query]);

  const displayedRepos = useMemo(() => {
    if (serverResults !== null) return serverResults;
    if (!initialRepos) return [];

    if (isSearching) {
      return filterAndRankRepos(initialRepos, query);
    }

    const reposCopy = [...initialRepos];

    if (sortBy === "name") {
      return reposCopy.sort((a, b) => a.name.localeCompare(b.name));
    }
    return reposCopy.sort((a, b) => {
      const dateA = new Date(a.pushed_at || a.updated_at).getTime();
      const dateB = new Date(b.pushed_at || b.updated_at).getTime();
      return dateB - dateA;
    });
  }, [initialRepos, sortBy, query, isSearching, serverResults]);

  const countLabel =
    serverResults !== null
      ? `${serverResults.length} repositories (GitHub)`
      : isSearching
      ? `${displayedRepos.length} of ${total} repositories`
      : `${total} ${total === 1 ? "repository" : "repositories"}`;

  const handleServerSearch = async () => {
    setIsSearchingServer(true);
    try {
      const res = await searchGitHubRepos(query);
      if (res.error) {
        setAlertConfig({ isOpen: true, message: res.error, type: "error" });
        return;
      }
      if (res.repos && res.repos.length > 0) {
        setServerResults(res.repos);
      } else {
        setAlertConfig({
          isOpen: true,
          message: "No repositories found on GitHub.",
          type: "info",
        });
      }
    } catch (err: any) {
      setAlertConfig({
        isOpen: true,
        message: err.message || "Failed to search",
        type: "error",
      });
    } finally {
      setIsSearchingServer(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {/* iOS Large Title + New Repo Button */}
      <div className="px-1 pt-1 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[28px] font-bold text-black tracking-tight leading-tight">
            Repositories
          </h1>
          <p className="text-[13px] text-[#8E8E93] mt-0.5">{countLabel}</p>
        </div>

        <button
          onClick={() => setIsCreateOpen(true)}
          className="h-9 px-3.5 bg-[#007AFF] active:bg-[#0062CC] text-white text-[14px] font-semibold rounded-full transition-colors flex items-center gap-1.5 shrink-0 shadow-[0_2px_8px_rgba(0,122,255,0.25)]"
          aria-label="Create new repository"
        >
          <Plus className="w-4 h-4" strokeWidth={2.8} />
          <span>New</span>
        </button>
      </div>

      {/* Search */}
      <RepoSearch query={query} setQuery={setQuery} />

      {/* iOS Segmented Control — disabled while searching */}
      <div
        className={`bg-[#767680]/[0.12] rounded-[9px] p-[3px] flex gap-0.5 transition-opacity ${
          isSearching ? "opacity-50 pointer-events-none" : ""
        }`}
        aria-disabled={isSearching}
      >
        <button
          onClick={() => setSortBy("latest")}
          className={`flex-1 py-[7px] text-[13px] rounded-[7px] transition-all duration-150 ${
            sortBy === "latest"
              ? "bg-white text-black font-semibold shadow-[0_1px_3px_rgba(0,0,0,0.08)]"
              : "text-black/60 font-medium"
          }`}
        >
          Latest
        </button>
        <button
          onClick={() => setSortBy("name")}
          className={`flex-1 py-[7px] text-[13px] rounded-[7px] transition-all duration-150 ${
            sortBy === "name"
              ? "bg-white text-black font-semibold shadow-[0_1px_3px_rgba(0,0,0,0.08)]"
              : "text-black/60 font-medium"
          }`}
        >
          Name (A–Z)
        </button>
      </div>

      {/* List / Empty states */}
      {displayedRepos.length === 0 ? (
        isSearching ? (
          <div className="bg-white rounded-2xl py-10 px-4 text-center flex flex-col items-center gap-3">
            <p className="text-[15px] text-black font-medium break-words">
              No repositories match &quot;{query}&quot;
            </p>
            <button
              onClick={handleServerSearch}
              disabled={isSearchingServer}
              className="mt-2 px-5 py-2 bg-[#007AFF] active:bg-[#0062CC] text-white text-[14px] font-semibold rounded-full transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {isSearchingServer && (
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
              {isSearchingServer ? "Searching GitHub..." : "Search on GitHub"}
            </button>
          </div>
        ) : (
          <div className="bg-white rounded-2xl py-12 px-4 text-center flex flex-col items-center gap-3">
            <p className="text-[15px] text-[#8E8E93]">
              No repositories found.
            </p>
            <button
              onClick={() => setIsCreateOpen(true)}
              className="px-5 py-2.5 bg-[#007AFF] active:bg-[#0062CC] text-white text-[14px] font-semibold rounded-full transition-colors flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" strokeWidth={2.6} />
              Create Repository
            </button>
          </div>
        )
      ) : (
        <div className="flex flex-col gap-2.5">
          {displayedRepos.map((repo: any) => (
            <RepoCard key={repo.id} repo={repo} />
          ))}
        </div>
      )}

      {/* Create Repository Modal */}
      <CreateRepoModal
        isOpen={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        existingRepoNames={existingRepoNames}
        activeLogin={activeLogin}
        onCreated={() => {
          setQuery("");
          setServerResults(null);
        }}
      />

      {/* Alert Modal for Server Search */}
      <AlertModal
        isOpen={alertConfig.isOpen}
        message={alertConfig.message}
        type={alertConfig.type}
        onClose={() => setAlertConfig({ ...alertConfig, isOpen: false })}
      />
    </div>
  );
}
