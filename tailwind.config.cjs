module.exports = {
  content: ['./public/*/index.html', './public/assets/studio-shared.js'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        studio: {
          bg: '#0B0D12', panel: '#13161F', card: '#1A1F2C',
          border: '#272E3F', hover: '#222838'
        }
      }
    }
  }
}
