/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        display: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', 'sans-serif'],
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      colors: {
        canvas: '#F7F6F2',
        surface: '#FFFFFF',
        stone: {
          soft: '#F1EFEA',
          line: '#E4E2DA',
          strong: '#D1CEC4',
        },
        ink: {
          DEFAULT: '#18181B',
          secondary: '#52525B',
          muted: '#71717A',
        },
        navy: {
          950: '#091428',
          900: '#0F1F3D',
          800: '#1A315A',
          700: '#274375',
        },
        brand: {
          teal: '#0D7377',
          'teal-hover': '#0A5C60',
          'teal-soft': '#E6F4F3',
        },
      },
      boxShadow: {
        card: '0 1px 2px rgba(15, 31, 61, 0.04), 0 1px 1px rgba(15, 31, 61, 0.02)',
        elevated: '0 8px 24px -8px rgba(15, 31, 61, 0.12), 0 2px 6px -2px rgba(15, 31, 61, 0.05)',
        modal: '0 24px 48px -12px rgba(15, 31, 61, 0.22)',
      },
    },
  },
  plugins: [],
};
