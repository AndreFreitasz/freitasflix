import React, { type FC } from 'react';

import { Icon } from './Icons';

/** Between "Baixar" and the queue showing the download: a moving bar, so it is clear something is happening. */
export const StartingLine: FC = () => (
    <div className='fp-dlstate' role='status'>
        <div className='fp-dlstate__row'>
            <Icon name='download' size={18} className='' />
            <span>Iniciando o download… aparece aqui em instantes.</span>
        </div>
        <div className='fp-progress fp-progress--inline fp-progress--wait' aria-hidden='true'>
            <div className='fp-progress__bar' />
        </div>
    </div>
);

export const Progress: FC<{ progress?: number, timeleft?: string, status?: string, title?: string }> = ({ progress = 0, timeleft, status, title }) => {
    const importing = status === 'importing' || status === 'importpending' || progress >= 100;
    return (
        <div className='fp-dlstate' role='status'>
            <div className='fp-dlstate__row'>
                <Icon name='download' size={18} className='' />
                <span>{importing ? 'Download concluído · chegando na biblioteca…' : `Baixando ${Math.floor(progress)}%`}{title?.endsWith(' downloads') ? ` (${title})` : ''}</span>
                {!importing && timeleft && <span className='fp-dlstate__eta'>{timeleft.replace(/^00:/, '')} restantes</span>}
            </div>
            <div className='fp-progress fp-progress--inline' aria-hidden='true'>
                <div className='fp-progress__bar' style={{ width: `${Math.max(2, Math.min(100, progress))}%` }} />
            </div>
        </div>
    );
};
