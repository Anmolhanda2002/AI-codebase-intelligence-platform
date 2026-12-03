'use client';
import { useQuery } from '@tanstack/react-query';
import * as React from 'react';
import { api, apiPage, qs } from '@/lib/api';
import { useAppStore } from '@/lib/store';
import type { Branch, Me, Repository, RepositoryIndex } from '@/lib/types';

export const useMe = () => useQuery({ queryKey: ['me'], queryFn: () => api<Me>('/auth/me'), staleTime: 60_000 });

export function useCurrentOrg() {
  const me = useMe();
  const { organizationId, setOrganization } = useAppStore();
  const orgs = me.data?.organizations ?? [];
  const current = orgs.find((o) => o.id === organizationId) ?? orgs[0];
  React.useEffect(() => {
    if (current && current.id !== organizationId) setOrganization(current.id);
  }, [current, organizationId, setOrganization]);
  return { org: current, orgs, isLoading: me.isLoading };
}

export function useRepositories(params: { q?: string; page?: number; pageSize?: number } = {}) {
  const { org } = useCurrentOrg();
  return useQuery({
    queryKey: ['repositories', org?.id, params],
    queryFn: () => apiPage<Repository>(`/repositories${qs({ organizationId: org?.id, ...params })}`),
    enabled: Boolean(org),
    refetchInterval: (q) => (q.state.data?.data.some((r) => r.status === 'indexing' || r.latestIndex?.status === 'running' || r.latestIndex?.status === 'queued') ? 4000 : false),
  });
}

export function useRepository(id?: string | null) {
  return useQuery({
    queryKey: ['repository', id],
    queryFn: () => api<{ repository: Repository; branches: Branch[]; latestIndex: RepositoryIndex | null; role: string }>(`/repositories/${id}`),
    enabled: Boolean(id),
  });
}

/** The repository + branch currently selected in the top bar (shared by all analysis pages). */
export function useSelection() {
  const { repositoryId, branch, setRepository, setBranch } = useAppStore();
  const repos = useRepositories({ pageSize: 100 });
  const ready = (repos.data?.data ?? []).filter((r) => r.lastIndexedAt || r.status === 'ready');
  const selected = repos.data?.data.find((r) => r._id === repositoryId) ?? ready[0] ?? repos.data?.data[0];
  React.useEffect(() => {
    if (selected && selected._id !== repositoryId) setRepository(selected._id, selected.defaultBranch);
  }, [selected, repositoryId, setRepository]);
  const detail = useRepository(selected?._id);
  const branches = (detail.data?.branches ?? []).filter((b) => b.lastIndexedSha);
  const effectiveBranch = branch && branches.some((b) => b.name === branch) ? branch : selected?.defaultBranch ?? 'main';
  return {
    repository: selected,
    repositoryId: selected?._id,
    branch: effectiveBranch,
    branches,
    role: detail.data?.role,
    isLoading: repos.isLoading,
    hasRepos: (repos.data?.data.length ?? 0) > 0,
    isIndexed: branches.some((b) => b.name === effectiveBranch),
    setRepository,
    setBranch,
    all: repos.data?.data ?? [],
  };
}

export const canWrite = (role?: string) => role === 'developer' || role === 'admin' || role === 'owner';
