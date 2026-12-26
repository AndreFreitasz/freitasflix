import React, { type FC, memo, useRef } from 'react';

import type { StreamingSection } from '../../bridge';
import { streamingsHref, type StreamingsKind } from '../../streamings';
import { rowMounted } from '../../windowing';
import { CatalogCard } from '../Catalog';
import { Icon } from '../Icons';

import { useScrollLine } from './useScrollLine';

interface StreamRowProps {
    section: StreamingSection
    index: number
    mounted: boolean
    seeAllHref: string
    note?: string
}

const StreamRow = memo(function StreamRow({ section, index, mounted, seeAllHref, note }: StreamRowProps) {
    const id = `fp-st-row-${section.id}`;
    return (
        <section className='fp-row fp-st-row' aria-labelledby={id} data-row={index}>
            <div className='fp-row__head fp-pad fp-st-row__head'>
                <h2 id={id} className='fp-row__title'>{section.title}</h2>
                {note && <span className='fp-st-row__note'>{note}</span>}
            </div>
            <div className='fp-scroller fp-pad focuscontainer-x' data-nav-group=''>
                {mounted ? (
                    <>
                        {section.items.map(item => <CatalogCard key={`${item.type}-${item.tmdbId}`} item={item} />)}
                        <a className='fp-card fp-card--poster fp-st-more' href={seeAllHref} aria-label={`Ver tudo: ${section.title}`} data-fkey='seeall'>
                            <div className='fp-card__frame fp-ratio-poster'>
                                <div className='fp-st-more__body'>
                                    <span className='fp-st-more__icon'><Icon name='chevronRight' size={28} className='' /></span>
                                    <span className='fp-st-more__title'>Ver tudo</span>
                                    <span className='fp-st-more__sub'>{section.title}</span>
                                </div>
                            </div>
                        </a>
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
});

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
                />
            ))}
        </div>
    );
};

export default StreamRows;
