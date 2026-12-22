import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client/models/base-item-dto';
import { ImageType } from '@jellyfin/sdk/lib/generated-client/models/image-type';
import React, { type FC, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';

import layoutManager from 'components/layoutManager';
import { useApi } from 'hooks/useApi';

import {
    useAncestorLibraryId,
    useEpisodes,
    useExtras,
    useFirstEpisode,
    useMyList,
    useSeasons,
    useSeriesNextUp,
    useSimilar,
    useTitle,
    useToggleFavorite,
    useToggleMyList
} from '../api';
import { type SeasonProgress, type StateInfo, useBridgeMe, useCatalogState, useDownloadStarting } from '../bridge';
import { PosterCard, Row, itemUrl } from '../components/Cards';
import { ReleasesPanel } from '../components/Catalog';
import { Progress, StartingLine } from '../components/DownloadProgress';
import { setActiveLibrary } from '../components/Header';
import { MetaLine, TitleArt } from '../components/Hero';
import { Icon, PlayGlyph } from '../components/Icons';
import { RatingsRow, TechChips } from '../components/Ratings';
import WatchlistButton from '../components/WatchlistButton';
import { TrackPickers, useTrackSelection } from '../components/Tracks';
import FreitasPage from '../components/Layout';
import { downloadButton } from '../downloadStart';
import { applyScroll } from '../focusScroll';
import { browserBackHistory, goBackToPreviousPage } from '../backNav';
import { navLog } from '../navLog';
import { isRestoring, pageKey, useIsRestoring, usePageState } from '../pageMemory';
import { type PlayTracks, playItem, playTrailer } from '../playback';
import { useItemDetails } from '../ratings';
import { tmdbRefOf } from '../watchlist';
import {
    audioSubtitleLabel,
    backdropWidth,
    episodeCode,
    formatRating,
    formatRuntime,
    imageUrl,
    itemHue,
    kindLabel,
    posterPlaceholder,
    progressPercent
} from '../utils';

type TabId = 'episodes' | 'extras' | 'cast';

/* ---------- small pieces ---------- */

export const InfoBlock: FC<{ label: string, value?: string }> = ({ label, value }) => {
    if (!value) return null;
    return (
        <div className='fp-info__block'>
            <span className='fp-info__label'>{label}</span>
            <span className='fp-info__value'>{value}</span>
        </div>
    );
};

interface PlayButtonProps {
    target: BaseItemDto
    label: string
    focusOnTv?: boolean
    tracks?: PlayTracks
}

const PlayButton: FC<PlayButtonProps> = ({ target, label, focusOnTv, tracks }) => {
    const ref = useRef<HTMLButtonElement>(null);
    const onClick = useCallback(() => playItem(target, false, tracks), [ target, tracks ]);
    const restoring = useIsRestoring();
    useEffect(() => {
        // TV remotes need a starting point (unless coming back: the page focuses where the user was)
        if (focusOnTv && layoutManager.tv && !restoring) ref.current?.focus();
    }, [ focusOnTv, restoring ]);
    return (
        <button ref={ref} type='button' className='fp-btn-play' onClick={onClick} data-fkey='hero:play'>
            <PlayGlyph size={22} />
            <span>{label}</span>
        </button>
    );
};

const ListButton: FC<{ item: BaseItemDto }> = ({ item }) => {
    const { data: myList } = useMyList();
    const toggleList = useToggleMyList();
    const inList = !!myList?.items.some(i => i.Id === item.Id);
    const label = inList ? 'Remover da minha lista' : 'Adicionar à minha lista';
    const onClick = useCallback(() => toggleList.mutate({ item, inList }), [ toggleList, item, inList ]);
    return (
        <button type='button' className='fp-btn-round' aria-pressed={inList} aria-label={label} title={label} onClick={onClick}>
            <Icon name={inList ? 'check' : 'plus'} size={24} strokeWidth={2.2} className='' />
        </button>
    );
};

const FavoriteButton: FC<{ item: BaseItemDto }> = ({ item }) => {
    const toggleFavorite = useToggleFavorite();
    const isFavorite = !!item.UserData?.IsFavorite;
    const label = isFavorite ? 'Remover dos favoritos' : 'Favoritar';
    const onClick = useCallback(() => {
        if (item.Id) toggleFavorite.mutate({ itemId: item.Id, isFavorite });
    }, [ toggleFavorite, item.Id, isFavorite ]);
    return (
        <button
            type='button'
            className={'fp-btn-round' + (isFavorite ? ' is-on' : '')}
            aria-pressed={isFavorite}
            aria-label={label}
            title={label}
            onClick={onClick}
        >
            <Icon name='heart' size={22} className={isFavorite ? 'fp-icon-fill' : ''} />
        </button>
    );
};

const TrailerButton: FC<{ item: BaseItemDto }> = ({ item }) => {
    const onClick = useCallback(() => playTrailer(item), [ item ]);
    if (!item.LocalTrailerCount && !item.RemoteTrailers?.length) return null;
    return (
        <button type='button' className='fp-btn-round' aria-label='Assistir trailer' title='Assistir trailer' onClick={onClick}>
            <Icon name='trailer' size={22} className='' />
        </button>
    );
};

/** Download info of a series on disk (needs the bridge, Sonarr and permission). */
function useSeriesDownload(item: BaseItemDto) {
    const tmdbId = Number(item.ProviderIds?.Tmdb) || undefined;
    const { data: me } = useBridgeMe();
    const enabled = item.Type === 'Series' && !!tmdbId && !!me?.canDownload && !!me?.services?.series;
    const [ fast, setFast ] = useState(false);
    const { data: st } = useCatalogState(enabled ? 'tv' : undefined, enabled ? tmdbId : undefined, undefined, fast);
    const starting = useDownloadStarting('tv', enabled ? tmdbId : undefined, st?.state);
    useEffect(() => setFast(starting), [ starting ]);
    return {
        enabled,
        tmdbId,
        st,
        starting,
        missing: st?.missing || 0,
        progress: (st?.seasons || []) as SeasonProgress[]
    };
}

/** "Baixar episódios · faltam N": one click opens the options right on this page. */
interface SeriesDownloadProps {
    missing: number
    st?: StateInfo
    starting: boolean
    onClick: () => void
    focusOnTv?: boolean
}

const SeriesDownloadButton: FC<SeriesDownloadProps> = ({ missing, st, starting, onClick, focusOnTv }) => {
    const ref = useRef<HTMLButtonElement>(null);
    const restoring = useIsRestoring();
    useEffect(() => {
        // nothing to play: the remote starts here
        if (focusOnTv && layoutManager.tv && !restoring) ref.current?.focus();
    }, [ focusOnTv, restoring ]);
    // one download per series at a time: locked from the click until it finishes
    const lock = downloadButton(st || { state: 'none' }, starting);
    return (
        <button
            ref={ref}
            type='button'
            className='fp-btn-play fp-btn-play--alt fp-btn-dl'
            onClick={onClick}
            disabled={lock.locked}
            title={lock.locked ? 'Espere esse download terminar para baixar outra opção' : undefined}
        >
            <Icon name='download' size={22} className='' />
            <span>{lock.locked ? lock.label : 'Baixar episódios'}</span>
            {!lock.locked && missing > 0 && <span className='fp-btn-dl__count'>faltam {missing}</span>}
        </button>
    );
};

export const BackButton: FC = () => {
    const [ log, setLog ] = useState<string[]>();
    const pressTimer = useRef<number>();
    const longPressed = useRef(false);

    const onClick = useCallback(() => {
        if (longPressed.current) {
            longPressed.current = false;
            return;
        }
        const nav = navLog();
        nav.note('voltar', 'tap at ' + window.location.hash);
        void goBackToPreviousPage(browserBackHistory, 5, step => nav.note('voltar', step)).then(moved => {
            if (!moved) {
                nav.note('voltar', 'nothing before: home');
                window.location.hash = '#/home';
            }
        });
    }, []);

    // diagnostics: a long press shows the navigation log (for the iPhone app)
    const onPointerDown = useCallback(() => {
        window.clearTimeout(pressTimer.current);
        pressTimer.current = window.setTimeout(() => {
            longPressed.current = true;
            const t0 = navLog().entries()[0]?.t || 0;
            setLog(navLog().entries().map(e => `${((e.t - t0) / 1000).toFixed(1)}s  ${e.type}  len=${e.length}  ${e.url}`));
        }, 1200);
    }, []);
    const onPointerUp = useCallback(() => window.clearTimeout(pressTimer.current), []);

    return (
        <>
            <button
                type='button'
                className='fp-back fp-glass'
                onClick={onClick}
                onPointerDown={onPointerDown}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                onContextMenu={e => e.preventDefault()}
            >
                <Icon name='chevronLeft' size={20} className='' />
                <span>Voltar</span>
            </button>
            {log && (
                <div className='fp-navlog' role='dialog' aria-label='Histórico de navegação'>
                    <pre>{`history.length=${window.history.length}\n` + log.join('\n')}</pre>
                    <button type='button' className='fp-btn-play' onClick={() => setLog(undefined)}>Fechar</button>
                </div>
            )}
        </>
    );
};

/* ---------- episodes ---------- */

const EpisodeRow: FC<{ ep: BaseItemDto }> = ({ ep }) => {
    const { api } = useApi();
    const progress = progressPercent(ep);
    const thumb = imageUrl(api, ep, ImageType.Primary, 260);
    const played = !!ep.UserData?.Played;
    const onClick = useCallback(() => playItem(ep), [ ep ]);
    const rating = ep.CommunityRating ? formatRating(ep.CommunityRating) : '';
    const runtime = formatRuntime(ep.RunTimeTicks);
    return (
        <button
            type='button'
            className='fp-ep'
            data-fkey={`ep:${ep.Id}`}
            aria-label={`Episódio ${ep.IndexNumber ?? ''}: ${ep.Name}`}
            onClick={onClick}
        >
            <span className='fp-ep__num'>{ep.IndexNumber ?? ''}</span>
            <div className='fp-ep__thumb fp-ratio-wide' style={{ background: posterPlaceholder(ep) }}>
                {thumb && <img src={thumb} alt='' loading='lazy' decoding='async' />}
                <span className='fp-ep__play' aria-hidden='true'><PlayGlyph size={16} /></span>
                {progress > 0 && !played && (
                    <div className='fp-ep__progress' aria-hidden='true'><div style={{ width: `${progress}%` }} /></div>
                )}
                {played && (
                    <span className='fp-ep__seen fp-glass' aria-label='Assistido'>
                        <Icon name='check' size={14} strokeWidth={2.6} className='' />
                    </span>
                )}
            </div>
            <div className='fp-ep__text'>
                <span className='fp-ep__title'>{ep.Name}</span>
                {(rating || runtime) && (
                    <span className='fp-ep__meta'>
                        {rating && (
                            <span className='fp-ep__rating' title='Nota do episódio no TMDB'>
                                <span className='fp-rating__src fp-rating__src--tmdb fp-ep__src'>TMDB</span>
                                {rating}
                            </span>
                        )}
                        {runtime && <span className='fp-ep__meta-dur'>{runtime}</span>}
                    </span>
                )}
                {ep.Overview && <span className='fp-ep__syn'>{ep.Overview}</span>}
            </div>
            <span className='fp-ep__dur'>{runtime}</span>
        </button>
    );
};

const SeasonButton: FC<{ season: BaseItemDto, active: boolean, missing?: number, onPick: (id?: string) => void }> = ({ season, active, missing, onPick }) => {
    const onClick = useCallback(() => onPick(season.Id || undefined), [ season.Id, onPick ]);
    return (
        <button type='button' className='fp-season' aria-pressed={active} onClick={onClick} data-fkey={`season:${season.Id}`}>
            {season.Name}
            {!!missing && <span className='fp-season__missing'>faltam {missing}</span>}
        </button>
    );
};

interface EpisodesDownload {
    tmdbId: number
    progress: SeasonProgress[]
    open: boolean
    onClose: () => void
}

interface EpisodesProps {
    series: BaseItemDto
    initialSeasonId?: string
    picked?: string
    onPick: (id?: string) => void
    download?: EpisodesDownload
}

const Episodes: FC<EpisodesProps> = ({ series, initialSeasonId, picked, onPick: setSeasonId, download }) => {
    const { data: seasons } = useSeasons(series.Id || undefined);
    const firstRegular = seasons?.find(s => (s.IndexNumber ?? 0) > 0) || seasons?.[0];
    const seasonId = picked || initialSeasonId || firstRegular?.Id || undefined;

    const { data: episodes, isPending } = useEpisodes(series.Id || undefined, seasonId);
    const count = episodes?.length || 0;
    const seasonNumber = seasons?.find(s => s.Id === seasonId)?.IndexNumber ?? undefined;
    const missingOf = (n?: number | null) => download?.progress.find(p => p.number === n)?.missingEpisodes.length || 0;

    return (
        <section aria-label='Episódios' className='fp-episodes'>
            <div className='fp-seasons focuscontainer-x'>
                {(seasons || []).map(s => (
                    <SeasonButton key={s.Id} season={s} active={s.Id === seasonId} missing={missingOf(s.IndexNumber)} onPick={setSeasonId} />
                ))}
                {count > 0 && (
                    <span className='fp-seasons__count'>{count === 1 ? '1 episódio' : `${count} episódios`}</span>
                )}
            </div>
            {download?.open && seasonNumber != null && (
                <ReleasesPanel
                    key={`tv-${seasonNumber}`}
                    type='tv'
                    tmdbId={download.tmdbId}
                    season={download.progress.find(p => p.number === seasonNumber)}
                    seasonNumber={seasonNumber}
                    onClose={download.onClose}
                    onStarted={download.onClose}
                />
            )}
            <div className='fp-ep-list'>
                {isPending && seasonId && <div className='fp-skel fp-skel--ep' />}
                {(episodes || []).map(ep => <EpisodeRow key={ep.Id} ep={ep} />)}
            </div>
        </section>
    );
};

/* ---------- extras & cast ---------- */

const ExtraCard: FC<{ extra: BaseItemDto }> = ({ extra }) => {
    const { api } = useApi();
    const thumb = imageUrl(api, extra, ImageType.Thumb, 360);
    const onClick = useCallback(() => playItem(extra, true), [ extra ]);
    return (
        <button
            type='button'
            className='fp-card fp-card--extra'
            aria-label={`Assistir ${extra.Name}`}
            onClick={onClick}
        >
            <div className='fp-card__frame fp-ratio-wide' style={{ background: posterPlaceholder(extra) }}>
                {thumb && <img src={thumb} alt='' loading='lazy' />}
                <div className='fp-extra__shade' aria-hidden='true' />
                <span className='fp-ep__play fp-ep__play--lg' aria-hidden='true'><PlayGlyph size={20} /></span>
                {!!extra.RunTimeTicks && <span className='fp-extra__dur'>{formatRuntime(extra.RunTimeTicks)}</span>}
            </div>
            <div className='fp-extra__title'>{extra.Name}</div>
        </button>
    );
};

const Cast: FC<{ item: BaseItemDto }> = ({ item }) => {
    const { api } = useApi();
    const people = (item.People || []).filter(p => p.Type === 'Actor').slice(0, 24);
    return (
        <section aria-label='Elenco' className='fp-cast fp-pad'>
            {people.map(p => {
                const img = p.Id && p.PrimaryImageTag ?
                    imageUrl(api, { Id: p.Id, ImageTags: { Primary: p.PrimaryImageTag } }, ImageType.Primary, 140) :
                    undefined;
                const initials = (p.Name || '').split(' ').map(w => w[0]).slice(0, 2).join('');
                return (
                    <a
                        key={p.Id || p.Name}
                        className='fp-person'
                        href={p.Id ? `#/details?id=${p.Id}&serverId=${item.ServerId}` : undefined}
                    >
                        <span className='fp-person__avatar' style={{ background: posterPlaceholder({ Id: p.Id }) }}>
                            {img ? <img src={img} alt='' loading='lazy' /> : initials}
                        </span>
                        <span className='fp-person__name'>{p.Name}</span>
                        {p.Role && <span className='fp-person__role'>{p.Role}</span>}
                    </a>
                );
            })}
        </section>
    );
};

const TabButton: FC<{ id: TabId, label: string, active: boolean, onPick: (id: TabId) => void }> = ({ id, label, active, onPick }) => {
    const onClick = useCallback(() => onPick(id), [ id, onPick ]);
    return (
        <button type='button' role='tab' className='fp-tab' aria-selected={active} onClick={onClick} data-fkey={`tab:${id}`}>
            {label}
        </button>
    );
};

/* ---------- page ---------- */

function getPlayLabel(isSeries: boolean, target: BaseItemDto | undefined, firstEp?: BaseItemDto | null) {
    const resumeTicks = target?.UserData?.PlaybackPositionTicks || 0;
    if (!isSeries) return resumeTicks > 0 ? 'Continuar' : 'Assistir';
    if (!target) return 'Assistir';
    const code = episodeCode(target);
    const started = resumeTicks > 0 || (!!firstEp && target.Id !== firstEp.Id);
    return `${started ? 'Continuar' : 'Assistir'}${code ? ' ' + code : ''}`;
}

function getCreators(item: BaseItemDto) {
    const people = item.People || [];
    const directors = people.filter(p => p.Type === 'Director').map(p => p.Name || '');
    const writers = people.filter(p => p.Type === 'Writer' || p.Type === 'Creator').map(p => p.Name || '');
    if (item.Type === 'Series') return writers.length ? writers : directors;
    return directors.length ? directors : writers;
}

interface TitleHeroProps {
    item: BaseItemDto
    playTarget: BaseItemDto
    playLabel: string
    techItem?: BaseItemDto | null
    /** series: missing episodes and the action that opens the download options */
    download?: { missing: number, st?: StateInfo, starting: boolean, onClick: () => void }
    /** a series folder with no episode files yet: nothing to play */
    noEpisodes?: boolean
}

const TitleHero: FC<TitleHeroProps> = ({ item, playTarget, playLabel, techItem, download, noEpisodes }) => {
    const { api } = useApi();
    const { isSuccess: hasBridge } = useBridgeMe();
    const tmdbRef = tmdbRefOf(item);
    const backdrop = imageUrl(api, item, ImageType.Backdrop, backdropWidth(720), 2400);
    const h = itemHue(item);
    const kind = kindLabel(item);
    const trackSel = useTrackSelection(playTarget);

    return (
        <section className='fp-hero fp-hero--title'>
            <div
                className='fp-hero__bg'
                style={{ background: `radial-gradient(70% 80% at 78% 40%, hsl(${h} 55% 32%) 0%, transparent 70%), linear-gradient(170deg, hsl(${(h + 30) % 360} 45% 14%) 0%, #0b0b0e 80%)` }}
            />
            {backdrop && <img className='fp-hero__img' src={backdrop} alt='' aria-hidden='true' />}
            <div className='fp-hero__shade-x fp-hero__shade-x--strong' aria-hidden='true' />
            <div className='fp-hero__shade-y' aria-hidden='true' />

            <div className='fp-pad fp-back-wrap'>
                <BackButton />
            </div>

            <div className='fp-hero__body fp-hero__body--title fp-pad'>
                {kind && <div className='fp-kind'><span className='fp-kind__dot' />{kind}</div>}
                <TitleArt item={item} />
                <MetaLine item={item} maxGenres={3} showScore={false} />
                <div className='fp-ratings-wrap'>
                    <RatingsRow item={item} />
                    <TechChips item={techItem} />
                </div>
                {item.Overview && <p className='fp-hero__syn fp-hero__syn--wide'>{item.Overview}</p>}
                {noEpisodes && (
                    <p className='fp-noeps'>
                        Nenhum episódio no servidor ainda.{download ? ' Use “Baixar episódios” para trazer a série.' : ''}
                    </p>
                )}
                <div className='fp-actions-row' data-nav-group=''>
                    {!noEpisodes && <PlayButton target={playTarget} label={playLabel} focusOnTv tracks={trackSel.tracks} />}
                    {hasBridge ? (
                        tmdbRef && <WatchlistButton type={tmdbRef.type} tmdbId={tmdbRef.tmdbId} />
                    ) : (
                        <>
                            <ListButton item={item} />
                            <FavoriteButton item={item} />
                        </>
                    )}
                    <TrailerButton item={item} />
                    {download && (
                        <SeriesDownloadButton
                            missing={download.missing}
                            st={download.st}
                            starting={download.starting}
                            onClick={download.onClick}
                            focusOnTv={noEpisodes}
                        />
                    )}
                </div>
                {download?.st?.state === 'downloading' && (
                    <Progress progress={download.st.progress} timeleft={download.st.timeleft} status={download.st.status} title={download.st.downloadTitle} />
                )}
                {download && download.st?.state !== 'downloading' && download.starting && <StartingLine />}
                {!noEpisodes && <TrackPickers sel={trackSel} />}
            </div>
        </section>
    );
};

const TitleView: FC<{ item: BaseItemDto }> = ({ item }) => {
    const isSeries = item.Type === 'Series';
    const seriesId = isSeries ? item.Id || undefined : undefined;
    const { data: nextUp } = useSeriesNextUp(seriesId);
    const { data: firstEp } = useFirstEpisode(seriesId);
    const { data: firstEpFull } = useItemDetails(firstEp?.Id);
    const { data: extras } = useExtras(item.Id || undefined);
    const { data: similar } = useSimilar(item.Id || undefined);

    const actors = (item.People || []).filter(p => p.Type === 'Actor');
    const creators = getCreators(item);

    const tabs = useMemo(() => {
        const list: { id: TabId, label: string }[] = [];
        if (isSeries) list.push({ id: 'episodes', label: 'Episódios' });
        if (extras?.length) list.push({ id: 'extras', label: 'Extras' });
        if (actors.length) list.push({ id: 'cast', label: 'Elenco' });
        return list;
    }, [ isSeries, extras, actors.length ]);
    const [ tab, setTab ] = usePageState<TabId | undefined>('tab', undefined);
    const activeTab = tab && tabs.some(t => t.id === tab) ? tab : tabs[0]?.id;

    // the season the user picked survives going to the player and back
    const [ pickedSeason, setPickedSeason ] = usePageState<string | undefined>('season', undefined);
    const { data: seasons } = useSeasons(seriesId);
    const dl = useSeriesDownload(item);
    const [ dlOpen, setDlOpen ] = usePageState('download', false);
    const dlLocked = dl.starting || dl.st?.state === 'downloading';
    const openDownload = useCallback(() => {
        // straight to the season that has episodes missing, with the options below the seasons
        const gap = dl.progress.find(p => p.missingEpisodes.length > 0);
        const target = gap && seasons?.find(s => s.IndexNumber === gap.number)?.Id;
        if (target) setPickedSeason(target);
        setTab('episodes');
        setDlOpen(true);
        if (!layoutManager.tv) {
            // seasons + options in view, below the fixed header
            window.setTimeout(() => {
                const el = document.querySelector('.fp-episodes');
                if (!el) return;
                const header = document.querySelector('.fp-header')?.getBoundingClientRect().bottom || 0;
                applyScroll(window, { top: el.getBoundingClientRect().top + window.pageYOffset - header - 24 }, true);
            }, 50);
        }
    }, [ dl.progress, seasons, setPickedSeason, setTab, setDlOpen ]);
    const closeDownload = useCallback(() => {
        setDlOpen(false);
        if (layoutManager.tv) document.querySelector<HTMLElement>('.fp-btn-dl')?.focus();
    }, [ setDlOpen ]);
    const heroDownload = useMemo(
        () => (dl.enabled ? { missing: dl.missing, st: dl.st, starting: dl.starting, onClick: openDownload } : undefined),
        [ dl.enabled, dl.missing, dl.st, dl.starting, openDownload ]
    );
    const episodesDownload = useMemo(
        () => (dl.enabled && dl.tmdbId ? { tmdbId: dl.tmdbId, progress: dl.progress, open: dlOpen && !dlLocked, onClose: closeDownload } : undefined),
        [ dl.enabled, dl.tmdbId, dl.progress, dlOpen, dlLocked, closeDownload ]
    );

    const playTarget = (isSeries ? (nextUp || firstEp) : item) || item;
    const playLabel = getPlayLabel(isSeries, isSeries ? (nextUp || firstEp || undefined) : item, firstEp);

    return (
        <>
            <TitleHero
                item={item}
                playTarget={playTarget}
                playLabel={playLabel}
                techItem={isSeries ? firstEpFull : item}
                download={heroDownload}
                noEpisodes={isSeries && firstEp === null}
            />

            <main className='fp-title-main'>
                <div className='fp-info fp-pad'>
                    <InfoBlock label='Elenco principal' value={actors.slice(0, 3).map(a => a.Name).join(', ')} />
                    <InfoBlock label={isSeries ? 'Criação' : 'Direção'} value={creators.slice(0, 2).join(', ')} />
                    <InfoBlock label='Áudio e legendas' value={audioSubtitleLabel(isSeries ? firstEp : item)} />
                    <InfoBlock label='Estúdio' value={(item.Studios || []).slice(0, 2).map(s => s.Name).join(', ')} />
                </div>

                {tabs.length > 0 && (
                    <div className='fp-pad'>
                        <div className='fp-tabs fp-glass focuscontainer-x' role='tablist' aria-label='Seções do título'>
                            {tabs.map(t => (
                                <TabButton key={t.id} id={t.id} label={t.label} active={t.id === activeTab} onPick={setTab} />
                            ))}
                        </div>
                    </div>
                )}

                {activeTab === 'episodes' && isSeries && (
                    <Episodes
                        series={item}
                        initialSeasonId={nextUp?.SeasonId || undefined}
                        picked={pickedSeason}
                        onPick={setPickedSeason}
                        download={episodesDownload}
                    />
                )}
                {activeTab === 'extras' && !!extras?.length && (
                    <section aria-label='Extras' className='fp-scroller fp-pad fp-scroller--wide focuscontainer-x'>
                        {extras.map(ex => <ExtraCard key={ex.Id} extra={ex} />)}
                    </section>
                )}
                {activeTab === 'cast' && <Cast item={item} />}

                {!!similar?.length && (
                    <Row title='Mais como este'>
                        {similar.map(s => <PosterCard key={s.Id} item={s} />)}
                    </Row>
                )}
            </main>
        </>
    );
};

const Titulo: FC = () => {
    const [ searchParams ] = useSearchParams();
    const id = searchParams.get('id') || undefined;
    const { data: item, isError } = useTitle(id);
    const { data: libraryId } = useAncestorLibraryId(id);

    useEffect(() => {
        setActiveLibrary(libraryId);
        return () => setActiveLibrary();
    }, [ libraryId ]);

    // Anything that is not a movie or a series keeps the classic details page.
    useEffect(() => {
        if (item && item.Type !== 'Movie' && item.Type !== 'Series') {
            window.location.replace(itemUrl(item).replace('#/titulo', '#/details'));
        }
    }, [ item ]);

    const location = useLocation();
    const key = pageKey(location);
    useEffect(() => {
        // a new title opens at the top; coming back, the page memory restores the scroll
        if (!isRestoring(key)) window.scrollTo(0, 0);
    }, [ id, key ]);

    return (
        <FreitasPage id='freitasTitlePage' title={item?.Name || ''}>
            {item ? <TitleView key={item.Id} item={item} /> : (
                <section className='fp-hero fp-hero--title' aria-busy={!isError}>
                    {isError && <p className='fp-pad fp-empty'>Não foi possível carregar este título.</p>}
                </section>
            )}
        </FreitasPage>
    );
};

export default Titulo;
