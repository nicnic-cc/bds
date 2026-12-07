# iOS home-screen app: height, safe areas, status bar

Checked on a real iPhone. Simulators and desktop Chromium do not reproduce any of this.

- `viewportFit: "cover"` in `app/layout.tsx` puts the page under the status bar and home indicator.
  The mobile header pads its top with `env(safe-area-inset-top)`.
- With `viewport-fit=cover`, an installed iOS app sizes `%` and `svh` heights without the safe-area insets (WebKit bug 254868).
  `h-full` on `html` and `body` then leaves a gap at the bottom as tall as the status bar.
- The `@media (display-mode: standalone)` rule in `app/globals.css` sets `100vh` on `html` and `body`.
  Keep it outside `@layer`. If it sits inside a layer, the `h-full` utility wins and the gap returns.
- Never pad the bottom of the shell, because that clips content above the home indicator.
  Each scroll pane adds `env(safe-area-inset-bottom)` to its own bottom padding instead.
  If you add a scroll pane, do the same.
- iOS paints the strip behind the clock with the `body` background colour. Manifest `background_color` and the `theme-color` meta do not change it.
  The standalone rule in `app/globals.css` sets `body` to `--surface`, the mobile header colour. Any other colour shows as a cutoff above the header.
  The shell has its own `bg-background`, so the body colour is only visible in that strip.
  *(Unverified on bds until the phone test passes.)*
- To read a phone screenshot, measure the colour bands. A different colour below the page means a short web view.
  A different colour above the header means the status bar fill.

Relaunching:

- After a page change (CSS, layout, header, colours), force quit the app and reopen it. Re-adding the icon is not needed.
- None of the above needs a manifest change. No manifest change has been tested, so do not assume it applies on relaunch.
