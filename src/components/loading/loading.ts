import './loading.scss';

let loader: HTMLDivElement | undefined;

/** The Freitas+ "+" in a 100x100 box: arms 32 wide, rounded outer corners. */
const PLUS_PATH = 'M42 10 H58 Q66 10 66 18 V34 H82 Q90 34 90 42 V58 Q90 66 82 66 H66 V82 Q66 90 58 90 H42 '
    + 'Q34 90 34 82 V66 H18 Q10 66 10 58 V42 Q10 34 18 34 H34 V18 Q34 10 42 10 Z';

function createLoader(): HTMLDivElement {
    const elem = document.createElement('div');
    elem.setAttribute('dir', 'ltr');
    elem.classList.add('docspinner');
    elem.classList.add('mdl-spinner');

    // Freitas+: the + mark drawn as an outline with a purple light running around it,
    // the play triangle breathing in the middle (see loading.scss)
    elem.innerHTML = '<svg class="fpLoader" viewBox="0 0 100 100" aria-hidden="true">'
        + '<defs><linearGradient id="fpLoaderGradient" x1="0" y1="0" x2="1" y2="1">'
        + '<stop offset="0" stop-color="#c084fc"/><stop offset="0.55" stop-color="#7c3aed"/><stop offset="1" stop-color="#4338ca"/>'
        + '</linearGradient></defs>'
        + `<path class="fpLoader-ghost" d="${PLUS_PATH}"/>`
        + `<path class="fpLoader-trace" d="${PLUS_PATH}" pathLength="100"/>`
        + '<path class="fpLoader-play" d="M44.5 40.2 L61 50 L44.5 59.8 Z"/>'
        + '</svg>';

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
