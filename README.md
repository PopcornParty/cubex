# CUBEX

CUBEX is a browser-based 3D Rubik's Cube builder. Phase 1 includes an interactive Three.js cube, manual sticker editing, fixed centres, colour palette, undo/redo, reset and local autosave.

## Requirements

- Node.js 20+
- npm
- A modern browser with WebGL support

## Run locally

```bash
npm install
npm run dev
```

Open the local URL printed by Vite.

## Build

```bash
npm run build
npm run preview
```

## GitHub Pages

This repository is configured for the project URL:

`https://YOUR-USERNAME.github.io/cubex/`

The `vite.config.ts` base path is `/cubex/`. If the repository is named something else, change that value to `/<repository-name>/`.

1. Push the project to the `main` branch.
2. Open repository Settings → Pages.
3. Under Build and deployment, select **GitHub Actions**.
4. Push a commit or run the `Deploy CUBEX to GitHub Pages` workflow.
5. Open the Pages URL shown in the workflow deployment.

## Phase 1 scope

- 3D cube rendered with Three.js.
- OrbitControls for mouse/touch rotation and zoom.
- Six faces with nine stickers each.
- Fixed centre stickers.
- Six-colour sticker palette.
- Undo, redo and reset.
- Local browser autosave.

Camera scanning, cube validation and solving are intentionally reserved for later phases.
