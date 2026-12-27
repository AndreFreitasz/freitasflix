import React, { type FC, useCallback, useEffect, useRef } from 'react';

import layoutManager from 'components/layoutManager';

import { useIsRestoring } from '../../pageMemory';
import { SERVICES, type StreamingsKind } from '../../streamings';

const KINDS: { key: StreamingsKind, label: string }[] = [
    { key: 'movie', label: 'Filmes' },
    { key: 'tv', label: 'Séries' }
];

interface OptionProps<T> {
    value: T
    label: string
    active: boolean
    className: string
    fkey: string
    onPick: (value: T) => void
}

/** A button that picks on OK / click only: moving the focus over it changes nothing. */
function Option<T extends string>({ value, label, active, className, fkey, onPick }: Readonly<OptionProps<T>>) {
    const onClick = useCallback(() => onPick(value), [ onPick, value ]);
    return (
        <button type='button' className={active ? `${className} is-on` : className} aria-pressed={active} data-fkey={fkey} onClick={onClick}>
            {label}
        </button>
    );
}

interface ServiceBarProps {
    service: string
    kind: StreamingsKind
    onService: (service: string) => void
    onKind: (kind: StreamingsKind) => void
}

/** The services and the Filmes / Séries switch: one row for the remote. */
const ServiceBar: FC<ServiceBarProps> = ({ service, kind, onService, onKind }) => {
    const ref = useRef<HTMLDivElement>(null);

    // TV: the page opens on the service being shown, unless "Voltar" is putting the focus back.
    // Kept here, inside FreitasPage: only its children know the page is being restored.
    const restoring = useIsRestoring();
    useEffect(() => {
        if (!layoutManager.tv || restoring) return;
        // after the page's own effects, so the remote's navigation remembers this focus
        const t = window.setTimeout(() => ref.current?.querySelector<HTMLElement>('.fp-st-svc.is-on')?.focus(), 0);
        return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the page opens: `restoring` turning false later must not steal the focus
    }, []);

    return (
        <div className='fp-st-bar fp-pad' data-nav-group='' data-scroll-top='' ref={ref}>
            <div className='fp-st-services' role='group' aria-label='Serviço de streaming'>
                {SERVICES.map(s => (
                    <Option key={s.key} value={s.key} label={s.label} active={s.key === service} className='fp-st-svc' fkey={`svc:${s.key}`} onPick={onService} />
                ))}
            </div>
            <div className='fp-st-kind' role='group' aria-label='Tipo'>
                {KINDS.map(k => (
                    <Option key={k.key} value={k.key} label={k.label} active={k.key === kind} className='fp-st-kind__opt' fkey={`kind:${k.key}`} onPick={onKind} />
                ))}
            </div>
        </div>
    );
};

export default ServiceBar;
