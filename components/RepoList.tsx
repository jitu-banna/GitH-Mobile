"use client";

import { useState, useMemo } from "react";
import RepoCard from "./RepoCard";
import RepoSearch from "./RepoSearch";
import { filterAndRankRepos } from "@/lib/utils";

export default function RepoList({ initialRepos }: { initialRepos: any[] }) {
  const [sortBy, setSortBy] = useState<"latest" | "name">("latest");
  const [query, setQuery] = useState("");

  const total = initialRepos?.length || 0;
  const isSearching = query.trim().length > 0;

  const displayedRepos = useMemo(() => {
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
  }, [initialRepos, sortBy, query, isSearching]);

  const countLabel = isSearching
    ? `${displayedRepos.length} of ${total} repositories`
    : `${total} ${total === 1 ? "repository" : "repositories"}`;

  return (
    <div className="flex flex-col gap-3">
      {/* iOS Large Title */}
      <div className="px-1 pt-1">
        <h1 className="text-[28px] font-bold text-black tracking-tight leading-tight">
          Repositories
        </h1>
        <p className="text-[13px] text-[#8E8E93] mt-0.5">{countLabel}</p>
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
            <p className="text-[13px] text-[#8E8E93]">
              Try a different search term
            </p>
            <button
              onClick={() => setQuery("")}
              className="mt-2 px-5 py-2 bg-[#007AFF] active:bg-[#0062CC] text-white text-[14px] font-semibold rounded-full transition-colors"
            >
              Clear search
            </button>
          </div>
        ) : (
          <div className="bg-white rounded-2xl py-12 px-4 text-center">
            <p className="text-[15px] text-[#8E8E93]">
              No repositories found.
            </p>
          </div>
        )
      ) : (
        <div className="flex flex-col gap-2.5">
          {displayedRepos.map((repo: any) => (
            <RepoCard key={repo.id} repo={repo} />
          ))}
        </div>
      )}
    </div>
  );
}