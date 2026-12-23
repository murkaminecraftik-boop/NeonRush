# NEON RUSH — 3D Highway

A 3D endless-driving browser game built with Three.js and Vite. It is a **static website**, so it does not need a backend, database, Docker, or an always-running server.

## Play locally

Requirements: Node.js 20 or newer.

```bash
npm install
npm run dev
```

Open the local URL printed by Vite (usually `http://localhost:5173`).

Create a production build:

```bash
npm run build
npm run preview
```

## Controls

- **A / D** or **← / →** — move one lane left or right.
- **P** or **Esc** — pause / resume.
- **Enter** — start or restart.
- On phones and tablets, use the on-screen arrow buttons.

The aim is to dodge the barriers, drums, and cones for as long as possible. The speed increases over time. Your best distance is saved in the browser on that device.

## Deploy to Render (free static site)

This repository already includes `render.yaml` with the correct static-site settings.

1. Create a new GitHub repository and upload the contents of this folder (the `package.json`, `package-lock.json`, `src/`, and `render.yaml` must be at the repository root).
2. In Render, choose **New → Blueprint** and connect that GitHub repository.
3. Render reads `render.yaml`. Review the proposed service and deploy it.
4. Once the deploy finishes, open the generated `https://....onrender.com` URL.

You can also create it manually as a **Static Site**:

- Build command: `npm install && npm run build`
- Publish directory: `dist`

No environment variables or payment details are required by this project. Render's free-plan availability and account requirements are controlled by Render and may change.

## Notes

- Three.js is installed as a project dependency and bundled during the build; the game does not fetch its 3D engine from a runtime CDN.
- The font is loaded from Google Fonts. If that connection is unavailable, the page falls back to system fonts.
- The project uses WebGL. A browser with hardware acceleration / WebGL support is required.
