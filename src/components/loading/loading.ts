import mark from 'assets/freitas/icon-transparent.png';

import './loading.scss';

let loader: HTMLDivElement | undefined;

function createLoader(): HTMLDivElement {
    const elem = document.createElement('div');
    elem.setAttribute('dir', 'ltr');
    elem.classList.add('docspinner');
    elem.classList.add('mdl-spinner');

    // Freitas+: the purple + logo itself, breathing, with a light sweeping across it (see loading.scss)
    elem.innerHTML = '<div class="fpLoader" aria-hidden="true"><div class="fpLoader-mark"></div><div class="fpLoader-shine"></div></div>';
    elem.style.setProperty('--fp-loader-mark', `url("${mark}")`);

    document.body.appendChild(elem);
    return elem;
}

export function show() {
    if (!loader) {
        loader = createLoader();
    }
    loader.classList.add('mdlSpinnerActive');
}

export function hide() {
    if (loader) {
        loader.classList.remove('mdlSpinnerActive');
    }
}

const loading = {
    show,
    hide
};

window.Loading = loading;

export default loading;
