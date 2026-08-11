const sharp = require('sharp');
const path = require('path');

const inputFile = 'C:\\Users\\ADMIN\\.gemini\\antigravity-ide\\brain\\d833e8f5-fef1-4e98-902e-de179b326f30\\media__1784674393425.png';
const outDir = path.join(__dirname, '..', 'thestory-fe', 'public');

async function run() {
  try {
    // Generate apple-touch-icon with white background instead of pink
    await sharp(inputFile)
      .trim()
      .resize(150, 150, { 
        fit: 'contain', 
        background: { r: 255, g: 255, b: 255, alpha: 1 } 
      })
      .extend({
        top: 15,
        bottom: 15,
        left: 15,
        right: 15,
        background: { r: 255, g: 255, b: 255, alpha: 1 }
      })
      .flatten({ background: { r: 255, g: 255, b: 255 } })
      .toFile(path.join(outDir, 'apple-touch-icon.png'));

    console.log('Successfully regenerated apple-touch-icon with white background');
  } catch (err) {
    console.error(err);
  }
}

run();
