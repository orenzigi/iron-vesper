export interface Settings { name: string; color: number; vol: number; music: number; quality: number; edge: boolean; direct: boolean; relay: string; hints: boolean; bars: 0 | 1 | 2; keys: Record<string, string> }
/** Served over https, where browsers refuse relays that are not wss://. */
export const SECURE = globalThis.location?.protocol === 'https:';
const D: Settings = { name: 'Commander', color: 1, vol: 0.7, music: 0.5, quality: 2, edge: true, direct: true, relay: SECURE ? '' : 'ws://localhost:8787', hints: true, bars: 0, keys: {} };
/** When health bars show. Alt always shows them all. */
export const BARS = ['Always', 'Damaged or selected', 'Selected only'];
export const settings: Settings = (() => { try { const s = { ...D, ...JSON.parse(localStorage.getItem('iv') ?? '{}') }; s.keys = { ...s.keys }; return s; } catch { return { ...D, keys: {} }; } })();
export const save = () => { try { localStorage.setItem('iv', JSON.stringify(settings)); } catch { /* private mode */ } };
export const desktop = (globalThis as any).desktop as { relay(): Promise<{ port: number; addresses: string[] }>; fullscreen(v?: boolean): Promise<boolean>; quit(): void } | undefined;
export const el = (tag: string, cls = '', html = ''): HTMLElement => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };
export const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
