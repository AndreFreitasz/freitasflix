import React, { type FC, memo, useCallback, useEffect, useRef, useState } from 'react';

import type { StreamingSection } from '../../bridge';
import { useIsRestoring } from '../../pageMemory';
import { streamingsHref, type StreamingsKind } from '../../streamings';
import { initialCards, rowMounted, whenIdle } from '../../windowing';
import { CatalogCard } from '../Catalog';
import { Icon } from '../Icons';

import { useScrollLine } from './useScrollLine';

interface StreamRowProps {
    section: StreamingSection
    index: number
    mounted: boolean
    seeAllHref: string
    note?: string
    /** "Voltar" is putting the focus back: the card it looks for may be any of the row */
    restoring: boolean
}

const Row: FC<StreamRowProps> = ({ section, index, mounted, seeAllHref, note, restoring }) => {
    const id = `fp-st-row-${section.id}`;

    // A row coming into the window mounts a screenful of cards, so the key press stays cheap;
    // the rest and "Ver tudo" follow when idle, or at once if the focus gets here first.
    const [ filled, setFilled ] = useState(restoring);
    if (mounted && restoring && !filled) setFilled(true);
    if (!mounted && filled) setFilled(false);
    const fill = useCallback(() => setFilled(true), []);
    const total = section.items.length;
    const shown = initialCards(total, filled);
    const partial = mounted && shown < total;
    useEffect(() => (partial ? whenIdle(fill, window) : undefined), [ partial, fill ]);

    return (
        <section className='fp-row fp-st-row' aria-labelledby={id} data-row={index} onFocus={fill}>
            <div className='fp-row__head fp-pad fp-st-row__head'>
                <h2 id={id} className='fp-row__title'>{section.title}</h2>
                {note && <span className='fp-st-row__note'>{note}</span>}
            </div>
            <div className='fp-scroller fp-pad focuscontainer-x' data-nav-group=''>
                {mounted ? (
                    <>
                        {section.items.slice(0, shown).map(item => <CatalogCard key={`${item.type}-${item.tmdbId}`} item={item} />)}
                        {!partial && (
                            <a className='fp-card fp-card--poster fp-st-more' href={seeAllHref} aria-label={`Ver tudo: ${section.title}`} data-fkey='seeall'>
                                <div className='fp-card__frame fp-ratio-poster'>
                                    <div className='fp-st-more__body'>
                                        <span className='fp-st-more__icon'><Icon name='chevronRight' size={28} className='' /></span>
                                        <span className='fp-st-more__title'>Ver tudo</span>
                                        <span className='fp-st-more__sub'>{section.title}</span>
                                    </div>
                                </div>
                            </a>
                        )}
                    </>
                ) : (
                    // far from the focus: no cards, but one blank of the same size keeps the height
                    <div className='fp-card fp-card--poster fp-st-shell' aria-hidden='true'>
                        <div className='fp-card__frame fp-ratio-poster' />
                    </div>
                )}
            </div>
        </section>
    );
};

const StreamRow = memo(Row);

interface StreamRowsProps {
    sections: StreamingSection[]
    service: string
    kind: StreamingsKind
    focusedRow: number
    /** the page was scrolled to another row without moving the focus */
    onScrollRow: (row: number) => void
    /** when the catalog was last rebuilt, shown beside "Em alta hoje" */
    updated: string
}

const StreamRows: FC<StreamRowsProps> = ({ sections, service, kind, focusedRow, onScrollRow, updated }) => {
    const ref = useRef<HTMLDivElement>(null);
    useScrollLine(ref, sections.length, onScrollRow);
    const restoring = useIsRestoring();

    return (
        <div className='fp-st-rows' ref={ref}>
            {sections.map((section, i) => (
                <StreamRow
                    key={`${service}-${kind}-${section.id}`}
                    section={section}
                    index={i}
                    mounted={rowMounted(i, focusedRow, sections.length)}
                    seeAllHref={streamingsHref({ service, kind, section: section.id })}
                    note={section.id === 'trending' ? updated : undefined}
                    restoring={restoring}
                />
            ))}
        </div>
    );
};

export default StreamRows;
