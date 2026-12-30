import { readOwnerLogoFile, isSafeLogoFilename } from '../services/objectStorage.js';
import { readPromoImageByKey, isSafePromoFilename } from '../services/promoObjectStorage.js';

export async function serveOwnerLogo(req, res, next) {
  try {
    const { filename } = req.params;
    if (!isSafeLogoFilename(filename)) {
      return res.status(400).json({ error: 'Invalid logo filename' });
    }

    const { buffer, contentType } = await readOwnerLogoFile(filename);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=300, must-revalidate');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.send(buffer);
  } catch (err) {
    if (
      err.code === 'ENOENT'
      || err.name === 'NoSuchKey'
      || err.$metadata?.httpStatusCode === 404
    ) {
      return res.status(404).json({ error: 'Logo not found' });
    }
    next(err);
  }
}

/** GET /media/promos/:scope/:id/:filename — owner/platform promo images */
export async function servePromoMedia(req, res, next) {
  try {
    const { scope, id, filename } = req.params;
    if (!isSafePromoFilename(filename)) {
      return res.status(400).json({ error: 'Invalid filename' });
    }
    const key = `promos/${scope}/${id}/${filename}`;
    const { buffer, contentType } = await readPromoImageByKey(key);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.send(buffer);
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'EINVAL' || err.name === 'NoSuchKey') {
      return res.status(404).json({ error: 'Not found' });
    }
    next(err);
  }
}

/** GET /media/promos/platform/:filename — platform-wide promo assets */
export async function servePlatformPromoMedia(req, res, next) {
  try {
    const { filename } = req.params;
    if (!isSafePromoFilename(filename)) {
      return res.status(400).json({ error: 'Invalid filename' });
    }
    const key = `promos/platform/${filename}`;
    const { buffer, contentType } = await readPromoImageByKey(key);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.send(buffer);
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'EINVAL' || err.name === 'NoSuchKey') {
      return res.status(404).json({ error: 'Not found' });
    }
    next(err);
  }
}
