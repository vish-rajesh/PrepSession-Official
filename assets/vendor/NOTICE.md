# Third-party libraries (bundled, unmodified)

| File | Library | Version | License |
|---|---|---|---|
| `anime.umd.min.js` | [Anime.js](https://animejs.com) | 4.5.0 | MIT, © Julian Garnier |
| `ionicons-7.1.0/` | [Ionicons](https://ionic.io/ionicons) (loader + the icon SVGs the app uses) | 7.1.0 | MIT, © Ionic (see `ionicons-7.1.0/LICENSE.txt`) |
| `vanta-0.5.24/three.r134.min.js` | [three.js](https://threejs.org) | r134 | MIT, © 2010-2021 three.js authors |
| `vanta-0.5.24/vanta.waves.min.js` | [Vanta.js](https://www.vantajs.com) (WAVES effect) | 0.5.24 | MIT, © 2020 Teng Bao |
| `katex-0.19.0/` | [KaTeX](https://katex.org) (math typesetting; only the `.woff2` fonts are included) | 0.19.0 | MIT, © 2013-2020 Khan Academy and contributors (see `katex-0.19.0/LICENSE.txt`) |

They're served from this folder rather than a CDN so the site works offline and
doesn't depend on a third party at runtime. three.js and Vanta are only
downloaded on the home page, after the page has loaded, when the device
supports WebGL and motion isn't reduced (see `assets/js/landing.js`). KaTeX is only
downloaded when a page actually shows math (see `PS.math` in `assets/js/core.js`).

Background photos were upscaled offline with [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN)
(BSD-3-Clause); the tool itself isn't bundled.
