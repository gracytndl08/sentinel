
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { createWorker } from 'tesseract.js';
import { extractFields } from './server/extract.js';

const imagePath = path.join(process.cwd(), 'ocr-test-sample.png');

const svg = `
<svg width="1200" height="220" xmlns="http://www.w3.org/2000/svg">
  <rect width="100%" height="100%" fill="white"/>
  <text x="40" y="120"
        font-family="Arial"
        font-size="48"
        fill="black">
    PLACE OF BIRTH: SAMPLE CITY
  </text>
</svg>
`;

let worker;

try {
  await sharp(Buffer.from(svg))
    .png()
    .toFile(imagePath);

  console.log('Synthetic image created.');

  worker = await createWorker('eng');

  const { data } = await worker.recognize(imagePath);

  console.log('\n--- OCR TEXT ---');
  console.log(data.text);

  console.log('\n--- OCR CONFIDENCE ---');
  console.log(data.confidence);

  const result = extractFields(data.text, 'passport');

  console.log('\n--- EXTRACTED BIRTHPLACE ---');
  console.log(result.fields.placeOfBirth ?? 'NOT FOUND');

} catch (error) {
  console.error('OCR TEST FAILED:', error.message);
  process.exitCode = 1;

} finally {
  if (worker) await worker.terminate();

  if (fs.existsSync(imagePath)) {
    fs.unlinkSync(imagePath);
  }
}
