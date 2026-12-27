// QA entry of the Streamings fixture: the real route under a real HashRouter and query client.
// Bundled by bundle-streamings.cjs, not by the app: it resolves `components/*` to src/.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// eslint-disable-next-line import/no-unresolved -- resolved by bundle-streamings.cjs
import focusManager from 'components/focusManager';
// eslint-disable-next-line import/no-unresolved -- resolved by bundle-streamings.cjs
import layoutManager from 'components/layoutManager';

import Streamings from '../../../../src/apps/freitas/routes/streamings';

/** stands for the title and catalog pages: "Voltar" is the browser history */
const Other = () => <div className='page' id='qaOther'><p>outra página {useLocation().pathname}</p><a href='#/streamings?s=netflix&k=tv'>Streamings</a></div>;

const client = new QueryClient({ defaultOptions: { queries: { gcTime: 86400000, staleTime: 60000, networkMode: 'always' } } });

// what keyboardNavigation + inputManager do with the arrows the Freitas+ navigation leaves alone
window.addEventListener('keydown', e => {
    if (e.defaultPrevented || !layoutManager.tv) return;
    const moves: Record<string, 'moveLeft' | 'moveRight' | 'moveUp' | 'moveDown'> = { ArrowLeft: 'moveLeft', ArrowRight: 'moveRight', ArrowUp: 'moveUp', ArrowDown: 'moveDown' };
    const move = moves[e.key];
    if (!move) return;
    e.preventDefault();
    const qa = window as unknown as { fpNative?: number };
    qa.fpNative = (qa.fpNative || 0) + 1;
    focusManager[move](document.activeElement);
});

if (!window.location.hash) window.location.replace('#/streamings?s=netflix&k=tv');

createRoot(document.getElementById('qa-app')!).render(
    <QueryClientProvider client={client}>
        <HashRouter>
            <Routes>
                <Route path='/streamings' element={<Streamings />} />
                <Route path='*' element={<Other />} />
            </Routes>
        </HashRouter>
    </QueryClientProvider>
);
