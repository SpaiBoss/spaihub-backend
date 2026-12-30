# Deploy

Production (Render) builds **this repo**: `SpaiBoss/spaihub-backend`.

Commit and push from **`backend/`** only — not the parent `SpaiHub` folder.

After deploy when migrations changed:

```bash
npx prisma migrate deploy
```

Or from workspace root: `scripts\push-render-deploy.ps1 -Message "..."`