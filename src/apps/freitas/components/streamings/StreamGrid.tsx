import React, { type FC, memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import layoutManager from 'components/layoutManager';

import { useStreamingGrid } from '../../bridge';
import { useIsRestoring, usePageState } from '../../pageMemory';
import {
    activeSort, emptyMessage, errorState, needsBridgeHelp, streamingsHref, type StreamingsKind, type StreamingsSort
} from '../../streamings';
import { BridgeHelp } from '../../routes/descobrir';
import { gridView, wantsNextPage } from '../../windowing';
import { CatalogCard } from '../Catalog';
import { Icon } from '../Icons';

import { useScrollLine } from './useScrollLine';

const PER_LINE = 8;

const SORTS: { key: Exclude<StreamingsSort, ''>, label: string }[] = [
    { key: 'trending', label: 'Em alta' },
    { key: 'new', label: 'Lançamento' },
    { key: 'rating', label: 'Nota' }
];

/** Items keep their identity between renders: a focus move only renders the cards that come in. */
const GridCard = memo(CatalogCard);

interface SortChipProps {
    value: Exclude<StreamingsSort, ''>
    label: string
    active: boolean
    onPick: (value: Exclude<StreamingsSort, ''>) => void
}

const SortChip: FC<SortChipProps> = ({ value, label, active, onPick }) => {
    const onClick = useCallback(() => onPick(value), [ onPick, value ]);
    return (
        <button type='button' className={active ? 'fp-st-sort is-on' : 'fp-st-sort'} aria-pressed={active} onClick={onClick}>{label}</button>
    );
};

const SkeletonLine: FC = () => (
    <div className='fp-st-line fp-pad' aria-hidden='true'>
        {Array.from({ length: PER_LINE }, (_, i) => (
            <div key={i} className='fp-card fp-card--poster'>
                <div className='fp-card__frame fp-ratio-poster fp-skel' />
            </div>
        ))}
    </div>
);

const RetryCard: FC<{ onRetry: () => void }> = ({ onRetry }) => (
    <button type='button' className='fp-card fp-card--poster fp-st-more fp-st-retry' onClick={onRetry}>
        <div className='fp-card__frame fp-ratio-poster'>
            <div className='fp-st-more__body'>
                <span className='fp-st-more__title'>{errorState(null).retry}</span>
                <span className='fp-st-more__sub' role='alert'>{errorState(null).message}</span>
            </div>
        </div>
    </button>
);

interface StreamGridProps {
    service: string
    /** name of the service */
    label: string
    kind: StreamingsKind
    section: string
    sort: StreamingsSort
    title: string
}

/** "Ver tudo": every title of one section, 8 per line, loaded as the focus gets near the end. */
const StreamGrid: FC<StreamGridProps> = ({ service, label, kind, section, sort, title }) => {
    const navigate = useNavigate();
    const {
        data, error, isPending, isFetching, isFetchingNextPage, isFetchNextPageError, hasNextPage, fetchNextPage, refetch
    } = useStreamingGrid(service, kind, section, sort);
    const ref = useRef<HTMLDivElement>(null);
    const linesRef = useRef<HTMLDivElement>(null);
    const backRef = useRef<HTMLButtonElement>(null);
    // only the lines around this one have cards; kept so "Voltar" finds the card again
    const [ focusedLine, setFocusedLine ] = usePageState<number>('line', 0);
    const [ lineHeight, setLineHeight ] = useState(0);

    // while the retry is on its way the query still says it failed
    const failed = isFetchNextPageError && !isFetchingNextPage;
    const view = gridView(data?.pages || [], PER_LINE, focusedLine, failed);
    const lineCount = view.lines.length;
    const count = view.lines.reduce((n, line) => n + line.length, 0);
    const failure = data ? undefined : error;
    const active = activeSort(section, sort);

    useEffect(() => {
        if (wantsNextPage(focusedLine, lineCount, { hasNextPage, fetching: isFetching, failed })) {
            fetchNextPage().catch(() => undefined);
        }
    }, [ focusedLine, lineCount, hasNextPage, isFetching, failed, fetchNextPage ]);

    useScrollLine(linesRef, lineCount, setFocusedLine);

    // the spacers stand for the lines left out: one full line tells the height of each
    useLayoutEffect(() => {
        if (lineHeight) return;
        const height = ref.current?.querySelector<HTMLElement>('.fp-st-line[data-full]')?.offsetHeight;
        if (height) setLineHeight(height);
    }, [ lineHeight, lineCount, view.start ]);

    // TV: open on the first card ("Voltar" until it arrives), unless "Voltar" is putting the focus back
    const restoring = useIsRestoring();
    const landed = useRef(false);
    useEffect(() => {
        if (restoring) {
            landed.current = true;
            return;
        }
        window.scrollTo(0, 0);
        if (!layoutManager.tv) return;
        // after the page's own effects, so the remote's navigation remembers this focus
        const t = window.setTimeout(() => backRef.current?.focus(), 0);
        return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the grid opens: `restoring` turning false later must not steal the focus
    }, []);

    const hasCards = lineCount > 0;
    useEffect(() => {
        if (!layoutManager.tv || landed.current || !hasCards) return;
        const t = window.setTimeout(() => {
            landed.current = true;
            // the remote may have moved on while the first page was coming
            if (document.activeElement === backRef.current || document.activeElement === document.body) {
                ref.current?.querySelector<HTMLElement>('a.fp-card')?.focus();
            }
        }, 0);
        return () => window.clearTimeout(t);
    }, [ hasCards ]);

    const onFocus = useCallback((e: React.FocusEvent<HTMLElement>) => {
        const line = (e.target as HTMLElement).closest<HTMLElement>('[data-line]');
        const next = line ? Number(line.getAttribute('data-line')) : 0;
        if (next !== focusedLine) setFocusedLine(next);
    }, [ focusedLine, setFocusedLine ]);

    const onBack = useCallback(() => navigate(-1), [ navigate ]);

    // replace: sorting is not a page to go back to
    const onSort = useCallback((value: Exclude<StreamingsSort, ''>) => {
        if (value === active) return;
        navigate(streamingsHref({ service, kind, section, sort: value }).slice(1), { replace: true });
    }, [ active, navigate, service, kind, section ]);

    // the retry buttons go away when pressed: keep the remote on the page
    const onRetry = useCallback(() => {
        if (layoutManager.tv) backRef.current?.focus();
        refetch().catch(() => undefined);
    }, [ refetch ]);
    const onRetryPage = useCallback(() => {
        if (layoutManager.tv) {
            const cards = ref.current?.querySelectorAll<HTMLElement>('a.fp-card');
            cards?.[cards.length - 1]?.focus();
        }
        fetchNextPage().catch(() => undefined);
    }, [ fetchNextPage ]);

    const lines: React.ReactNode[] = [];
    for (let i = view.start; i <= view.end; i++) {
        const line = view.lines[i];
        lines.push(
            <div key={i} className='fp-st-line fp-pad' data-nav-group='' data-line={i} data-full={line.length === PER_LINE ? '' : undefined}>
                {line.map(item => <GridCard key={item.tmdbId} item={item} />)}
                {view.retryCard && i === lineCount - 1 && line.length < PER_LINE && <RetryCard onRetry={onRetryPage} />}
            </div>
        );
    }
    // a full last line leaves no room: the retry card starts the next one
    const retryLine = view.retryCard && view.end === lineCount - 1 && count % PER_LINE === 0;

    return (
        <div className='fp-st-grid' ref={ref} onFocus={onFocus}>
            <div className='fp-st-ghead fp-pad' data-nav-group='' data-scroll-top=''>
                <button type='button' className='fp-btn-ghost fp-st-ghead__back' ref={backRef} onClick={onBack} data-focus-fallback=''>
                    <Icon name='chevronLeft' size={20} className='' />
                    <span>Voltar</span>
                </button>
                <div className='fp-st-ghead__text'>
                    <div className='fp-st-ghead__crumb'>
                        <span className='fp-st-ghead__svc'>{label}</span> / {kind === 'tv' ? 'Séries' : 'Filmes'}
                    </div>
                    <h1 className='fp-st-ghead__title'>{title}</h1>
                    {data && <div className='fp-st-ghead__count'>{count} títulos carregados</div>}
                </div>
                <div className='fp-st-ghead__sort' role='group' aria-label='Ordenar'>
                    <span className='fp-st-ghead__label'>Ordenar</span>
                    {SORTS.map(s => <SortChip key={s.key} value={s.key} label={s.label} active={s.key === active} onPick={onSort} />)}
                </div>
            </div>

            {failure && (
                <>
                    <div className='fp-st-error fp-pad' role='alert'>
                        <p>{errorState(failure).message}</p>
                        <button type='button' className='fp-btn-ghost' onClick={onRetry}>{errorState(failure).retry}</button>
                    </div>
                    {needsBridgeHelp(failure) && <BridgeHelp message={failure.message} />}
                </>
            )}

            {data && !count && !isFetching && <p className='fp-pad fp-empty'>{emptyMessage(label)}</p>}

            <div ref={linesRef}>
                {view.topLines > 0 && <div style={{ height: view.topLines * lineHeight }} />}
                {lines}
                {view.bottomLines > 0 && <div style={{ height: view.bottomLines * lineHeight }} />}
            </div>
            {retryLine && (
                <div className='fp-st-line fp-pad' data-nav-group='' data-line={lineCount}>
                    <RetryCard onRetry={onRetryPage} />
                </div>
            )}
            {(isPending || isFetchingNextPage) && <SkeletonLine />}
        </div>
    );
};

export default StreamGrid;
