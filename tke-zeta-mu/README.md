# The pages

This folder is everything people see, built with [Astro](https://docs.astro.build) and Tailwind. The server is in
`../backend`. Start with the [main README](../README.md), which says how to run both.

| Folder | What it is |
| --- | --- |
| `src/pages/` | One file per page. The file name is the address, so `wash.astro` is `/wash`. |
| `src/layouts/` | The menu and login check around every page, and the extra tabs around Admin pages. |
| `src/scripts/` | What draws each page and makes it work. |
| `src/data/eboard.json` | The exec board on the home page. |
| `public/` | Images and icons. |

| Command | What it does |
| --- | --- |
| `npm install` | Get what it needs, the first time |
| `npm run dev` | Run the pages at http://localhost:4321. **Set `API_TARGET` first, or it uses the live website's data.** |
| `npm run build` | Build the finished pages into `dist/` |
