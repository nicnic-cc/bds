# PWA install (`bds-pwa-install`)

**Status:** draft · **Date:** 2026-12-03

## Problem

bds runs as a local web UI. Opened from a browser it is a tab, not an app. An
installable web app gives it its own window and a Dock or home-screen icon. The
app has no web app manifest and no 192 or 512 pixel icons, so browsers do not
offer install.

An installed iOS app also needs a launch screen, or it flashes blank while it
starts.

The transport problem is settled. The app sits behind a reverse proxy that
terminates TLS on the LAN. That supplies the secure origin browsers require for
install.

## Decisions

- **Manifest only.** No service worker in this change. Chromium no longer
  requires a service worker for installability, only a secure origin and a
  linked manifest. Offline is not a goal because every screen comes from the
  server API and SSE.
- **iOS launch screen included.** `appleWebApp` metadata and a generated
  startup-image set. It needs one small edit to `app/layout.tsx`.
- **Push notifications deferred.** Phase 2 below. They need a service worker,
  so they wait for a later change.
- **One small upstream edit.** `app/layout.tsx` gains `appleWebApp` and a
  `themeColor` viewport. The startup-image matrix lives in a new
  `lib/ios-startup.ts`. The manifest and icons are new files.
- **No app authentication.** Access control stays at the proxy. The app has no
  login, and adding one is a separate project (see Security).
- **Domain root.** The proxy serves the app at a hostname root. Subpath hosting
  would need Next `basePath` and prefixed asset paths, and is out of scope.

## Non-goals

- Offline use, a service worker, or asset caching.
- Push notifications in this change. Phase 2 sketches them.
- Login, users, roles, or per-user data.
- Per-person read-only access. `SCOTTY_READ_ONLY` remains a viewing preference.
- A maskable Android icon and landscape launch images.

## Manifest

Create `app/manifest.ts`:

```ts
import type { MetadataRoute } from "next";
import { APP_TITLE } from "@/lib/app-title";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: APP_TITLE,
    short_name: APP_TITLE,
    description: "A local web UI for the beads (bd) issue tracker",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#0c0c0f",
    theme_color: "#0c0c0f",
    prefer_related_applications: false,
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    ],
  };
}
```

- The two colors match the default dark shell (`--bg: #0c0c0f`).
- Next serves the file at `/manifest.webmanifest` and emits the
  `<link rel="manifest">` tag from the root metadata.
- `start_url` is `/`, the launcher. The launcher already sorts and remembers
  projects, so an installed window opens to a useful list.
- `name` and `short_name` both come from `APP_TITLE` (`bds`). If the installed
  name should read differently, change `name` only.

## Icons

Add `public/icons/icon-192.png` and `public/icons/icon-512.png`, rendered from
`app/icon.svg`:

```bash
mkdir -p public/icons
node -e "const sharp=require('sharp');(async()=>{for(const s of [192,512])await sharp('app/icon.svg',{density:768}).resize(s,s).png().toFile('public/icons/icon-'+s+'.png')})().catch(e=>{console.error(e);process.exit(1)})"
```

`sharp` 0.35.5 resolves from the installed Next dependency tree. The PNGs are
committed, so the build and a fresh clone need no image tooling.

Keep `app/apple-icon.png` for iOS home-screen shortcuts. The source SVG has
transparent corners, which is fine for `purpose: "any"`. A maskable icon needs
a full-bleed square, so it is a separate follow-up.

## iOS launch screen

Add `appleWebApp` to the existing `metadata` export and a `viewport` export in
`app/layout.tsx`:

```ts
import type { Metadata, Viewport } from "next";
import { IOS_STARTUP_IMAGES } from "@/lib/ios-startup";

export const metadata: Metadata = {
  title: APP_TITLE,
  description: "A local web UI for the beads (bd) issue tracker",
  appleWebApp: {
    capable: true,
    title: APP_TITLE,
    statusBarStyle: "black-translucent",
    startupImage: IOS_STARTUP_IMAGES,
  },
  other: {
    "apple-mobile-web-app-capable": "yes",
  },
};

export const viewport: Viewport = {
  themeColor: "#0c0c0f",
  viewportFit: "cover",
};
```

- `statusBarStyle: "black-translucent"` with `viewportFit: "cover"` puts the
  page under the status bar. iOS covers that strip with the `body` colour, not
  the manifest colours or the `theme-color` meta. The standalone rule in
  `app/globals.css` sets `body` to `--surface`, the mobile header colour.
- The shell pads the top inset once, so the banner and the mobile header add
  none. The launcher sits outside the shell and pads its own top.
- Each scroll pane pads its own bottom inset, so content scrolls under the home
  indicator. The shell does not pad the bottom.
- With `cover`, installed iOS sizes `%` heights without the insets and leaves a
  gap at the bottom (WebKit bug 254868). The standalone rule sets `html` and
  `body` to `100vh`, outside any layer, so it beats the `h-full` utility.
- `capable: true` adds the standard `mobile-web-app-capable` meta. The `other`
  entry adds the legacy Apple name for older iOS. The manifest `display` covers
  iOS 16.4 and later.
- The device matrix lives in `lib/ios-startup.ts`, so the layout edit stays one
  import and one property.

The startup images go in `public/ios/`. Start with current iPhone and iPad
portrait sizes:

| Device family | CSS size | DPR | PNG |
| --- | --- | --- | --- |
| iPhone 16 Pro Max, 15 Pro Max, 14 Pro Max | 430×932 | 3 | 1290×2796 |
| iPhone 16 Pro | 402×874 | 3 | 1206×2622 |
| iPhone 16, 15, 14 Pro | 393×852 | 3 | 1179×2556 |
| iPhone 14, 13, 12 | 390×844 | 3 | 1170×2532 |
| iPhone 13 mini, 12 mini, 11 Pro, X, XS | 375×812 | 3 | 1125×2436 |
| iPhone 14 Plus, 13 Pro Max, 12 Pro Max | 428×926 | 3 | 1284×2778 |
| iPhone 11 Pro Max, XS Max | 414×896 | 3 | 1242×2688 |
| iPhone 11, XR | 414×896 | 2 | 828×1792 |
| iPhone SE (2nd/3rd), 8 | 375×667 | 2 | 750×1334 |
| iPhone 8 Plus | 414×736 | 3 | 1242×2208 |
| iPad Pro 12.9 | 1024×1366 | 2 | 2048×2732 |
| iPad Pro 11 | 834×1194 | 2 | 1668×2388 |
| iPad Air 10.9 | 820×1180 | 2 | 1640×2360 |
| iPad 10.2 | 810×1080 | 2 | 1620×2160 |
| iPad mini 8.3 | 744×1133 | 2 | 1488×2266 |
| iPad 9.7, mini 5 | 768×1024 | 2 | 1536×2048 |

Each entry uses this media query:

```
(device-width: <w>px) and (device-height: <h>px) and (-webkit-device-pixel-ratio: <dpr>) and (orientation: portrait)
```

Render each image as a solid `#0c0c0f` canvas with `app/icon.svg` centered at
28% of the short side. The one-off render script uses `sharp` and is not
committed. The PNGs are.

The table is a starting matrix. Add or drop a row to match the devices in use.
A device with no matching entry falls back to the last launch screenshot.

## No service worker

Skip registration and caching. The app is useless without its API, so an offline
shell would show empty frames. A cache also risks stale client bundles after the
launcher updates the prebuilt `.next` directory. Phase 2 adds a service worker
for push.

## Deployment contract

The app trusts the proxy to:

- terminate TLS and redirect HTTP to HTTPS,
- forward the browser's `Host` unchanged,
- send `X-Forwarded-Proto: https`.

Without the original `Host`, the viewer-mode Origin check compares the public
`https://<host>` Origin against an internal host and returns 403. The write guard
also needs the public name in `SCOTTY_ALLOWED_HOSTS` before it accepts writes.
Without `X-Forwarded-Proto`, Next builds `http` URLs, so the viewer-mode cookie
loses its `Secure` flag.

Start the app with `SCOTTY_ALLOWED_HOSTS=<public host>`. A hostname is refused by
default because DNS rebinding could forge it. Never use `*` on a shared
instance.

The manifest, icons, and startup images are static, non-sensitive assets. If the
proxy login challenges subresource fetches and the install prompt never appears,
allow unauthenticated GET for `/manifest.webmanifest`, `/icons/*`, and `/ios/*`.
Keep every other path behind auth.

## Security for shared use

The app has no authentication. Anyone who reaches it can read and write beads,
browse the server filesystem through `/api/fs`, register projects, and upload
attachments. `app/api/fs/route.ts` says so in its header comment.

- Put an Access List or forward-auth at the proxy before sharing the URL.
- Set `BEADS_FS_ROOT` to the projects directory. It narrows the folder picker
  only. It does not restrict project registration.
- Do not treat `SCOTTY_READ_ONLY=1` as access control. Any browser can flip it.
- For different trust levels, run separate instances instead of one shared one.

## Phase 2 — push notifications (later)

This phase is not built with the install change. It is recorded so the install
work leaves room for it.

- **Service worker.** Web Push needs one. Phase 1 ships none. Phase 2 adds
  `public/sw.js` with a `push` handler and a `notificationclick` handler, plus a
  small client component that registers it.
- **iOS.** Push works on iOS and iPadOS 16.4 and later, only for the app added
  to the Home Screen. Permission must follow a direct user gesture. No Apple
  Developer account is needed.
- **Subscription flow.** Ask permission from a tap in Settings. Subscribe with
  the server's VAPID public key. POST the subscription to the server. Store it
  locally, keyed by project and endpoint.
- **Trigger.** Reuse `lib/beads-watch.ts`. It already sees every write to a
  project's `.beads/`. The server sends a push when a watched condition fires.
  The client rules in `hooks/use-notifications.ts` name three events: agent
  finished, bead blocked, human escalation.
- **Storage.** A local JSON file or a Dolt table. The app already has
  `lib/config.ts` for local state. Pick one when the phase starts.
- **Security.** No auth means any browser that reaches the app can subscribe and
  receive project titles. Keep the proxy gate. Treat the subscription payload as
  untrusted.
- **Dependency.** A Web Push library such as `web-push`. It is a new dependency,
  so it needs the user's approval.
- **Open questions.** Which events notify, per-project or all projects, quiet
  hours, and how to prune dead subscriptions.

## Implementation outline

1. Create `app/manifest.ts`.
2. Render and commit the two PNG icons.
3. Create `lib/ios-startup.ts`, render the startup images, and add
   `appleWebApp` and `viewport` to `app/layout.tsx`.
4. Add a README section "Install as an app" covering the proxy contract and the
   security prerequisites.
5. Build and run behind the proxy.
6. Run the verification checklist.

## Verification

Repo checks:

- `npm run lint`
- `npm run build` (also typechecks `app/manifest.ts` and `lib/ios-startup.ts`)

On a client behind the proxy:

```bash
curl -sI https://<host>/manifest.webmanifest
curl -s https://<host>/manifest.webmanifest
curl -sI https://<host>/icons/icon-192.png
curl -sI https://<host>/icons/icon-512.png
curl -s https://<host>/ | grep -o '<link rel="manifest"[^>]*>'
curl -s https://<host>/ | grep -o '<link[^>]*apple-touch-startup-image[^>]*>' | head
```

- The manifest returns 200 with `display: "standalone"`, `start_url: "/"`, and
  both icons.
- Both icon URLs return 200 with `image/png`, and the files are 192 and 512 px.
- The manifest link appears on `/` and on a project route.
- The startup-image links appear, each with a device media query.
- `apple-mobile-web-app-capable` and `theme-color` appear in the head.
- Chrome offers install after a click and about 30 seconds on the page.
- The installed window opens `/` in a standalone window with the bds icon.
- On an iPhone, install to the Home Screen. The launch shows the splash image,
  not a blank page. The status bar text is legible.
- The board loads, SSE updates arrive, and a card drag persists.
- The read-only toggle still sets a `Secure` cookie.
- No service worker appears in the installed app.

## Acceptance criteria

- Manifest and both icons are served and reachable.
- Every route carries the manifest link.
- Chrome offers install on the proxied HTTPS origin.
- The installed app runs standalone and the board works unchanged.
- An installed iPhone shows the launch screen.
- No service worker is added.
- One small upstream edit: `appleWebApp` and `viewport` in `app/layout.tsx`.

## Risks

- **Proxy rewrites `Host`.** The viewer-mode Origin check fails. Preserve the
  browser `Host` at the proxy.
- **Proxy auth blocks static fetches.** The manifest, icons, or startup images
  fail and install never appears. Exempt those paths, or use forward-auth that
  sends a cookie.
- **Subpath hosting.** `start_url`, `scope`, icon paths, and startup-image paths
  break. Add `basePath` before trying it.
- **Startup image weight.** Sixteen PNGs add repo size. Solid backgrounds
  compress well. Drop rows for devices that are not in use.
- **Startup media query mismatch.** iOS matches by CSS size and DPR. Add the
  user's device row if the launch screen does not appear.
- **Static caching.** The manifest is a static Next route and the images are
  static files. A replaced image may need a cache bypass at the proxy.

## Follow-ups

- Maskable Android icon.
- Landscape launch images.
- `screenshots` entries for the richer Chrome install dialog.
- App-level authentication and roles, if bds is shared beyond trusted people.
