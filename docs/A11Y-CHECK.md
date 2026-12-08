# Accessibility check (M10)

Automated: `scripts/smoke-m10.mjs` injects axe-core 4.14.1 into headless Edge 158 and runs it with the WCAG 2.0, 2.1 and 2.2 A and AA rules plus the best-practice rules on four states: the loaded and corrected photo, the open change report, the Models panel, and the results page. Result of the final run: zero violations of any impact in all four (`docs/verification/m10-smoke-edge.json`, key `axe`). The gate is zero serious or critical violations (AC-08).

Also checked by the same script: the results page has no horizontal scroll at 375 px.

Not done: a manual keyboard-only walkthrough, a screen-reader pass, a 200 % text-size pass, and a contrast review beyond what axe-core computes. axe-core finds only part of the possible problems, so this record is not a claim that the page is fully accessible. Keyboard routes that exist by design (rectangle and ellipse masks with arrow keys, numeric mask editor, undo and redo keys, a button for every action) are exercised by `scripts/smoke.mjs`.
