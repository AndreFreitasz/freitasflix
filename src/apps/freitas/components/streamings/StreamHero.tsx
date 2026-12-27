import React, { type FC } from 'react';

import type { CatalogItem } from '../../bridge';
import type { StreamingsKind } from '../../streamings';
import { formatRating } from '../../utils';
import { catalogUrl } from '../Catalog';
import { Icon } from '../Icons';

const HeroState: FC<{ item: CatalogItem }> = ({ item }) => {
    if (item.state === 'library') {
        return <span className='fp-st-chip fp-st-chip--lib'><Icon name='check' size={18} strokeWidth={2.6} className='' />Na biblioteca</span>;
    }
    if (item.state === 'downloading') {
        return (
            <span className='fp-st-chip fp-st-chip--dl'>
                <Icon name='download' size={18} className='' />
                {item.progress != null ? `Baixando ${Math.floor(item.progress)}%` : 'Baixando'}
            </span>
        );
    }
    return null;
};

interface StreamHeroProps {
    item: CatalogItem
    kind: StreamingsKind
    /** it is the number one of "Em alta hoje" (not the case when that one has no backdrop) */
    first: boolean
}

/** Highlight of "Em alta hoje"; its backdrop is drawn by the page, behind the service bar. */
const StreamHero: FC<StreamHeroProps> = ({ item, kind, first }) => (
    // its own remote row: ← → stay on the button instead of jumping to the service bar above
    <section className='fp-st-hero fp-pad' aria-label={item.title} data-nav-group='' data-scroll-top=''>
        <span className='fp-st-hero__rank'>
            {first ? <><b>Nº 1</b> hoje em {kind === 'tv' ? 'séries' : 'filmes'}</> : 'Em alta hoje'}
        </span>
        <h1 className='fp-st-hero__title'>{item.title}</h1>
        <div className='fp-st-hero__meta'>
            {item.year && <span>{item.year}</span>}
            {!!item.rating && <span><span className='fp-st-star'>★</span> {formatRating(item.rating)}</span>}
        </div>
        {item.overview && <p className='fp-st-hero__syn'>{item.overview}</p>}
        <div className='fp-st-hero__acts'>
            <a className='fp-btn-play fp-st-hero__btn' href={catalogUrl(item)} data-fkey='st-hero'>
                <Icon name='info' size={22} className='' />
                <span>Ver detalhes</span>
            </a>
            <HeroState item={item} />
        </div>
    </section>
);

export default StreamHero;
