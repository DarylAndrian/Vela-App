/** Typed wrappers over the IPC surface exposed by src/preload/preload.js. */
export interface VelaIdentity {
  sub: string;
  username: string;
  role: string;
  permissions: Record<string, string>;
  token_id: string | null;
}

export interface VelaStatus {
  connected: boolean;
  identity: VelaIdentity | null;
  daysRemaining: number | null;
  baseUrl: string;
  error?: string;
}

export interface ChartCode {
  id: number;
  title: string;
  mmd_code: string;
  product_name?: string | null;
  product_id?: string | null;
  protected: boolean;
  created_at: string;
  updated_at: string;
}

export interface Product {
  id: string;
  name: string;
  color?: string | null;
}

export type ChartChanges = Partial<Pick<ChartCode, 'title' | 'mmd_code' | 'product_id' | 'product_name'>>;

export type Result<T> = { ok: true; data: T } | { ok: false; error: string; authExpired?: boolean; status?: number };

export type MacroCommand = 'record' | 'play' | 'stop' | 'load' | 'save' | 'clear';

export interface MacroState {
  phase: 'idle' | 'recording' | 'countdown' | 'playing' | 'stopping';
  actionCount: number;
  cycles: number;
  repetitions: number | null;
  elapsedMs: number;
  countdown: number;
  fileName: string | null;
  notice: string | null;
  error: string | null;
}

interface VelaBridge {
  status(): Promise<VelaStatus>;
  connect(token: string): Promise<VelaStatus>;
  disconnect(): Promise<void>;
  openSite(): Promise<void>;
  charts: {
    list(): Promise<Result<ChartCode[]>>;
    get(id: number): Promise<Result<ChartCode>>;
    create(title: string, mmd_code?: string): Promise<Result<ChartCode>>;
    update(id: number, changes: ChartChanges): Promise<Result<ChartCode>>;
    delete(id: number): Promise<Result<void>>;
    share(id: number, image: string): Promise<Result<{ url: string }>>;
  };
  products: {
    list(): Promise<Result<Product[]>>;
  };
  macro: {
    status(): Promise<{ supported: boolean; state: MacroState }>;
    command(command: MacroCommand, options?: { recordMoves?: boolean; repetitions?: number }):
      Promise<{ ok: true } | { ok: false; error: string }>;
    onState(callback: (state: MacroState) => void): () => void;
  };
  files: {
    save(defaultName: string, filters: { name: string; extensions: string[] }[], dataBase64: string, sourcePath?: string): Promise<string | null>;
    getPathForFile(file: File): string;
    reportUnsignedChanges(dirty: boolean): void;
    reveal(target: string): Promise<{ ok: boolean }>;
    openImages(): Promise<{ name: string; dataBase64: string }[]>;
  };
  clipboard: {
    writeImage(pngBase64: string): Promise<void>;
    writeText(text: string): Promise<void>;
  };
  whiteboard: {
    reportDirty(dirty: boolean): void;
    toggleFullscreen(): void;
    onFullscreen(cb: (fullscreen: boolean) => void): () => void;
  };
  onAuthExpired(cb: () => void): void;
}

export const vela = (): VelaBridge => (window as any).vela;
