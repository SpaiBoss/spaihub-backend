import fs from 'fs/promises';
import path from 'path';
import { randomUUID } from 'crypto';
import { fileURLToPath } from 'url';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import {
  contentTypeForExt,
  getS3ClientForStorage,
  isR2Configured,
  readR2Object,
} from './objectStorage.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOCAL_PROMOS_DIR = path.join(__dirname, '../../uploads/promos');

const PROMO_FILENAME_RE = /^[0-9a-f-]{36}\.(png|jpe?g|webp)$/i;

export function isSafePromoFilename(filename) {
  return PROMO_FILENAME_RE.test(filename || '');
}

export async function uploadPromoImage(keyPrefix, buffer, ext) {
  const safeExt = (ext || 'png').toLowerCase().replace('jpeg', 'jpg');
  const filename = `${randomUUID()}.${safeExt === 'jpeg' ? 'jpg' : safeExt}`;
  const key = `${keyPrefix}/${filename}`;

  if (isR2Configured()) {
    await getS3ClientForStorage().send(
      new PutObjectCommand({
        Bucket: process.env.R2_BUCKET.trim(),
        Key: key,
        Body: buffer,
        ContentType: contentTypeForExt(safeExt),
        CacheControl: 'public, max-age=3600',
      })
    );
    return key;
  }

  await fs.mkdir(path.join(LOCAL_PROMOS_DIR, ...keyPrefix.split('/')), { recursive: true });
  const filepath = path.join(LOCAL_PROMOS_DIR, ...keyPrefix.split('/'), filename);
  await fs.writeFile(filepath, buffer);
  return key;
}

export async function readPromoImageByKey(key) {
  const filename = path.basename(key);
  if (!isSafePromoFilename(filename)) {
    throw Object.assign(new Error('Invalid filename'), { code: 'EINVAL' });
  }

  if (isR2Configured()) {
    const { body, contentType } = await readR2Object(key);
    const chunks = [];
    for await (const chunk of body) chunks.push(chunk);
    return { buffer: Buffer.concat(chunks), contentType };
  }

  const filepath = path.join(LOCAL_PROMOS_DIR, ...key.split('/'));
  const buffer = await fs.readFile(filepath);
  return { buffer, contentType: contentTypeForExt(path.extname(filename).slice(1)) };
}