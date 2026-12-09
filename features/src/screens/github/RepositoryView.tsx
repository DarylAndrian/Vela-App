import { useEffect, useState, type ReactNode } from 'react';
import { Archive, ArrowLeft, Download, File, Folder, FolderOpen, GitBranch, Link2 } from 'lucide-react';
import Markdown from 'react-markdown';
import { errorText, getResult, type GitHubBridge, type Preview, type Repository, type Tree, type TreeEntry } from './bridge';

type ReportError = (error: unknown, shownInView?: boolean) => void;
type Notice = (message: string) => void;
interface RepoProps {
  api: GitHubBridge;
  repo: Repository;
  onError: ReportError;
  onNotice: Notice;
}

export function RepoVisibility({ repo }: { repo: Repository }) {
  return <span className="badge github-visibility">{repo.visibility}</span>;
}

export function RepositoryView({ api, repo, onError, onNotice, onBack }: RepoProps & { onBack: () => void }) {
  const [branches, setBranches] = useState<string[] | null>(null);
  const [branch, setBranch] = useState('');
  const [branchError, setBranchError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [transfer, setTransfer] = useState(false);

  useEffect(() => {
    let ignore = false;
    setBranchError('');
    void getResult(api.branches(repo)).then(items => {
      if (ignore) return;
      setBranches(items);
      setBranch(current => items.includes(current) ? current
        : items.includes(repo.defaultBranch) ? repo.defaultBranch : items[0] || '');
    }).catch(error => {
      if (ignore) return;
      setBranchError(errorText(error));
      onError(error, true);
    });
    return () => { ignore = true; };
  }, [api, repo, attempt, onError]);

  async function download(request: () => ReturnType<GitHubBridge['downloadZip']>) {
    setTransfer(true);
    try {
      const file = await getResult(request());
      if (file) onNotice('Saved ' + file);
    } catch (error) {
      onError(error);
    } finally {
      setTransfer(false);
    }
  }

  return <>
    <button type="button" className="btn ghost github-back" onClick={onBack}>
      <ArrowLeft aria-hidden="true" /> Repositories
    </button>
    <header className="github-heading">
      <div>
        <div className="github-repo-meta">
          <span>{repo.owner}{repo.shared ? ' · Shared' : ''}</span><RepoVisibility repo={repo} />
        </div>
        <h1 className="page-title" tabIndex={-1} ref={focusHeading}>{repo.name}</h1>
      </div>
      <div className="workspace-toolbar">
        <button type="button" className="btn" onClick={() => void getResult(api.copyLink(repo))
          .then(() => onNotice('Repository link copied')).catch(onError)}>
          <Link2 aria-hidden="true" /> Copy repo link
        </button>
        <button type="button" className="btn primary" disabled={!branch || transfer}
          onClick={() => void download(() => api.downloadZip(repo, branch))}>
          <Archive aria-hidden="true" /> Download ZIP
        </button>
      </div>
    </header>
    {transfer && <p className="github-message" role="status">Saving download…</p>}
    {branchError ? <div className="github-state card-panel">
      <p>{branchError}</p>
      <button type="button" className="btn" onClick={() => setAttempt(n => n + 1)}>Retry branches</button>
    </div> : !branches ? <p className="github-message" role="status">Loading branches…</p>
      : !branch ? <p className="github-message">This repository has no branches yet.</p>
        : <BranchWorkspace key={branch} api={api} repo={repo} branch={branch} onError={onError}
          transfer={transfer} onDownload={entry => void download(() => api.downloadFile(repo, entry))}
          branchPicker={<label className="github-branch field">
            <GitBranch size={16} aria-hidden="true" /><span className="github-sr">Branch</span>
            <select value={branch} title={branch} onChange={event => setBranch(event.target.value)}>
              {branches.map(name => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>} />}
  </>;
}

function focusHeading(element: HTMLHeadingElement | null) {
  element?.focus({ preventScroll: true });
}

interface Selected extends TreeEntry {
  path: string;
}

function BranchWorkspace({ api, repo, branch, branchPicker, onError, onDownload, transfer }:
  Omit<RepoProps, 'onNotice'> & {
    branch: string; branchPicker: ReactNode; transfer: boolean; onDownload: (entry: TreeEntry) => void;
  }) {
  const [root, setRoot] = useState<Tree | null>(null);
  const [rootError, setRootError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [file, setFile] = useState<Selected | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [previewAttempt, setPreviewAttempt] = useState(0);

  useEffect(() => {
    let ignore = false;
    setRootError('');
    void getResult(api.tree(repo, branch)).then(data => {
      if (ignore) return;
      setRoot(data);
      const readme = data.entries.find(item => item.kind === 'file' && /^readme(?:\.md|\.markdown)?$/i.test(item.name));
      if (readme) setFile({ ...readme, path: readme.name });
    }).catch(error => {
      if (ignore) return;
      setRootError(errorText(error));
      onError(error, true);
    });
    return () => { ignore = true; };
  }, [api, repo, branch, attempt, onError]);

  useEffect(() => {
    let ignore = false;
    setPreview(null);
    setPreviewError('');
    if (!file || file.kind === 'submodule') return;
    void getResult(api.preview(repo, file)).then(data => {
      if (!ignore) setPreview(data);
    }).catch(error => {
      if (ignore) return;
      setPreviewError(errorText(error));
      onError(error, true);
    });
    return () => { ignore = true; };
  }, [api, repo, file, previewAttempt, onError]);

  const select = (item: Selected) => {
    if (item.path === file?.path) return;
    setPreview(null);
    setPreviewError('');
    setFile(item);
  };

  return <div className="github-reader">
    <section className="github-files card-panel" aria-label="Repository files">
      <header className="github-panel-header"><h2>Files</h2>{branchPicker}</header>
      {rootError ? <div className="github-panel-body">
        <p>{rootError}</p>
        <button type="button" className="btn sm" onClick={() => setAttempt(n => n + 1)}>Retry files</button>
      </div> : !root ? <p className="github-panel-body" role="status">Loading files…</p>
        : <FileTree api={api} repo={repo} branch={branch} tree={root} folder="" selected={file?.path}
          onSelect={select} onError={onError} />}
    </section>
    <section className="github-preview card-panel" aria-label="File preview">
      <header className="github-panel-header">
        <h2>{file?.path || 'Preview'}</h2>
        {file && file.kind !== 'submodule' && <button type="button" className="btn sm" disabled={transfer}
          onClick={() => onDownload(file)}><Download aria-hidden="true" /> Download file</button>}
      </header>
      <div className="github-panel-body">
        {!file ? <p className="github-muted">Select a file to preview it.</p>
          : file.kind === 'submodule' ? <p className="github-muted">This is a Git submodule at {file.sha}.</p>
            : previewError ? <><p>{previewError}</p>
              <button type="button" className="btn sm" onClick={() => setPreviewAttempt(n => n + 1)}>Retry preview</button></>
              : !preview ? <p role="status">Loading preview…</p>
                : preview.kind === 'text' ? <FilePreview file={file} text={preview.text} />
                  : <p className="github-muted">{preview.kind === 'large'
                    ? 'This file is too large to preview. You can download it.'
                    : 'This file does not contain previewable text. You can download it.'}</p>}
      </div>
    </section>
  </div>;
}

function FilePreview({ file, text }: { file: Selected; text: string }) {
  if (!text) return <p className="github-muted">This file is empty.</p>;
  if (file.kind === 'symlink') return <><p className="github-muted">Symbolic link target</p><pre>{text}</pre></>;
  if (/\.(md|markdown)$/i.test(file.name)) return <div className="github-markdown">
    <Markdown skipHtml components={{
      // Render repository text locally. Remote links and images are never loaded by the preview.
      a: ({ children }) => <span>{children}</span>,
      img: ({ alt }) => alt ? <span>{alt}</span> : null,
    }}>{text}</Markdown>
  </div>;
  return <pre><code>{text}</code></pre>;
}

interface TreeProps extends Omit<RepoProps, 'onNotice'> {
  branch: string;
  folder: string;
  selected?: string;
  onSelect: (item: Selected) => void;
}

function FileTree({ tree, ...props }: TreeProps & { tree: Tree }) {
  return <>
    {tree.truncated && <p className="github-tree-note">GitHub returned only part of this folder. Download the ZIP for all files.</p>}
    {tree.entries.length === 0 ? <p className="github-tree-note">This folder is empty.</p>
      : <ul className="github-tree">{tree.entries.map(entry => {
        const item = { ...entry, path: props.folder ? props.folder + '/' + entry.name : entry.name };
        return <li key={entry.name}>{entry.kind === 'directory' ? <Directory {...props} entry={item} />
          : <button type="button" className="github-tree-item" aria-pressed={props.selected === item.path}
            onClick={() => props.onSelect(item)}><File size={16} aria-hidden="true" /><span>{item.name}</span></button>}</li>;
      })}</ul>}
  </>;
}

function Directory({ entry, ...props }: TreeProps & { entry: Selected }) {
  const [open, setOpen] = useState(false);
  const [tree, setTree] = useState<Tree | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const { api, repo, branch, onError } = props;
  useEffect(() => {
    if (!open || tree) return;
    let ignore = false;
    setError('');
    void getResult(api.tree(repo, branch, entry.sha)).then(data => {
      if (!ignore) setTree(data);
    }).catch(issue => {
      if (ignore) return;
      setError(errorText(issue));
      onError(issue, true);
    });
    return () => { ignore = true; };
  }, [api, repo, branch, open, tree, entry.sha, attempt, onError]);

  const Icon = open ? FolderOpen : Folder;
  return <>
    <button type="button" className="github-tree-item" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <Icon size={16} aria-hidden="true" /><span>{entry.name}</span>
    </button>
    {open && <div className="github-tree-children">
      {error ? <div className="github-tree-note"><p>{error}</p>
        <button type="button" className="btn sm" onClick={() => setAttempt(n => n + 1)}>Retry folder</button>
      </div> : tree ? <FileTree {...props} tree={tree} folder={entry.path} /> : <p className="github-tree-note" role="status">Loading…</p>}
    </div>}
  </>;
}
