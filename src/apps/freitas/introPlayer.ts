/**
 * Plays the Freitas+ intro vignette (assets/freitas/intro.mp4) in a full-screen
 * overlay above the player and the loading mark. See intro.ts for when it plays.
 */
import introUrl from 'assets/freitas/intro.mp4';

import './introPlayer.scss';

/** Never hold a title longer than this, whatever happens to the intro video. */
const SAFETY_MS = 5000;
const FADE_MS = 250;

export interface IntroPlayback {
    /** Settles when the intro ended, failed or hit the safety cap. */
    done: Promise<void>;
    /** Remove the overlay at once (playback stopped). */
    cancel(): void;
}

export function playIntro(): IntroPlayback {
    const overlay = document.createElement('div');
    overlay.className = 'fpIntro';
    overlay.setAttribute('aria-hidden', 'true');

    const video = document.createElement('video');
    video.className = 'fpIntro-video';
    video.preload = 'auto';
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    video.src = introUrl;
    overlay.appendChild(video);
    document.body.appendChild(overlay);

    let finished = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let resolveDone!: () => void;
    const done = new Promise<void>(resolve => {
        resolveDone = resolve;
    });

    const remove = () => {
        video.pause();
        video.removeAttribute('src');
        video.load();
        overlay.remove();
    };

    const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        resolveDone();
        overlay.classList.add('fpIntro--out');
        setTimeout(remove, FADE_MS);
    };

    video.addEventListener('ended', finish);
    video.addEventListener('error', finish);
    // iOS pauses one video when another with sound starts (the title underneath); the gate then
    // silences the title, so pick the intro back up
    video.addEventListener('pause', () => {
        if (!finished && !video.ended) video.play()?.catch(() => undefined);
    });
    timer = setTimeout(finish, SAFETY_MS);

    // Sound first; browsers that block autoplay with sound (no user tap, e.g. binge on iOS) get it muted
    video.play()?.catch((err: unknown) => {
        if ((err as { name?: string })?.name === 'NotAllowedError') {
            video.muted = true;
            video.play()?.catch(finish);
        } else {
            finish();
        }
    });

    return {
        done,
        cancel() {
            if (!finished) {
                finished = true;
                clearTimeout(timer);
                resolveDone();
            }
            remove();
        }
    };
}
