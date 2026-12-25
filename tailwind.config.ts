import type { Config } from 'tailwindcss';

const color = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

const config: Config = {
  darkMode: 'class',
  // a touch leaves the look of hover behind.
  future: { hoverOnlyWhenSupported: true },
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    screens: {
      sm: '700px', md: '900px', lg: '1100px', xl: '1280px', '2xl': '1536px', 'max-xl': { max: '1279.98px' }, 'max-lg': { max: '1099.98px' }, 'max-md': { max: '899.98px' }, 'max-sm': { max: '699.98px' }, 'pointer-coarse': { raw: '(pointer: coarse)' }, short: { raw: '(max-height: 479.98px)' }, low: { raw: '(max-height: 319.98px), (max-width: 249.98px)' },
    },
    borderRadius: { none: '0', sm: '2px', DEFAULT: '3px', md: '3px', lg: '4px', xl: '4px', '2xl': '4px', full: '9999px' },
    boxShadow: {
      none: 'none', sm: 'none', DEFAULT: 'none', md: '0 6px 20px rgb(0 0 0 / 0.28)', lg: '0 16px 48px rgb(0 0 0 / 0.36)', xl: '0 16px 48px rgb(0 0 0 / 0.36)', '2xl': '0 16px 48px rgb(0 0 0 / 0.36)',
    },
    extend: {
      colors: {
        sheet: color('sheet'),
        chrome: color('chrome'),
        raised: color('raised'),
        line: color('line'),
        press: color('press'),
        rule: color('rule'),
        edge: color('edge'),
        ink: { DEFAULT: color('ink'), 2: color('ink-2'), 3: color('ink-3') },
        // what the bytes are. never on a control.
        func: color('func'),
        lib: color('lib'),
        text: color('text'),
        data: color('data'),
        ext: color('ext'),
        flow: color('flow'),
        danger: color('danger'),
        fill: { func: color('fill-func'), lib: color('fill-lib'), text: color('fill-text'), data: color('fill-data'), ext: color('fill-ext'), flow: color('fill-flow') },

        background: color('sheet'),
        foreground: color('ink'),
        card: { DEFAULT: color('chrome'), foreground: color('ink') },
        popover: { DEFAULT: color('raised'), foreground: color('ink') },
        primary: { DEFAULT: color('ink'), foreground: color('sheet') },
        secondary: { DEFAULT: color('chrome'), foreground: color('ink') },
        muted: { DEFAULT: color('line'), foreground: color('ink-2') },
        accent: { DEFAULT: color('line'), foreground: color('ink') },
        destructive: { DEFAULT: color('danger'), foreground: color('sheet') },
        border: color('rule'),
        input: color('edge'),
        ring: color('ink'),
        success: { DEFAULT: color('text'), foreground: color('sheet') },
        warning: { DEFAULT: color('data'), foreground: color('sheet') },
        code: {
          keyword: color('ink-2'),
          string: color('text'),
          number: color('data'),
          comment: color('ink-3'),
          function: color('func'),
          operator: color('ink-2'),
          register: color('ink'),
          address: color('ink-3'),
          instruction: color('ink'),
        },
      },
      fontFamily: {
        sans: ['National Park', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        mono: ['var(--code-font)'],
      },
      fontSize: {
        '2xs': ['11px', '16px'],
        xs: ['12px', '16px'],
        sm: ['13px', '20px'],
        base: ['13px', '20px'],
        lg: ['15px', '20px'],
        xl: ['15px', '20px'],
        '2xl': ['22px', '28px'],
      },
      fontWeight: { medium: '400', semibold: '600', bold: '600' },
      height: { row: 'var(--row)', control: 'var(--control)', field: 'var(--field)' },
      minHeight: { row: 'var(--row)', control: 'var(--control)' },
      width: { control: 'var(--control)', field: 'var(--field)' },
      keyframes: {
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
        'fade-out': { from: { opacity: '1' }, to: { opacity: '0' } },
        sheet: { from: { transform: 'translateY(32px)', opacity: '0' }, to: { transform: 'none', opacity: '1' } },
        spin: { from: { transform: 'rotate(0deg)' }, to: { transform: 'rotate(360deg)' } },
      },
      animation: {
        'fade-in': 'fade-in 0.12s ease-out',
        'fade-out': 'fade-out 0.08s ease-out',
        sheet: 'sheet 0.16s ease-out',
        spin: 'spin 1s linear infinite',
      },
    },
  },
  plugins: [],
};

export default config;
