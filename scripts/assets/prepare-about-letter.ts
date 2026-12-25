import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { extractLetterInk } from './letter-ink';

// 仅在更换原信时离线运行；Sharp 可来自本机工具包，不加入网页运行时依赖。
const require = createRequire(import.meta.url);
const sharp = require(process.env.SHARP_MODULE || 'sharp');
const source = fileURLToPath(
  new URL('../../src/assets/about/handwritten-letter-original.jpg', import.meta.url),
);
const signatureSource = fileURLToPath(
  new URL('../../src/assets/about/handwritten-signature-source.png', import.meta.url),
);
const target = fileURLToPath(
  new URL('../../src/assets/about/handwritten-letter-ink.webp', import.meta.url),
);
const width = 644;
const height = 646;

// 原信 12.1 保留正文与日期，底部落款「顺顺」替换为 P2 的手写笔迹（按原图宽比 672/1079 缩放）。
const sigWidth = 75;
const sigHeight = 62;
const sigLeft = 507;
const sigTop = 570;

const signatureResized: Buffer = await sharp(signatureSource)
  .resize(sigWidth, sigHeight, { kernel: sharp.kernel.lanczos3 })
  .ensureAlpha()
  .raw()
  .toBuffer();

const input: Buffer = await sharp(source)
  .extract({ left: 16, top: 164, width, height })
  .ensureAlpha()
  .raw()
  .toBuffer();

const pixels = new Uint8ClampedArray(input);
// 清除原底部「顺顺」区域（保留上方 12.1 日期，位于 y=539..562）
for (let y = 572; y < 632; y++) {
  for (let x = 504; x < 588; x++) {
    const idx = (y * width + x) * 4;
    pixels[idx] = 255;
    pixels[idx + 1] = 255;
    pixels[idx + 2] = 255;
    pixels[idx + 3] = 255;
  }
}
// 贴入 P2 落款原色像素后再统一提取墨迹，保持暖黑墨色与噪声完全一致
for (let sy = 0; sy < sigHeight; sy++) {
  for (let sx = 0; sx < sigWidth; sx++) {
    const dstIdx = ((sigTop + sy) * width + (sigLeft + sx)) * 4;
    const srcIdx = (sy * sigWidth + sx) * 4;
    pixels[dstIdx] = signatureResized[srcIdx];
    pixels[dstIdx + 1] = signatureResized[srcIdx + 1];
    pixels[dstIdx + 2] = signatureResized[srcIdx + 2];
    pixels[dstIdx + 3] = signatureResized[srcIdx + 3];
  }
}

extractLetterInk(pixels);
await sharp(Buffer.from(pixels), { raw: { width, height, channels: 4 } })
  .webp({ lossless: true, effort: 6 })
  .toFile(target);
console.log(`Prepared letter ink with P2 signature: ${target}`);
