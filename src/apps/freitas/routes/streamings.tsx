import React, { type FC, useCallback, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import layoutManager from 'components/layoutManager';

import { useStreamingHome } from '../bridge';
import FreitasPage, { SkeletonRow } from '../components/Layout';
import ServiceBar from '../components/streamings/ServiceBar';
import StreamGrid from '../components/streamings/StreamGrid';
import StreamHero from '../components/streamings/StreamHero';
import StreamRows from '../components/streamings/StreamRows';
import { usePageState } from '../pageMemory';
import {
    SERVICES, type StreamingsKind, emptyMessage, errorState, gridTitle, needsBridgeHelp, parseStreamingsQuery, streamingsHref, updatedLabel
} from '../streamings';
import { pickHero } from '../windowing';
import { BridgeHelp } from './descobrir';

/** "Streamings": each service's highlight and rows, as inside its own app; "Ver tudo" opens a grid. */
const Streamings: FC = () => {
    const [ params ] = useSearchParams();
    const navigate = useNavigate();
    const { service, kind, section, sort } = parseStreamingsQuery(params);
    const label = SERVICES.find(s => s.key === service)?.label || '';
    const { data, isPending, error, refetch } = useStreamingHome(service, kind, !section);
    const mainRef = useRef<HTMLElement>(null);
    // only the rows around this one have cards; kept so "Voltar" finds the card again
    const [ focusedRow, setFocusedRow ] = usePageState<number>('row', 0);

    // replace: switching services must not pile up in the history
    const show = useCallback((s: string, k: StreamingsKind) => {
        navigate(streamingsHref({ service: s, kind: k }).slice(1), { replace: true });
    }, [ navigate ]);
    const onService = useCallback((s: string) => show(s, kind), [ show, kind ]);
    const onKind = useCallback((k: StreamingsKind) => show(service, k), [ show, service ]);

    const onFocus = useCallback((e: React.FocusEvent<HTMLElement>) => {
        const row = (e.target as HTMLElement).closest<HTMLElement>('[data-row]');
        const next = row ? Number(row.getAttribute('data-row')) : 0;
        if (next !== focusedRow) setFocusedRow(next);
    }, [ focusedRow, setFocusedRow ]);

    const onRetry = useCallback(() => {
        // the button gives way to the skeletons: keep the remote on the page
        if (layoutManager.tv) mainRef.current?.querySelector<HTMLElement>('.fp-st-svc.is-on')?.focus();
        refetch().catch(() => undefined);
    }, [ refetch ]);

    const sections = data?.sections || [];
    const trending = sections.find(s => s.id === 'trending')?.items || [];
    const hero = pickHero(trending);
    const failure = data ? undefined : error;

    if (section) {
        return (
            <FreitasPage id='freitasStreamingsPage' title='Streamings'>
                <main className={`fp-st fp-st--${service}`}>
                    <StreamGrid
                        key={`${service}-${kind}-${section}`}
                        service={service}
                        label={label}
                        kind={kind}
                        section={section}
                        sort={sort}
                        title={gridTitle(section, data?.sections)}
                    />
                </main>
            </FreitasPage>
        );
    }

    return (
        <FreitasPage id='freitasStreamingsPage' title='Streamings'>
            <main className={`fp-st fp-st--${service}`} ref={mainRef} onFocus={onFocus}>
                <div className='fp-st-bd' aria-hidden='true'>
                    {hero && <img key={hero.backdrop} className='fp-st-bd__img' src={hero.backdrop} alt='' loading='lazy' decoding='async' />}
                    <div className='fp-st-bd__shade' />
                    <div className='fp-st-bd__glow' />
                </div>

                <ServiceBar service={service} kind={kind} onService={onService} onKind={onKind} />

                {isPending && (
                    <div className='fp-st-rows'>
                        <SkeletonRow />
                        <SkeletonRow />
                        <SkeletonRow />
                    </div>
                )}

                {failure && (
                    <>
                        <div className='fp-st-error fp-pad' role='alert'>
                            <p>{errorState(failure).message}</p>
                            <button type='button' className='fp-btn-ghost' onClick={onRetry}>{errorState(failure).retry}</button>
                        </div>
                        {needsBridgeHelp(failure) && <BridgeHelp message={failure.message} />}
                    </>
                )}

                {data && !sections.length && <p className='fp-pad fp-empty'>{emptyMessage(label)}</p>}

                {hero && <StreamHero item={hero} kind={kind} first={hero === trending[0]} />}

                {sections.length > 0 && (
                    <StreamRows
                        sections={sections}
                        service={service}
                        kind={kind}
                        focusedRow={focusedRow}
                        onScrollRow={setFocusedRow}
                        updated={updatedLabel(data?.updatedAt || null, new Date())}
                    />
                )}
            </main>
        </FreitasPage>
    );
};

export default Streamings;
