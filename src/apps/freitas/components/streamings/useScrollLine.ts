import { type RefObject, useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

import layoutManager from 'components/layoutManager';

import { isRestoring, pageKey } from '../../pageMemory';
import { lineFromScroll } from '../../windowing';

/**
 * Scrolling by mouse, wheel or touch moves no focus, so the window of mounted lines has to
 * follow the scroll position. `ref` holds `count` lines of one height (spacers included);
 * `onLine` gets the one in the middle of the screen.
 *
 * On TVs the focus stays in charge: the scroll counts only after a pointer (Samsung's
 * remote) was used, and until the next key.
 */
export function useScrollLine(ref: RefObject<HTMLElement>, count: number, onLine: (line: number) => void) {
    const key = pageKey(useLocation());
    const pointer = useRef(false);

    useEffect(() => {
        let frame = 0;
        const update = () => {
            frame = 0;
            const el = ref.current;
            // a page coming back scrolls while it still has to find its card
            if (!el || !count || isRestoring(key) || (layoutManager.tv && !pointer.current)) return;
            const top = el.getBoundingClientRect().top + window.pageYOffset;
            onLine(lineFromScroll(window.pageYOffset + window.innerHeight / 2, top, el.offsetHeight / count, count));
        };
        const onScroll = () => {
            if (!frame) frame = window.requestAnimationFrame(update);
        };
        const onPointer = () => {
            pointer.current = true;
        };
        const onMouseMove = (e: MouseEvent) => {
            if (e.movementX || e.movementY) pointer.current = true;
        };
        // only observed: the keys themselves are left to the shared navigation
        const onKey = () => {
            pointer.current = false;
        };
        // same object on add and remove: old engines (Chromium < 51) read it as useCapture = true
        const passive: AddEventListenerOptions = { passive: true };
        window.addEventListener('scroll', onScroll, passive);
        window.addEventListener('wheel', onPointer, passive);
        window.addEventListener('touchstart', onPointer, passive);
        window.addEventListener('mousemove', onMouseMove, passive);
        window.addEventListener('keydown', onKey, true);
        return () => {
            window.cancelAnimationFrame(frame);
            window.removeEventListener('scroll', onScroll, passive);
            window.removeEventListener('wheel', onPointer, passive);
            window.removeEventListener('touchstart', onPointer, passive);
            window.removeEventListener('mousemove', onMouseMove, passive);
            window.removeEventListener('keydown', onKey, true);
        };
    }, [ ref, count, onLine, key ]);
}
