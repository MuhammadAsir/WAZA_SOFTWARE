/** WAZA palette: indigo ink, jamdani-leaf green, marigold used sparingly. */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: { DEFAULT: '#18203A', 700: '#2A3558', 500: '#5B6584', 300: '#A3AABF', 100: '#E4E7EF', 50: '#F4F5F9' },
        leaf: { DEFAULT: '#1B7F5C', 50: '#E7F4EE', 700: '#14654A' },
        marigold: { DEFAULT: '#E3A008', 50: '#FDF5DC' },
        brick: { DEFAULT: '#B4382D', 50: '#FBEAE8' },
        paper: { DEFAULT: '#F1EBDD', 2: '#E8E0CE' },
        lamp: '#16130F',
        madder: { DEFAULT: '#A32A1F', 700: '#82211A' },
        turmeric: '#D9A31C',
      },
      fontFamily: {
        display: ['"Fraunces Variable"', 'Georgia', 'serif'],
        body: ['"Inter Variable"', '"Noto Sans Bengali"', 'system-ui', 'sans-serif'], sans: ['"Noto Sans Bengali"', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'] },
    },
  },
  plugins: [],
}
