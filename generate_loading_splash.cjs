const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const splashDir = path.join(__dirname, '..', 'thestory-fe', 'public', 'splash');

// We will create an SVG that looks exactly like the HTML loader:
// A pink circle with a darker pink heart, and the text below it.
// We don't have the exact font (Playfair Display) in sharp by default, so we'll use a standard serif font.

function createLoaderSVG(width, height) {
  // Center coordinates
  const cx = width / 2;
  const cy = height / 2 - 20; // Shift up slightly

  // The HTML loader has:
  // Circle: 80x80, #f26989 with 0.1 opacity (rgba(242, 105, 137, 0.1)) -> #fae1e7 roughly
  // Heart: Material icon 'favorite'. We can draw a simple SVG heart path.
  // Text: "Đang kết nối trái tim..." color #d94c73, size ~20px, font serif italic.

  return `
    <svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#fdf2f8" />
          <stop offset="50%" stop-color="#ffffff" />
          <stop offset="100%" stop-color="#fce7f3" />
        </linearGradient>
      </defs>
      <rect width="100%" height="100%" fill="url(#bg)" />
      
      <!-- Circle background -->
      <circle cx="${cx}" cy="${cy}" r="40" fill="#fae1e7" />
      
      <!-- Heart path (approximate material favorite icon, scaled and centered) -->
      <!-- A standard SVG heart path -->
      <path 
        d="M ${cx},${cy+15} 
           C ${cx+40},${cy-20} ${cx+20},${cy-40} ${cx},${cy-15} 
           C ${cx-20},${cy-40} ${cx-40},${cy-20} ${cx},${cy+15} Z" 
        fill="#f26989" 
      />
      
      <!-- Text -->
      <text 
        x="${cx}" 
        y="${cy + 80}" 
        font-family="Georgia, serif" 
        font-size="24" 
        font-style="italic" 
        font-weight="bold" 
        fill="#d94c73" 
        text-anchor="middle"
      >
        Đang kết nối trái tim...
      </text>
    </svg>
  `;
}

async function run() {
  const files = fs.readdirSync(splashDir);
  for (const file of files) {
    if (file.endsWith('.jpg') && file.includes('apple-splash')) {
      const match = file.match(/apple-splash-(\d+)-(\d+)/);
      if (match) {
        const width = parseInt(match[1]);
        const height = parseInt(match[2]);
        
        const svgBuffer = Buffer.from(createLoaderSVG(width, height));
        
        await sharp(svgBuffer)
          .jpeg({ quality: 90 })
          .toFile(path.join(splashDir, 'temp_' + file));
          
        fs.renameSync(path.join(splashDir, 'temp_' + file), path.join(splashDir, file));
        console.log('Generated loading splash for', file);
      }
    }
  }
  console.log('All splash screens updated!');
}

run().catch(console.error);
