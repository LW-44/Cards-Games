/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        felt: {
          DEFAULT: '#0b5d3b',
          dark: '#083f28',
          light: '#128a58',
        },
      },
    },
  },
  plugins: [],
};
