# Deploying zazobrain.pages.dev

The live site is the static folder `site/` in this repo. It is a snapshot of what was live on
2026-12-04 (built app, `/noor/`, `/source-code/`, `/app-cost-egypt/`, `_headers`, sitemap, robots).
The Vite sources in `src/` are older than the live build and are NOT what gets deployed.

The workflow in `ci/deploy-pages.yml` is NOT active yet: it must be copied to
`.github/workflows/deploy-pages.yml` with a token that has the `workflow` scope (or via the GitHub web UI).
Once active, every push to `main` that changes a file under `site/` uploads `site/` to the Cloudflare Pages project `zazobrain` (production).

To update the Noor page or any other page: edit the file under `site/` and push.
Needs the repository secret `CLOUDFLARE_API_TOKEN` (Cloudflare API token with Pages edit
permission). Until it is set the workflow does nothing and says so in its log.
