/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        primary: '#05060B',
        secondary: '#080A12',
        surface: '#0D101A',
        elevated: '#121624',
        accent: '#7C6CFF',
        'accent-light': '#A79BFF',
        'accent-deep': '#5B4BFF',
        cyan: '#22D3EE',
        mint: '#34D399',
        amber: '#FBBF24',
        rose: '#FB7185',
        card: 'rgba(13, 16, 26, 0.72)',
      },
      fontFamily: {
        sans: ['Manrope', 'Inter', 'system-ui', 'sans-serif'],
        display: ['Sora', 'Manrope', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'Fira Code', 'monospace'],
      },
      boxShadow: {
        glow: '0 0 48px -12px rgba(124,108,255,0.5)',
        'glow-cyan': '0 0 48px -12px rgba(34,211,238,0.4)',
        card: '0 32px 90px -50px rgba(0,0,0,0.95)',
        line: 'inset 0 1px 0 0 rgba(255,255,255,0.06)',
      },
      backgroundImage: {
        'accent-gradient': 'linear-gradient(135deg, #A79BFF 0%, #7C6CFF 45%, #5B4BFF 100%)',
        'surface-gradient': 'linear-gradient(180deg, rgba(255,255,255,0.045), rgba(255,255,255,0))',
        grid: 'linear-gradient(rgba(255,255,255,0.03) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.03) 1px, transparent 1px)',
      },
      backgroundSize: {
        grid: '56px 56px',
      },
      animation: {
        'pulse-slow': 'pulse 4s ease-in-out infinite',
        'fade-in': 'fadeIn 0.45s ease-out',
        'slide-up': 'slideUp 0.45s cubic-bezier(0.22,1,0.36,1)',
        float: 'float 8s ease-in-out infinite',
        shimmer: 'shimmer 2.4s linear infinite',
        'spin-slow': 'spin 2.4s linear infinite',
      },
      keyframes: {
        fadeIn: { from: { opacity: 0 }, to: { opacity: 1 } },
        slideUp: {
          from: { opacity: 0, transform: 'translateY(14px)' },
          to: { opacity: 1, transform: 'translateY(0)' },
        },
        float: {
          '0%,100%': { transform: 'translateY(0)' },
          '50%': { transform: 'translateY(-12px)' },
        },
        shimmer: {
          from: { backgroundPosition: '-200% 0' },
          to: { backgroundPosition: '200% 0' },
        },
      },
    },
  },
  plugins: [],
};
