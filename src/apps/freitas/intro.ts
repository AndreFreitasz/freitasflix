/**
 * Freitas+ intro vignette: which titles get it, and the gate that holds a title
 * until the intro has finished. Pure logic (no DOM); the overlay that actually
 * plays the intro lives in introPlayer.ts.
 */

/** The parts of a Jellyfin item this module looks at. */
export interface IntroItemLike {
    MediaType?: string | null;
    Type?: string | null;
}

/** The parts of an HTMLMediaElement the gate touches. */
export interface GateMedia {
    muted: boolean;
    pause(): void;
    play(): Promise<unknown> | void;
}

export interface IntroGate {
    /** An intro started; `done` settles when it ended, failed or timed out. */
    start(done: Promise<void>): void;
    /** True while an intro is playing. */
    active(): boolean;
    /** Call on the title's `playing` event; returns true when it held (paused + muted) the title. */
    onPlaying(elem: GateMedia): boolean;
    /** Playback stopped during the intro: give the sound back, don't play. */
    cancel(): void;
}

/** Movies and episodes get the intro; music, trailers, live TV and the rest don't. */
export function shouldPlayIntro(item?: IntroItemLike | null): boolean {
    return !!item && item.MediaType === 'Video' && (item.Type === 'Movie' || item.Type === 'Episode');
}

export function createIntroGate(): IntroGate {
    let run = 0;
    let running = false;
    let held: { elem: GateMedia; muted: boolean } | null = null;

    function release(play: boolean) {
        running = false;
        const h = held;
        held = null;
        if (!h) return;
        h.elem.muted = h.muted;
        if (play) void h.elem.play();
    }

    return {
        start(done) {
            const id = ++run;
            running = true;
            held = null;
            const finish = () => {
                if (id === run && running) release(true);
            };
            done.then(finish, finish);
        },
        active() {
            return running;
        },
        onPlaying(elem) {
            if (!running) return false;
            if (!held) held = { elem, muted: elem.muted };
            elem.muted = true;
            elem.pause();
            return true;
        },
        cancel() {
            run++;
            release(false);
        }
    };
}
