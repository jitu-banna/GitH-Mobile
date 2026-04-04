import RepoList from "@/components/RepoList";
import { getRepos } from "@/actions/github";
import { getActiveAccountMeta } from "@/lib/auth";

export default async function DashboardPage() {
  const repos = await getRepos();
  const activeAccount = getActiveAccountMeta();

  return (
    <RepoList
      initialRepos={repos}
      activeLogin={activeAccount?.login ?? null}
    />
  );
}
