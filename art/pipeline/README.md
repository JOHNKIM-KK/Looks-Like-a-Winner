# Sprite pipeline

Scripted Blender renders that reproduce the look of the shipped horse sheets (`CALIBRATION.md`) and add the event assets.

Requirements: Blender 5.x on `PATH` (`brew install --cask blender`, or set `BLENDER=/Applications/Blender.app/Contents/MacOS/Blender`) and a Python with `Pillow` and `numpy` (`python3 -m venv .venv && .venv/bin/pip install pillow numpy`). Run from the repo root.

| Command | Output |
|---|---|
| `python art/pipeline/make_horse.py gallop --out /tmp/gal` | calibration copy of the shipped gallop (do not overwrite `public/horses`) |
| `python art/pipeline/calib_sheets.py /tmp/gal` | IoU, anchor, mask and luminance diff against `public/horses` |
| `python art/pipeline/make_horse.py fall` | `public/horses/events/fall_*` + `fall.json` (8 frames, no loop) |
| `python art/pipeline/make_horse.py down` | lying loop (`down_*`) |
| `python art/pipeline/make_horse.py walk` | 8-frame walk loop |
| `python art/pipeline/make_horse.py graze` | 8-frame grazing loop |
| `python art/pipeline/make_asset.py bike` | `public/vehicles/ride_*` + `ride.json` (6-frame loop) |
| `python art/pipeline/make_asset.py titan` | `public/titan/run_giant_*`, `grab_giant_*` + JSONs (six yaws, -75..75) |
| `blender -b -P art/pipeline/preview.py -- --asset titan --clip grab --n 10 --frames 5 --yaw -15 --ppm 110 --target bone:MiddleHand.R --out DIR` | close-up look-dev frame (any asset, any yaw, aim at a bone) |

Useful flags: `--sets straight|corner|giant`, `--angles 0,2`, `--samples 16` (fast preview), `--out DIR`.
Contact sheets: `python art/pipeline/contact_json.py public/vehicles/ride.json out.png [mask]`.

After you render or edit any sheet, run `node scripts/compress-textures.mts <path filter>` (needs `brew install basis_universal webp`).
The game draws the GPU-compressed copies (`*.astc.ktx.gz`, `*.bc7.ktx.gz`) and the baked `*_lane_*` and `*_shadow_*` sheets, not the masks.
`scripts/compressedTextures.test.ts` fails when a webp and its compressed copies differ in size.

Files: `lib.py` (camera, light, render, pose blending), `horse.py` (saddle cloth, plate, colors), `human.py` + `bike.py` + `titan.py` (the other assets),
`render_horse.py` / `render_asset.py` (Blender side), `make_*.py` + `sheetlib.py` (crop, anchor, webp, JSON).

Conventions: orthographic camera at 96.9697 px/m, sun fixed in camera space (upper left), transparent background, no baked shadow.
Mask webp is lossless: R coat, G silks / saddle cloth, B number plate. Color webp is quality 85. Frame crops are tight, so place sprites by `anchor`.
`per_frame_anchor` (horse events) is the ground point under the Body bone, for animations whose body moves relative to the rig origin (fall).
The giant is rendered at px_per_m / 4; JSON `scale_up` is 4. Its proportions are baked into the rest skeleton (`titan._bake_proportions`), so no bone is scaled at render time and limbs keep their length; the feet are pinned to the shins because the Man rig parents them to the root.
It has one camera set, `giant` (elevation 24, yaws -75, -45, -15, 15, 45, 75), written to the JSON as `straight`: the game takes the nearest yaw for every view, wide and corner included.
The bike rider is the jockey: grey mannequin, silks (long sleeves) and peaked skull cap in G, white breeches, black boots. The tank and side covers are in G too, so the bike takes the lane colour.
The wheels spin under Cycles motion blur (keyframed around each frame, shutter 0.5); the mask render has no blur. `lib.glossy_sky` gives glossy rays a sky gradient so chrome reads, while diffuse light stays the calibrated white ambient.
