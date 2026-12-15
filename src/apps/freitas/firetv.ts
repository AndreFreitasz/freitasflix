/**
 * Fire TV: same screen as the Samsung TVs.
 *
 * The Fire TV WebView lays pages out at 960x540 CSS px (density 2) and fell back to
 * sizes meant for phones there, so the player, its icons, menus and subtitles looked
 * oversized. Asking for a 1920 CSS px wide layout (the Fire TV app turns on wide
 * viewports, see android/brand.py) makes it render exactly like the Samsung apps.
 * An app built before that setting ignores the width: nothing changes there.
 */
const FIRE_TV = /; aft[a-z0-9]{1,6}(?: build|[;)])/;

export const TV_LAYOUT_WIDTH = 1920;

export function isFireTv(userAgent: string): boolean {
    return FIRE_TV.test(userAgent.toLowerCase());
}

interface ViewportDoc {
    querySelector: (sel: string) => { setAttribute: (k: string, v: string) => void } | null
    createElement: (tag: string) => { setAttribute: (k: string, v: string) => void }
    head: { appendChild: (el: never) => void }
}

/** Fire TV only: lay the page out at the TV width. True when it applied. */
export function fireTvViewport(doc: ViewportDoc, userAgent: string): boolean {
    if (!isFireTv(userAgent)) return false;
    const content = `width=${TV_LAYOUT_WIDTH}, user-scalable=no`;
    const meta = doc.querySelector('meta[name="viewport"]');
    if (meta) {
        meta.setAttribute('content', content);
    } else {
        const m = doc.createElement('meta');
        m.setAttribute('name', 'viewport');
        m.setAttribute('content', content);
        doc.head.appendChild(m as never);
    }
    return true;
}

/**
 * Fire TV plays HDR10 itself (and the HDR10 layer of most Dolby Vision files), but the
 * web player's rules count it as a phone browser without HDR, so the server converted
 * 4K HDR on its CPU (about 7 fps on the homelab: constant stalls, washed-out colours).
 * True when this is a Fire TV that decodes 10-bit HEVC (Main10), which HDR10 needs.
 */
export function fireTvHdr10(video: { canPlayType?: (type: string) => string }, userAgent: string): boolean {
    if (!isFireTv(userAgent) || !video.canPlayType) return false;
    return [ 'hvc1.2.4.L153', 'hev1.2.4.L153', 'hvc1.2.4.L150', 'hev1.2.4.L150' ]
        .some(codec => !!video.canPlayType?.(`video/mp4; codecs="${codec}"`).replace(/no/, ''));
}
