import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowRight, Copy, ExternalLink, GitFork, Link2, LogOut, RefreshCw, Search, X } from 'lucide-react';
import { errorText, getResult, githubBridge, GitHubRequestError, type AppSettings, type Auth,
  type GitHubBridge, type Repository, type RepositoryCollection } from './bridge';
import { RepositoryView, RepoVisibility } from './RepositoryView';

const scopes = [['all', 'All repos'], ['personal', 'Personal'], ['shared', 'Shared']] as const;
type Scope = typeof scopes[number][0];

export function GitHubApp() {
  return githubBridge ? <GitHubWorkspace api={githubBridge} /> : <main className="page github-page">
    <h1 className="page-title">GitHub</h1>
    <p className="github-message">Open this workspace from the Vela desktop app.</p>
  </main>;
}

function GitHubWorkspace({ api }: { api: GitHubBridge }) {
  const [auth, setAuth] = useState<Auth | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [load, setLoad] = useState(0);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [collection, setCollection] = useState<RepositoryCollection | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const opening = useRef(false);
  const lastOpened = useRef<HTMLButtonElement | null>(null);
  const restoreFocus = useRef(false);
  const connected = auth?.state === 'connected';

  const reportError = useCallback((issue: unknown, shownInView = false) => {
    const state = issue instanceof GitHubRequestError ? issue.code : undefined;
    if (state === 'SIGNED_OUT' || state === 'SIGN_IN_ENDED') {
      setAuth({ state: 'disconnected' });
      setCollection(null);
      setSelected(null);
    }
    if (!shownInView || state === 'SIGNED_OUT') {
      setNotice('');
      setError(errorText(issue));
    }
  }, []);

  const reportNotice = useCallback((message: string) => {
    setError('');
    setNotice(message);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timeout = setTimeout(() => setNotice(''), 3500);
    return () => clearTimeout(timeout);
  }, [notice]);

  useEffect(() => {
    const open = async () => {
      if (opening.current) return;
      opening.current = true;
      try {
        const current = await getResult(api.status());
        setAuth(current.state === 'disconnected' ? await getResult(api.start()) : current);
        if (current.state === 'connected') setLoad(number => number + 1);
        const config = await getResult(api.config());
        setSettings(config);
      } catch (issue) {
        setAuth(value => value || { state: 'disconnected' });
        reportError(issue);
        void getResult(api.config()).then(setSettings).catch(() => {});
      } finally {
        opening.current = false;
      }
    };
    void open();
    return api.onActive(() => { void open(); });
  }, [api, reportError]);

  useEffect(() => {
    if (auth?.state !== 'pending') return;
    let ignore = false;
    const timeout = setTimeout(() => {
      void getResult(api.poll()).then(value => {
        if (!ignore) setAuth(value);
      }).catch(issue => {
        if (ignore) return;
        reportError(issue);
        const ended = issue instanceof GitHubRequestError && issue.code === 'SIGN_IN_ENDED';
        if (!ended) setAuth(value => value?.state === 'pending' ? { ...value, pollAfter: 5000 } : value);
      });
    }, auth.pollAfter);
    return () => { ignore = true; clearTimeout(timeout); };
  }, [api, auth, reportError]);

  useEffect(() => {
    if (!connected) return;
    let ignore = false;
    setLoadingRepos(true);
    void getResult(api.repositories()).then(data => {
      if (ignore) return;
      setCollection(data);
      setSelected(id => data.repos.some(repo => repo.id === id) ? id : null);
      setError('');
    }).catch(issue => {
      if (!ignore) reportError(issue);
    }).finally(() => { if (!ignore) setLoadingRepos(false); });
    return () => { ignore = true; };
  }, [api, connected, load, reportError]);

  useEffect(() => {
    if (selected !== null || !restoreFocus.current) return;
    restoreFocus.current = false;
    const repoButton = lastOpened.current;
    if (repoButton?.isConnected) repoButton.focus();
  }, [selected]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await action(); } catch (issue) { reportError(issue); } finally { setBusy(false); }
  }

  const start = () => void run(async () => setAuth(await getResult(api.start())));
  const signOut = () => void run(async () => {
    await getResult(api.disconnect());
    setAuth({ state: 'disconnected' });
    setCollection(null);
    setLoadingRepos(false);
    setSelected(null);
    setNotice('');
  });
  const openSimple = (request: () => ReturnType<GitHubBridge['openDevice']>) => {
    void getResult(request()).catch(reportError);
  };
  const repository = collection?.repos.find(item => item.id === selected);
  const showingSetup = editing || auth?.state === 'unconfigured';

  return <main className="page github-page">
    {error && <div className="github-alert" role="alert">
      <p>{error}</p>
      <button type="button" className="btn ghost sm" aria-label="Dismiss error" onClick={() => setError('')}>
        <X aria-hidden="true" />
      </button>
    </div>}
    {connected && collection ? <>
      <div hidden={!!repository}>
        <RepositoryOverview collection={collection} busy={busy} loading={loadingRepos}
          onOpen={(repo, button) => { lastOpened.current = button; setSelected(repo.id); setError(''); setNotice(''); }}
          onCopy={repo => void getResult(api.copyLink(repo)).then(() => reportNotice('Repository link copied')).catch(reportError)}
          onAccess={() => openSimple(api.manageAccess)}
          onRefresh={() => { setError(''); setLoad(number => number + 1); }}
          onSignOut={signOut} />
      </div>
      {repository && <RepositoryView key={repository.id} api={api} repo={repository} onError={reportError}
        onNotice={reportNotice} onBack={() => {
          restoreFocus.current = true;
          setSelected(null);
          setError('');
          setNotice('');
        }} />}
    </> : connected ? <StatePanel title="Repositories">
      {loadingRepos ? <p role="status">Loading repositories…</p> : <div className="workspace-toolbar">
        <button type="button" className="btn" onClick={() => setLoad(number => number + 1)}>Retry repositories</button>
        <button type="button" className="btn ghost" disabled={busy} onClick={signOut}>Sign out</button>
      </div>}
    </StatePanel> : showingSetup ? <GitHubSetup settings={settings} busy={busy} editing={editing}
      onSubmit={(clientId, slug) => void run(async () => {
        const next = await getResult(api.saveConfig(clientId, slug));
        setAuth(next);
        setSettings(await getResult(api.config()));
        setEditing(false);
      })} onOpen={() => openSimple(api.openSetup)} onBack={editing ? () => setEditing(false) : undefined} />
      : auth?.state === 'pending' ? <SignInPanel>
        <p>Enter this code on GitHub to connect your account, then return to Vela.</p>
        <div className="github-device">
          <code className="github-device-code">{auth.userCode}</code>
          <button type="button" className="btn primary" onClick={() => void getResult(api.copyCode(auth.userCode))
            .then(() => reportNotice('Sign-in code copied')).catch(reportError)}>
            <Copy aria-hidden="true" /> Copy code
          </button>
        </div>
        <div className="workspace-toolbar">
          <button type="button" className="btn" onClick={() => openSimple(api.openDevice)}>
            <ExternalLink aria-hidden="true" /> Open GitHub
          </button>
          <button type="button" className="btn ghost" disabled={busy} onClick={() => void run(async () => {
            await getResult(api.cancel());
            setAuth({ state: 'disconnected' });
          })}>Cancel</button>
        </div>
      </SignInPanel> : <SignInPanel>
        {!auth ? <p role="status">Checking your GitHub session…</p> : <>
          <p>Sign in to browse the repositories GitHub authorizes Vela to read.</p>
          <div className="workspace-toolbar">
            <button type="button" className="btn primary" disabled={busy} onClick={start}>
              <ExternalLink aria-hidden="true" /> Sign in to GitHub
            </button>
            {settings?.editable && <button type="button" className="btn" disabled={busy}
              onClick={() => { setEditing(true); setError(''); }}>GitHub App settings</button>}
            {error && <button type="button" className="btn ghost" disabled={busy} onClick={signOut}>Clear saved session</button>}
          </div>
        </>}
      </SignInPanel>}
    <div className={'toast' + (notice ? ' visible' : '')} role="status">{notice}</div>
  </main>;
}

function StatePanel({ title, children }: { title: string; children: ReactNode }) {
  return <section className="github-state card-panel">
    <h1 className="page-title">{title}</h1>
    {children}
  </section>;
}

function SignInPanel({ children }: { children: ReactNode }) {
  return <section className="github-state github-signin card-panel" aria-labelledby="github-signin-title">
    <div className="github-signin-icon"><GitFork aria-hidden="true" /></div>
    <h1 className="page-title" id="github-signin-title">Sign in to GitHub</h1>
    {children}
  </section>;
}

function GitHubSetup({ settings, busy, editing, onSubmit, onOpen, onBack }: {
  settings: AppSettings | null;
  busy: boolean;
  editing: boolean;
  onSubmit: (clientId: string, slug: string) => void;
  onOpen: () => void;
  onBack?: () => void;
}) {
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    onSubmit(String(values.get('clientId') || '').trim(), String(values.get('slug') || '').trim().toLowerCase());
  };
  return <SignInPanel>
    <p>{editing ? 'Change the GitHub App this installation uses.'
      : 'GitHub sign-in needs a one-time setup by the Vela maintainer.'}</p>
    <details className="github-maintainer" open={editing || undefined}>
      <summary>Maintainer setup</summary>
      <form onSubmit={submit} className="github-config">
        <p>Use a GitHub App with Device Flow enabled and read-only Contents permission.</p>
        <label className="field">Public Client ID
          <input name="clientId" required maxLength={100} defaultValue={settings?.clientId} autoComplete="off" spellCheck={false} />
        </label>
        <label className="field">GitHub App slug
          <input name="slug" required maxLength={100} defaultValue={settings?.slug} autoComplete="off" spellCheck={false} />
        </label>
        <div className="workspace-toolbar">
          <button type="submit" className="btn primary" disabled={busy}>Save and sign in</button>
          <button type="button" className="btn" onClick={onOpen}><ExternalLink aria-hidden="true" /> Register a GitHub App</button>
          {onBack && <button type="button" className="btn ghost" onClick={onBack}>Back</button>}
        </div>
      </form>
    </details>
  </SignInPanel>;
}

function RepositoryOverview({ collection, busy, loading, onOpen, onCopy, onAccess, onRefresh, onSignOut }: {
  collection: RepositoryCollection; busy: boolean; loading: boolean;
  onOpen: (repo: Repository, button: HTMLButtonElement) => void; onCopy: (repo: Repository) => void;
  onAccess: () => void; onRefresh: () => void; onSignOut: () => void;
}) {
  const { repos, login, unavailable } = collection;
  const [scope, setScope] = useState<Scope>('all');
  const [query, setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const term = query.trim().toLowerCase();
  const visible = repos.filter(repo => (scope === 'all' || repo.shared === (scope === 'shared'))
    && (repo.owner + '/' + repo.name).toLowerCase().includes(term));

  return <>
    <header className="github-heading">
      <div><p className="caption github-account">@{login}</p><h1 className="page-title">Repositories</h1></div>
      <div className="workspace-toolbar">
        <button type="button" className="btn sm" onClick={onAccess}>Manage access</button>
        <button type="button" className="btn sm" disabled={loading} onClick={onRefresh}>
          <RefreshCw aria-hidden="true" /> Refresh
        </button>
        <button type="button" className="btn ghost sm" disabled={busy} onClick={onSignOut}>
          <LogOut aria-hidden="true" /> Sign out
        </button>
      </div>
    </header>
    <div className="github-overview-toolbar">
      <label className="github-search field">
        <Search size={16} aria-hidden="true" /><span className="github-sr">Search repositories</span>
        <input ref={search} type="search" placeholder="Search by name or owner" value={query}
          onChange={event => setQuery(event.target.value)} />
        {query && <button type="button" className="btn ghost sm" aria-label="Clear search" onClick={() => {
          setQuery('');
          search.current?.focus();
        }}><X aria-hidden="true" /></button>}
      </label>
      <div className="github-filters" role="group" aria-label="Repository ownership">
        {scopes.map(([value, label]) => <button type="button" key={value}
          className={'chip' + (scope === value ? ' active' : '')}
          aria-pressed={scope === value} onClick={() => setScope(value)}>{label}</button>)}
      </div>
    </div>
    {loading && <p role="status" className="github-message">Refreshing repositories…</p>}
    {unavailable > 0 && <p role="status" className="github-message">
      GitHub could not list repos from {unavailable} {unavailable === 1 ? 'installation' : 'installations'}. Check access and refresh.
    </p>}
    {visible.length === 0 ? <div className="card-panel github-state">
      <h2 className="section-title">{repos.length ? 'No matching repositories' : 'No authorized repositories'}</h2>
      <p>{repos.length ? 'Try a different search or ownership filter.'
        : 'Grant this GitHub App access to a personal or shared repository, then refresh.'}</p>
      {!repos.length && <button type="button" className="btn primary" onClick={onAccess}>Manage access</button>}
    </div> : <div className="github-repo-grid">
      {visible.map(repo => <article className="card github-repo-card" key={repo.id}>
        <p className="caption">{repo.owner}{repo.shared ? ' · Shared' : ''}</p>
        <div className="github-card-title"><h2>{repo.name}</h2><RepoVisibility repo={repo} /></div>
        {repo.description && <p className="github-muted">{repo.description}</p>}
        <div className="workspace-toolbar github-card-actions">
          <button type="button" className="btn sm" aria-label={'Open repo ' + repo.owner + '/' + repo.name}
            onClick={event => onOpen(repo, event.currentTarget)}>
            Open repo <ArrowRight aria-hidden="true" />
          </button>
          <button type="button" className="btn ghost sm" aria-label={'Copy link for ' + repo.owner + '/' + repo.name}
            onClick={() => onCopy(repo)}><Link2 aria-hidden="true" /> Copy link</button>
        </div>
      </article>)}
    </div>}
  </>;
}
