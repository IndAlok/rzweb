import autoprefixer from 'autoprefixer';
import tailwindcss from 'tailwindcss';
import cssFallbacks from './scripts/css-fallbacks.mjs';

export default {
  plugins: [tailwindcss, autoprefixer({ overrideBrowserslist: ['chrome 87', 'firefox 78', 'safari 14.1', 'ios_saf 14.5'] }), cssFallbacks],
};
