# VT220 · Minecraft Sunset

On the user-provided Minecraft sunset scene artwork, a **real-time, interactive Unix Shell terminal** is projected precisely onto the glass screen of the CRT in the picture.

The background artwork is left completely unmodified; the terminal content is carried by a 3D plane, which is perspective-projected onto the screen in the picture.

---

## Quick Start

```bash
npm install
npm run dev        # Dev server → http://127.0.0.1:5173
npm run build      # Type checking + production build
npm run preview    # Preview the production build
npm test           # Unit tests (195) + line-width check
node scripts/verify.mjs   # Automated acceptance (real browser + pixel comparison)
```

### Preview

![](docs/preview.png)

![Frosted-glass opening](docs/preview-loading.png)

*Frosted-glass opening: the sunset is blurred into warm-coloured patches of light, then gradually comes into focus.*

**Interaction**

| Action | Effect |
| --- | --- |
| Open the page | **Frosted-glass loading** (holds 0.5s + fades out over 2.6s, gradually becoming transparent and sharp), then the monitor goes black with the hint "Click the CRT to power on" |
| **Click the CRT screen** | **Power on**: self-test → kernel boot log → automatic login → `A@Github:~$` appears |
| Click the sunflower on the left side of the picture | Toggle fullscreen (click again to exit) |
| **Mobile portrait** | Shows "Please use landscape" while loading |
| **Tap the CRT on mobile** | Brings up the system floating keyboard (tap anywhere within the screen) |
| **Two-finger pinch on mobile** | **Zoom the scene** (exactly the same code path as the desktop mouse wheel) |
| Click the CRT screen after power-on | Activate terminal input (tap outside the screen to release the keyboard) |
| **Mouse wheel inside the monitor** | Scroll the terminal history (once scrolled to the bottom, new output automatically returns to the bottom) |
| **Mouse wheel outside the monitor** | Zoom the picture (centred on the pointer, 1×–4×; zooms in only, never out) |
| **Click and drag** | Pan the picture (when zoomed in; cannot drag beyond the picture edges) |
| **Double-click an empty area** | Reset zoom and pan |
| `Enter` / `Backspace` / `↑` `↓` / `Ctrl+L` / `Esc` | Execute / delete / history / clear screen / exit input |

Fullscreen uses a **click** instead of a keyboard shortcut: browsers grant fullscreen only in response to a user gesture, and a click is the most reliable gesture;
moreover the keyboard already belongs to the terminal, and grabbing another key would conflict with the shell. The sunflower's hit area is defined in
`SUNFLOWER_HIT` (normalised image coordinates), and follows that flower automatically as the window size and the zoom/pan change.


### How the tilt angle is derived

Not by hand-tuning a 2D skew filter, but by **solving for the true 3D pose**:

1. Build a homography from the four corners (unit square → screen quadrilateral);
2. Solve for the focal length at which the plane's two axes are **orthogonal** — horizontal FOV ≈ 56.667° (vertical ≈ 33.732°);
3. At that pose the plane's own aspect ratio works out to **1.3324 ≈ 4:3**, independently confirming that the measurement is correct (the CRT glass is 4:3);
4. Back-projecting the four corners from that pose gives a residual of **0.0002 px**.

Thus the direction of the text and all of its perspective compression are produced automatically by the geometry — whichever way the screen tilts, the text tilts with it.

Solution result (`src/config/screen.config.ts`):

```ts
fovVertical: 33.732
position:    { x: 0.10845, y: -0.07582, z: 1.21910 }
rotation:    { x: -16.959, y: -33.270, z: +2.347 }   // degrees, YXZ
width:  0.06187   height: 0.04643
```

Measured in the browser: corner projection errors of **1.8 / 2.4 / 2.5 / 1.9 px**
(the sub-3px residual comes from the intentional `inset.scale = 0.985` shrink, which keeps the texture just inside the shadow of the glass).

---

### Built-in commands

| Category | Commands |
| --- | --- |
| Basics | `help` `clear` `exit` `man` `echo` |
| Information | `date` `time` `whoami` `about` `history` `uname` `uptime` `free` `ps` `df` `neofetch` `motd` |
| Files | `pwd` `ls` `cd` `cat` `head` `tail` `grep` `tree` `file` |
| **Interactive programs** | `log` (live activity log) `top` (system monitor) `snake` (Snake) |
| **Power** | `poweroff` (shut down) `reboot` (restart) |
| Easter eggs | `sl` `sudo` |


## Tweaking

`inset` in `src/config/screen.config.ts` is used for fine-tuning (shrink, translation along the axes, push toward the camera, additional rotation,
all in world units/degrees).

If you replace the background image and need to re-solve the screen's four corners, the procedure is in the first section of this file;
`scripts/compare-background.py` can independently compare any screenshot against the original background for pixel consistency:

```bash
python3 scripts/compare-background.py \
  --screenshot .acceptance/scene-final.png \
  --reference  .acceptance/scene-reference.png
```
