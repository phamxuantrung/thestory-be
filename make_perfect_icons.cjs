const sharp = require('sharp');
const path = require('path');

const inputFile = 'C:\\Users\\ADMIN\\.gemini\\antigravity-ide\\brain\\d833e8f5-fef1-4e98-902e-de179b326f30\\media__1784674393425.png';
const outDir = path.join(__dirname, '..', 'thestory-fe', 'public');

async function run() {
  try {
    // We trim the transparent pixels around the image to make it "full"
    // Then we resize it to 192x192 and 512x512 with transparent background for Android
    await sharp(inputFile)
      .trim()
      .resize(192, 192, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .toFile(path.join(outDir, 'pwa-192x192.png'));
      
    await sharp(inputFile)
      .trim()
      .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .toFile(path.join(outDir, 'pwa-512x512.png'));

    // For iOS apple-touch-icon, we use the pink theme background (#fadce6 -> 250, 220, 230)
    // We add a tiny bit of padding (like 10%) so it looks perfect as an app icon, but no weird borders.
    // Actually, fit: 'cover' or 'contain' with the pink background.
    await sharp(inputFile)
      .trim()
      .resize(180, 180, { 
        fit: 'contain', 
        background: { r: 250, g: 220, b: 230, alpha: 1 } 
      })
      .flatten({ background: { r: 250, g: 220, b: 230 } })
      .toFile(path.join(outDir, 'apple-touch-icon.png'));

    console.log('Successfully generated perfect icons');
  } catch (err) {
    console.error(err);
  }
}

run();
