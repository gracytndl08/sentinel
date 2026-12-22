
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';
import { createWorker } from 'tesseract.js';
import { extractFields } from './server/extract.js';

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
  const imageBuffer = await sharp(Buffer.from(svg))
    .png()
    .toBuffer();

  console.log('Synthetic in-memory image created.');

  worker = await createWorker('eng');
  await worker.setParameters({ tessedit_pageseg_mode: '11' });

  const { data } = await worker.recognize(imageBuffer);

  console.log('\n--- OCR TEXT ---');
  console.log(data.text);

  console.log('\n--- OCR CONFIDENCE ---');
  console.log(data.confidence);

  const result = extractFields(data.text, 'passport');

  console.log('\n--- EXTRACTED BIRTHPLACE ---');
  console.log(result.fields.placeOfBirth ?? 'NOT FOUND');
  if (result.fields.placeOfBirth !== 'SAMPLE CITY') {
    throw new Error('Synthetic OCR birthplace regression failed.');
  }

  const specimenBuffer = await sharp('./samples/passport_clean.jpg')
    .rotate()
    .resize({ width: 1800, withoutEnlargement: false, fit: 'inside' })
    .grayscale()
    .normalise()
    .sharpen()
    .png()
    .toBuffer();
  const { data: specimenOcr } = await worker.recognize(specimenBuffer);
  const specimenResult = extractFields(specimenOcr.text, 'passport');
  console.log('\n--- GENERATED PASSPORT BIRTHPLACE ---');
  console.log(specimenResult.fields.placeOfBirth ?? 'NOT FOUND');
  if (specimenResult.fields.placeOfBirth !== 'MERIDIAN CITY') {
    throw new Error('Generated passport birthplace regression failed.');
  }

  const forensicJson = execFileSync('python', [
    'server/engine/analyze.py', 'samples/passport_clean.jpg', '-', '-'
  ], { encoding: 'utf8' });
  const forensic = JSON.parse(forensicJson);
  for (const key of ['ela', 'copy_move', 'noise', 'text_geometry', 'stamps', 'metadata', 'mrz_band', 'portrait_splice', 'face']) {
    if (!forensic[key]) throw new Error(`Forensic signal missing: ${key}`);
  }
  if (forensic.artifacts?.ela_overlay || forensic.artifacts?.face_crop) {
    throw new Error('No-artifact engine test unexpectedly wrote artifact references.');
  }
  console.log('\n--- GENERATED PASSPORT FORENSICS ---');
  console.log('All signal groups and provenance metadata returned.');

} catch (error) {
  console.error('OCR TEST FAILED:', error.message);
  process.exitCode = 1;

} finally {
  if (worker) await worker.terminate();
}
