# NEON RUSH — Open World Drive

A lightweight 3D free-roam driving game built with Three.js and Vite. Drive an original hypercar across an endless procedural countryside, explore a repeating road network, and switch between chase and first-person cockpit cameras. The landscape streams in small chunks around the car, so there is no giant map download.

## Play locally

Requirements: Node.js 20 or newer.

```bash
npm install
npm run dev
```

Open the local URL printed by Vite (usually `http://localhost:5173`).

Create and preview a production build:

```bash
npm run build
npm run preview
```

## Controls

- **W / ↑** — accelerate.
- **S / ↓** — brake, then reverse.
- **A / ←** and **D / →** — steer.
- **Space** — handbrake.
- **C** — toggle the close chase camera / true in-cabin driver camera.
- When moving in reverse, the chase camera smoothly orbits around to the front of the car.
- **P** or **Esc** — pause / resume.
- On phones and tablets, use the on-screen steering and pedal controls; tap **CAM** to switch views.

## World and performance

- Endless, chunk-streamed open landscape with grass, trees, rocks and a connected grid of roads.
- The scene keeps a 5 × 5 chunk area around the car; chunks outside that area are removed.
- The cockpit camera is positioned inside the cabin, behind the windscreen and above the dashboard.
- Steering is aligned to the driver perspective: D/Right turns right, A/Left turns left.
- The chase camera is lower and closer, with a smooth front-side orbit while reversing.
- Vegetation is rendered with instanced meshes to keep draw calls low.
- No large terrain textures, external map tiles, backend, database, Docker, or real-time shadow maps.
- Three.js is bundled locally at build time; the game does not fetch its 3D engine from a runtime CDN.

## Deploy to Render (free static site)

This repository includes `render.yaml` configured as a Render static site.

1. Create a GitHub repository and upload the contents of this folder (`package.json`, `src/`, `index.html`, and `render.yaml` must be at the repository root).
2. In Render, choose **New → Blueprint** and connect the repository.
3. Render reads `render.yaml`; review the static-site service and deploy it.
4. Open the generated `https://....onrender.com` URL when the deploy finishes.

You can also create it manually as a **Static Site** with:

- Build command: `npm install && npm run build`
- Publish directory: `dist`

The game has no server process or paid backend. Render's current free-plan availability and account requirements are controlled by Render and may change.
