# Flat Tube Maker

Open `index.html` (no build; loads the UI kit, `cgs-ui.css` / `cgs-ui.js`, from the site). Leopard layout.

**Views** (the stage): the tube in 3D on the left, the flat pieces on the right, a bar between them to drag. Over each, a
small drawing, always there: the **profile** (cross-section) over the tube, the **tooth** over the pieces, at one shared
scale so their units agree. A drawing is moved by the hand (a drag away from its path) and resized by its corners; the
button at its upper right pops its tools out beside it in one column. Every drawing has a ruler at its lower right
(`js/ruler.js`): drag it to change its length; it snaps to 1-2-5 lengths.

**Panel** (subpanels, one unfolded at a time: the kit's `cpanels({ single: true })`): File (save / load `.json`, undo / redo of
whole states, start again, saved tray), Curve, Pieces, Export (SVG / DXF R12 / EPS; cut paths joined, corners rounded 0.2 mm), About.

- **Profile**: a closed loop or an open path (`polygon.closed === false`; its two end edges are free: no teeth) in the (U,V)
  plane of the sweep frame; the dot is the curve point. Add / move / delete a corner, turn / homothety / scale about the dot;
  sides dial, star, segment.
- **Curve**, either
  - a formula `x(t)`, `y(t)`, `z(t)` (`t cos t`, `sin 3t`, `2pi`, `atan2(t,1)` ...). Its numbers are changed in place
    (`js/scrub.js`): drag sideways or wheel, Shift ten times finer, click to type. With **snap to closed** a number being
    changed jumps to a value where the curve's two ends meet; or
  - drawn in space (`curve.mode === 'drawn'`): anchors `curve.pts` joined by cubic Bezier segments, `curve.tan[k]` = null
    (smooth, handles from the neighbors) or `{ i, o }`, the two tangent handles, which may differ (a corner; both zero = a
    sharp corner, all zero = a polygonal path). Points move in the plane of the screen. `FTM.sampleDrawn` (`js/geom.js`).
  The profile is swept in a Bishop (rotation-minimizing) frame, computed by double reflection.
- **Normal curvature** (Curve subpanel) and **rulings** (Pieces subpanel) are one tool with two switches that go on and off
  together: the tube's strips colored by dT/ds . n (how sharply each bends in space), and on the flat pieces the rulings
  (lines of constant s, straight in space and in the flat), drawn stronger where the piece bends more. Exported scored
  (layer SCORE, edge to edge) or cut (layer SLIT, slits that stop short of the edges).
- **Teeth**: one switch (the tooth drawing's tools) for the flat pieces and the tube.
- Cmd-Opt-C copies the state; `window.flatTubeMaker.applyState(state)` loads one.

## Strip coordinates
Strip i (polygon edge from vertex i to i+1, polygon taken counter-clockwise, width w_i) has coordinates (s, t):
s = arclength along the centre curve (the same for every strip), t = signed distance along the ruling from the edge's
midpoint, -w_i/2 at vertex i+1, +w_i/2 at vertex i. Then S_i(s,-w_i/2) = S_(i+1)(s,+w_(i+1)/2), and n = ds x dt points
outward. Rulings are straight in space and in the flat, with t true length along them; lengths in s are stretched by
1 - (curvature toward that point) x (distance from the curve). Code: `FTM.buildStrips`, `FTM.spacePt`, `FTM.flatPt` (`js/geom.js`).

## Teeth, splitting, rearranging
- **Tooth tab** (left panel): tooth (x, y), |x| <= tw/2, y >= 0; x is stored as a fraction of the tooth width tw, so
  dragging the dashed cell sides rescales the tooth horizontally only. The glide / rotate radio buttons choose the map to the other edge:
  - + edge: tooth(x,y) -> S_i(x + k tw, w_i/2 + y)
  - - edge: tooth(x,y) -> S_i(+-x + (k+1/2) tw, -w_i/2 - y)
  The pane shows a preview strip of depth D (drag its lower edge) with both rows of teeth filled in. Drag the dashed
  line at the top of the tooth (outside the cell) to scale it vertically. Short gray ticks mark x = +-tw/4 at the edge.
- Only whole cells inside a piece get teeth: none across the strip ends or across a split.
- **Flat panel tools:** Move (drag a piece, `[` / `]` turn the selected piece, shift = 45 deg), Split (stays selected; each click on a piece cuts it
  across at the nearest s = multiple of tw/2, with a plain overlap flap and a mark where it ends), Reset splits, Re-stack.
- **Teeth vary with curvature** (`tooth.vary`, `tooth.varyAmt`): a seam is one curve in space but has a different geodesic
  curvature in each of its two strips. So the cells are laid out per seam, not per strip: rho(s) = 1 + amount x tw x
  max(|kg| of the two strips), sigma = integral of rho ds, cells uniform in sigma; a tooth is scaled by 1/rho. Both strips
  use the same sigma, so they still interlock. `TT.seamMaps`, and `TT.checkFit` (tooth roots of the two strips at a seam
  never overlap), which the app runs on every change.
- Code: `js/teeth.js` (tooth map, piece outlines, splitting, placement), `js/toothedit.js` (tooth editor).
