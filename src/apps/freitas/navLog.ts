/**
 * Navigation log for diagnosing the iPhone app's history: every push, replace and
 * back/forward move with the address and the history length. Kept in memory (a few
 * dozen lines); shown by a long press on "Voltar".
 */
export interface NavEntry {
    t: number
    type: string
    url: string
    length: number
}

interface NavWindow {
    location: { hash: string }
    history: History | { length: number, pushState: History['pushState'], replaceState: History['replaceState'] }
    addEventListener: (type: string, fn: () => void) => void
}

export function createNavLog(win: NavWindow, now: () => number = Date.now, max = 40) {
    const list: NavEntry[] = [];
    const add = (type: string, url: string) => {
        list.push({ t: now(), type, url, length: win.history.length });
        if (list.length > max) list.splice(0, list.length - max);
    };
    const h = win.history;
    const push = h.pushState.bind(h);
    const replace = h.replaceState.bind(h);
    h.pushState = (state: unknown, title: string, url?: string | URL | null) => {
        push(state, title, url);
        add('push', win.location.hash);
    };
    h.replaceState = (state: unknown, title: string, url?: string | URL | null) => {
        replace(state, title, url);
        add('replace', win.location.hash);
    };
    win.addEventListener('popstate', () => add('popstate', win.location.hash));
    win.addEventListener('hashchange', () => add('hashchange', win.location.hash));
    return {
        note: (type: string, detail: string) => add(type, detail),
        entries: () => list.slice()
    };
}

let shared: ReturnType<typeof createNavLog> | undefined;

/** The app-wide log, installed on first use. */
export function navLog() {
    if (!shared) shared = createNavLog(window);
    return shared;
}
