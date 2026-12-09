export type Result<T> = { ok: true; data: T } | { ok: false; error: string; code?: string };

export type Auth =
  | { state: 'unconfigured' | 'disconnected' | 'connected' }
  | { state: 'pending'; userCode: string; expiresAt: number; pollAfter: number };

export interface AppSettings {
  clientId: string;
  slug: string;
  editable: boolean;
}

export interface RepoKey {
  owner: string;
  name: string;
}

export interface Repository extends RepoKey {
  id: number;
  description: string | null;
  visibility: string;
  shared: boolean;
  defaultBranch: string;
}

export interface RepositoryCollection {
  login: string;
  repos: Repository[];
  unavailable: number;
}

export interface TreeEntry {
  name: string;
  sha: string;
  size?: number;
  kind: 'directory' | 'file' | 'submodule' | 'symlink';
}

export interface Tree {
  entries: TreeEntry[];
  truncated: boolean;
}

export type Preview = { kind: 'text'; text: string } | { kind: 'binary' | 'large' };

export interface GitHubBridge {
  status(): Promise<Result<Auth>>;
  config(): Promise<Result<AppSettings>>;
  start(): Promise<Result<Auth>>;
  poll(): Promise<Result<Auth>>;
  cancel(): Promise<Result<void>>;
  disconnect(): Promise<Result<void>>;
  openSetup(): Promise<Result<void>>;
  openDevice(): Promise<Result<void>>;
  saveConfig(clientId: string, slug: string): Promise<Result<Auth>>;
  manageAccess(): Promise<Result<void>>;
  repositories(): Promise<Result<RepositoryCollection>>;
  branches(repo: RepoKey): Promise<Result<string[]>>;
  tree(repo: RepoKey, branch: string, sha?: string): Promise<Result<Tree>>;
  preview(repo: RepoKey, entry: TreeEntry): Promise<Result<Preview>>;
  copyCode(code: string): Promise<Result<void>>;
  copyLink(repo: RepoKey): Promise<Result<void>>;
  downloadFile(repo: RepoKey, entry: TreeEntry): Promise<Result<string | null>>;
  downloadZip(repo: RepoKey, branch: string): Promise<Result<string | null>>;
  onActive(callback: () => void): () => void;
}

export const githubBridge = (window as Window & { github?: GitHubBridge }).github;

export class GitHubRequestError extends Error {
  constructor(message: string, readonly code?: string) { super(message); }
}

export async function getResult<T>(request: Promise<Result<T>>): Promise<T> {
  const result = await request;
  if (!result.ok) throw new GitHubRequestError(result.error, result.code);
  return result.data;
}

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'Could not complete this action.';
}
