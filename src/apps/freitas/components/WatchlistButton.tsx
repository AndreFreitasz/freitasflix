import React, { type FC, useCallback } from 'react';

import { type MediaKind, useToggleWatchlist, useWatchlistIds } from '../bridge';
import { watchlistKey } from '../watchlist';
import { Icon } from './Icons';

interface WatchlistButtonProps {
    type: MediaKind
    tmdbId: number
    fkey?: string
}

/** + / check toggle for the bridge Watchlist. Mount it only when the bridge is up. */
const WatchlistButton: FC<WatchlistButtonProps> = ({ type, tmdbId, fkey }) => {
    const { data: ids } = useWatchlistIds();
    const toggle = useToggleWatchlist();
    const inList = !!ids?.includes(watchlistKey(type, tmdbId));
    const label = inList ? 'Remover da Watchlist' : 'Adicionar à Watchlist';
    const onClick = useCallback(() => toggle.mutate({ type, tmdbId, on: !inList }), [ toggle, type, tmdbId, inList ]);
    return (
        <button type='button' className='fp-btn-round' aria-pressed={inList} aria-label={label} title={label} onClick={onClick} data-fkey={fkey}>
            <Icon name={inList ? 'check' : 'plus'} size={24} strokeWidth={2.2} className='' />
        </button>
    );
};

export default WatchlistButton;
