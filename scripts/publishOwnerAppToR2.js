/**
 * Upload a local APK to R2 and register + activate the owner-app release.
 * Usage: node scripts/publishOwnerAppToR2.js path/to/app.apk 1.0.0
 */
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import prisma from '../src/utils/prisma.js';
import { isR2Configured } from '../src/services/objectStorage.js';
import { createOwnerAppRelease } from '../src/services/ownerAppRelease.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function r2Endpoint() {
  return process.env.R2_ENDPOINT?.trim().replace(/\/+$/, '').replace(/\/spaihub$/i, '');
}

async function main() {
  const apkPath = process.argv[2];
  const version = process.argv[3] || '1.0.0';
  if (!apkPath || !version) {
    console.error('Usage: node scripts/publishOwnerAppToR2.js <apk-file> <version>');
    process.exit(1);
  }
  if (!isR2Configured()) {
    console.error('R2 is not configured in .env');
    process.exit(1);
  }

  const resolved = path.resolve(apkPath);
  const buffer = await fs.readFile(resolved);
  const key = `owner-app/spaihub-owner-${version}.apk`;

  const client = new S3Client({
    region: 'auto',
    endpoint: r2Endpoint(),
    credentials: {
      accessKeyId: process.env.R2_ACCESS_KEY_ID.trim(),
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY.trim(),
    },
  });

  await client.send(
    new PutObjectCommand({
      Bucket: process.env.R2_BUCKET.trim(),
      Key: key,
      Body: buffer,
      ContentType: 'application/vnd.android.package-archive',
      CacheControl: 'public, max-age=300',
    })
  );

  console.log(`Uploaded ${key} (${buffer.length} bytes)`);

  const release = await createOwnerAppRelease({
    versionLabel: version,
    r2ObjectKey: key,
    releaseNotes: `SpaiHub Owner ${version}`,
    setActive: true,
  });

  console.log('Active release:', release.id, release.versionLabel);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});