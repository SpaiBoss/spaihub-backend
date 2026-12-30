import 'dotenv/config';
import prisma from '../src/utils/prisma.js';
import { createOwnerAppRelease } from '../src/services/ownerAppRelease.js';

const version = process.argv[2] || '1.0.0';
const key = `owner-app/spaihub-owner-${version}.apk`;

const release = await createOwnerAppRelease({
  versionLabel: version,
  r2ObjectKey: key,
  releaseNotes: `SpaiHub Owner ${version}`,
  setActive: true,
});

console.log('Active release:', release.id, release.versionLabel, release.r2ObjectKey);
await prisma.$disconnect();