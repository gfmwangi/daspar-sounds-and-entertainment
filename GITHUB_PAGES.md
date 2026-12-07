# GitHub Pages deployment

## Approved publication

The approved public GitHub repository is `gfmwangi/daspar-sounds-and-entertainment`. The repository site uses the Vite project-site base path `/daspar-sounds-and-entertainment/`.

- Customer website: `https://gfmwangi.github.io/daspar-sounds-and-entertainment/`
- Static-only admin sign-in page: `https://gfmwangi.github.io/daspar-sounds-and-entertainment/admin/login.html`
- Static-only admin dashboard page: `https://gfmwangi.github.io/daspar-sounds-and-entertainment/admin/dashboard.html`

The deployment uses a GitHub Actions Pages workflow to build the static Vite output and upload `dist/public`. The workflow is configured with the `github-pages` environment and the required `pages: write` and `id-token: write` permissions. GitHub Pages is public and serves only static customer files.

The approved architecture uses Render for the Express API and administrator pages and Neon PostgreSQL for the database. GitHub Pages cannot execute that API or authenticate an administrator. Any Pages links or scripts that call Render require exact CORS and credentialed-cookie configuration for the cross-origin relationship. The Pages-hosted admin routes are visual-only and must not be represented as a working administrator system.

## Deployment references

- [GitHub: Using custom workflows with GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)
- [GitHub: Configuring a publishing source for your GitHub Pages site](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
- [Vite: Deploying a static site, including GitHub Pages base paths](https://vite.dev/guide/static-deploy)
