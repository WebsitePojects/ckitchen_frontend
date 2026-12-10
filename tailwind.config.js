/** @type {import('tailwindcss').Config} */
export default {
  darkMode: ['class'],
  content: [
    './index.html',
    './src/**/*.{js,ts,jsx,tsx}',
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Hanken Grotesk Variable"', 'system-ui', 'sans-serif'],
        // Display face for the wordmark and large headings (src/main.tsx imports it).
        display: ['"Space Grotesk Variable"', '"Hanken Grotesk Variable"', 'system-ui', 'sans-serif'],
      },
      // Size scale from src/index.css (five device classes, interpolated). Use these instead
      // of fixed px sizes so text and controls grow and shrink together with the screen.
      fontSize: {
        'ws-micro': ['var(--fs-micro)', { lineHeight: '1.4' }],
        'ws-small': ['var(--fs-small)', { lineHeight: '1.45' }],
        'ws-body': ['var(--fs-body)', { lineHeight: '1.55' }],
        'ws-input': ['var(--fs-input)', { lineHeight: '1.4' }],
        'ws-section': ['var(--fs-section)', { lineHeight: '1.35' }],
        'ws-figure': ['var(--fs-figure)', { lineHeight: '1.15' }],
        'ws-title': ['var(--fs-title)', { lineHeight: '1.2' }],
        'ws-display': ['var(--fs-display)', { lineHeight: '1.15' }],
      },
      spacing: {
        'ws-control': 'var(--control-h)',
        'ws-gutter': 'var(--sp-gutter)',
        'ws-gap': 'var(--sp-gap)',
        'ws-section': 'var(--sp-section)',
      },
      maxWidth: {
        'ws-form': 'var(--form-max)',
      },
      colors: {
        // Legacy brand scale — retained so the not-yet-reskinned content pages
        // (Dashboard/Kitchen/Inventory/Analytics) keep their existing look
        // until they get their own reskin pass.
        brand: {
          50:  '#f0f9ff',
          100: '#e0f2fe',
          500: '#0ea5e9',
          600: '#0284c7',
          700: '#0369a1',
          900: '#0c4a6e',
        },
        // shadcn/ui semantic tokens — driven by CSS variables in src/index.css
        // `<alpha-value>` lets opacity modifiers work on tokens (bg-card/85, text-foreground/70).
        'ink-accent': 'hsl(var(--ink-accent) / <alpha-value>)',
        'danger-text': 'hsl(var(--danger-text) / <alpha-value>)',
        'warn-text': 'hsl(var(--warn-text) / <alpha-value>)',
        border: 'hsl(var(--border) / <alpha-value>)',
        input: 'hsl(var(--input) / <alpha-value>)',
        ring: 'hsl(var(--ring) / <alpha-value>)',
        background: 'hsl(var(--background) / <alpha-value>)',
        foreground: 'hsl(var(--foreground) / <alpha-value>)',
        primary: {
          DEFAULT: 'hsl(var(--primary) / <alpha-value>)',
          foreground: 'hsl(var(--primary-foreground) / <alpha-value>)',
        },
        secondary: {
          DEFAULT: 'hsl(var(--secondary) / <alpha-value>)',
          foreground: 'hsl(var(--secondary-foreground) / <alpha-value>)',
        },
        destructive: {
          DEFAULT: 'hsl(var(--destructive) / <alpha-value>)',
          foreground: 'hsl(var(--destructive-foreground) / <alpha-value>)',
        },
        muted: {
          DEFAULT: 'hsl(var(--muted) / <alpha-value>)',
          foreground: 'hsl(var(--muted-foreground) / <alpha-value>)',
        },
        accent: {
          DEFAULT: 'hsl(var(--accent) / <alpha-value>)',
          foreground: 'hsl(var(--accent-foreground) / <alpha-value>)',
        },
        popover: {
          DEFAULT: 'hsl(var(--popover) / <alpha-value>)',
          foreground: 'hsl(var(--popover-foreground) / <alpha-value>)',
        },
        card: {
          DEFAULT: 'hsl(var(--card) / <alpha-value>)',
          foreground: 'hsl(var(--card-foreground) / <alpha-value>)',
        },
        sidebar: {
          DEFAULT: 'hsl(var(--sidebar-background) / <alpha-value>)',
          foreground: 'hsl(var(--sidebar-foreground) / <alpha-value>)',
          border: 'hsl(var(--sidebar-border) / <alpha-value>)',
          accent: 'hsl(var(--sidebar-accent) / <alpha-value>)',
          'accent-foreground': 'hsl(var(--sidebar-accent-foreground) / <alpha-value>)',
        },
      },
      borderRadius: {
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
      },
      transitionTimingFunction: {
        ui: 'var(--ease-ui)',
        reveal: 'var(--ease-reveal)',
        spring: 'var(--ease-spring)',
      },
      boxShadow: {
        card: 'var(--shadow-card)',
        'card-hover': 'var(--shadow-card-hover)',
        float: 'var(--shadow-float)',
      },
      keyframes: {
        shimmer: {
          to: { backgroundPosition: '-200% 0' },
        },
        rise: {
          from: { opacity: '0', transform: 'translateY(6px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        pop: {
          from: { opacity: '0', transform: 'scale(0.96)' },
          to: { opacity: '1', transform: 'scale(1)' },
        },
        'accordion-down': {
          from: { height: '0' },
          to: { height: 'var(--radix-accordion-content-height)' },
        },
        'accordion-up': {
          from: { height: 'var(--radix-accordion-content-height)' },
          to: { height: '0' },
        },
        // Deliberately subtle — starts at 70% opacity (not 0) so a mid-animation
        // frame (e.g. a screenshot or a slow first paint) never reads as a
        // blank/broken page; it only softens the arrival, never hides content.
        'fade-in-up': {
          from: { opacity: '0.7', transform: 'translateY(6px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
      },
      animation: {
        shimmer: 'shimmer 1.6s linear infinite',
        rise: 'rise 320ms var(--ease-reveal) both',
        pop: 'pop 220ms var(--ease-spring) both',
        'accordion-down': 'accordion-down 0.2s ease-out',
        'accordion-up': 'accordion-up 0.2s ease-out',
        'fade-in-up': 'fade-in-up 0.4s ease-out',
      },
    },
  },
  plugins: [require('tailwindcss-animate')],
}
