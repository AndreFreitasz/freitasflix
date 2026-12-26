import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client/models/base-item-dto';
import classNames from 'classnames';
import React, { type FC, useSyncExternalStore } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';

import RemotePlayButton from 'apps/modern/components/AppToolbar/RemotePlayButton';
import SyncPlayButton from 'apps/modern/components/AppToolbar/SyncPlayButton';
import { appRouter } from 'components/router/appRouter';
import UserMenuButton from 'components/toolbar/UserMenuButton';
import { useApi } from 'hooks/useApi';
import logo from 'assets/freitas/logo.png';

import { useLibraries } from '../api';
import { useBridgeMe } from '../bridge';
import { navLibraries } from '../streamings';
import { Icon } from './Icons';

/* A tiny store so pages (e.g. the title page) can tell the header which library is active. */
let activeLibraryId: string | undefined;
const listeners = new Set<() => void>();
export function setActiveLibrary(id?: string) {
    if (activeLibraryId === id) return;
    activeLibraryId = id;
    for (const l of listeners) l();
}
const subscribe = (l: () => void) => {
    listeners.add(l);
    return () => listeners.delete(l);
};
const getActive = () => activeLibraryId;

function libraryIcon(view: BaseItemDto) {
    if (/anime/i.test(view.Name || '')) return 'sparkles';
    switch (view.CollectionType) {
        case 'movies': return 'film';
        case 'tvshows': return 'tv';
        case 'music': return 'music';
        default: return 'folder';
    }
}

function libraryUrl(view: BaseItemDto) {
    // movies / series / anime open the Freitas+ tab; anything else (music…) the stock page
    if (view.CollectionType === 'movies' || view.CollectionType === 'tvshows') return `#/biblioteca?id=${view.Id}`;
    try {
        return appRouter.getRouteUrl(view, { context: view.CollectionType }) as string;
    } catch {
        return `#/list?parentId=${view.Id}`;
    }
}

interface HeaderProps {
    /** Transparent header that floats over a hero image. */
    overlay?: boolean
    /** Rendered inside the stock app bar (other pages of the modern layout). */
    inline?: boolean
}

const Header: FC<HeaderProps> = ({ overlay = false, inline = false }) => {
    const { user } = useApi();
    const location = useLocation();
    const [ searchParams ] = useSearchParams();
    const { data: libraries } = useLibraries();
    const { isSuccess: hasBridge } = useBridgeMe();
    const pageLibraryId = useSyncExternalStore(subscribe, getActive);

    const tab = searchParams.get('tab');
    const isListTab = tab === 'watchlist' || tab === 'favoritos' || tab === '1';
    const isHome = location.pathname === '/home' && !isListTab;
    const isFavorites = location.pathname === '/home' && isListTab;
    const isDiscover = location.pathname === '/descobrir' || location.pathname === '/catalogo';
    const currentLibraryId = searchParams.get('topParentId') || searchParams.get('parentId')
        || (location.pathname === '/biblioteca' ? searchParams.get('id') : undefined)
        || (location.pathname === '/titulo' ? pageLibraryId : undefined);

    if (!user) return null;

    return (
        <header className={classNames('fp-header', 'focus-lowpriority', { 'fp-header--overlay': overlay, 'fp-header--inline': inline })} data-nav-group=''>
            <a className='fp-brand' href='#/home' aria-label='FREITAS+ — início'>
                <img className='fp-logo' src={logo} alt='Freitas+' width={487} height={120} />
            </a>

            <nav className='fp-nav' aria-label='Principal'>
                <a className='fp-nav__item' href='#/home' aria-current={isHome ? 'page' : undefined}>
                    <Icon name='home' /><span className='fp-nav__label'>Início</span>
                </a>
                <a className='fp-nav__item' href={hasBridge ? '#/home?tab=watchlist' : '#/home?tab=favoritos'} aria-current={isFavorites ? 'page' : undefined}>
                    <Icon name={hasBridge ? 'bookmark' : 'heart'} /><span className='fp-nav__label'>{hasBridge ? 'Watchlist' : 'Favoritos'}</span>
                </a>
                {hasBridge && (
                    <a className='fp-nav__item' href='#/descobrir' aria-current={isDiscover ? 'page' : undefined}>
                        <Icon name='compass' /><span className='fp-nav__label'>Descobrir</span>
                    </a>
                )}
                {navLibraries(libraries || [], hasBridge).map(view => (
                    <a
                        key={view.Id}
                        className='fp-nav__item'
                        href={libraryUrl(view)}
                        aria-current={currentLibraryId === view.Id ? 'page' : undefined}
                    >
                        <Icon name={libraryIcon(view)} /><span className='fp-nav__label'>{view.Name}</span>
                    </a>
                ))}
                {hasBridge && (
                    <a className='fp-nav__item' href='#/streamings' aria-current={location.pathname === '/streamings' ? 'page' : undefined}>
                        <Icon name='sparkles' /><span className='fp-nav__label'>Streamings</span>
                    </a>
                )}
            </nav>

            <div className='fp-actions'>
                <span className='fp-action fp-action--extra' title='Assistir juntos'><SyncPlayButton /></span>
                <span className='fp-action fp-action--extra' title='Transmitir'><RemotePlayButton /></span>
                <a className='fp-action fp-btn-icon' href={hasBridge ? '#/descobrir?busca=1' : '#/search'} aria-label='Buscar' title='Buscar'>
                    <Icon name='search' />
                </a>
                <span className='fp-action fp-action--avatar'><UserMenuButton /></span>
            </div>
        </header>
    );
};

export default Header;
