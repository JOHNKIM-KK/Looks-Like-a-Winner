# Compressed sprite textures: visual check

Sprite sheets ship as ASTC 4x4 and BC7, transcoded from one UASTC LDR 4x4 encode (level 3) by `scripts/compress-textures.mts`. The webp stays as the fallback.

## In-game captures (`game_*.png`)

Each image shows the same crop four times at 2x or 3x nearest-neighbour zoom:

1. original: the build before this change (webp, lane overlay baked on the CPU)
2. ASTC 4x4
3. BC7 (ASTC extension hidden from the page)
4. webp fallback (all compressed-texture extensions hidden from the page)

Setup: seed 5, 844x390 viewport at device scale 3, headless Chrome with `--use-angle=metal --enable-gpu --ignore-gpu-blocklist` on Apple silicon. The race clock is frozen at the same race time for each shot. Positions can differ by up to one 40 ms frame. The dev hook `window.__textureFormat` logged `ASTC`, `BPTC` and `IMG` for runs 2 to 4.

| File | What to look at |
|---|---|
| `game_horse1_saddlecloth_t6.png` | Red lane saddle cloth and number plate edges on the horse body |
| `game_horse11_shadow_t6.png` | Horse, jockey silks and the baked ground shadow |
| `game_horse11_jockey_t19.png` | Horse 11 and jockey at a close camera |
| `game_giant_knee_t19.png` | The giant (rendered at 1/4 scale, drawn at 4x) |
| `game_bike_t23.png` | The bike rider with lane-coloured silks and tank |

## Sheet captures (`sheet_*.png`)

One frame per sheet at 4x: the source webp, then the ASTC and BC7 decode of the shipped encode settings. The lane overlay is drawn over the horse with a red tint, as the game draws it. The background is a flat turf colour.

## Edge numbers

Lane overlay sheets, ASTC (BC7 within 1 dB): 42.7 to 46.4 dB PSNR on visible texels. On opaque coat where the source overlay is invisible (alpha below 8), at most 24 texels per 12-frame sheet gained more than 16/255 alpha (worst +34/255).
