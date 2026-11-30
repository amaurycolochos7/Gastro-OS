const config = {
  plugins: {
    "@tailwindcss/postcss": {},
    // Compatibilidad Safari 12 (iPad mini 2): inset, sticky, flex gap…
    "./postcss/legacy-safari.cjs": {},
  },
};

export default config;
