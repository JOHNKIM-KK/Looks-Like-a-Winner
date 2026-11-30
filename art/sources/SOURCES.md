# Sources

All models are CC0 (public domain). Nothing here needs attribution; the authors are listed anyway.

| File | Model | Author | License | URL |
|---|---|---|---|---|
| `horse/horse.glb` | Horse (Animated Animal Pack, clips Gallop, Walk, Eating, Death, Idle, ...) | Quaternius | CC0 | https://poly.pizza/m/qvTrSG9pZF (glb: https://static.poly.pizza/d37dbc87-ca61-4b2c-a2da-d2f0c4240bef.glb) |
| `motorcycle/moto.glb` | Cartoony Purple Motorcycle | AliceCassie | CC0 | https://poly.pizza/m/j20srJUjpB (glb: https://static.poly.pizza/3ff04d85-dfe6-487c-b01d-5ce92103cf30.glb) |
| `human/man.glb` | Man (clips Run, Walk, Sitting, Standing, Idle, Death, ...) | Quaternius | CC0 | https://poly.pizza/m/HMnuH5geEG (glb: https://static.poly.pizza/3746be88-6799-4817-929b-6bc067c47caa.glb) |
| `human/adventurer.glb` | Adventurer (unused so far, kept as an alternative rider) | Quaternius | CC0 | https://poly.pizza/m/ZwF0K7WBmu |

Rejected: the other motorcycles on Poly Pizza found by search are CC-BY 3.0 (Poly by Google, jeremy, Corentin Fatus, Zsky). They would need attribution, so they were skipped.

Refetch: every file is under 2 MB and committed, so nothing is gitignored. To refetch, download the `.glb` URL above into the same path.
The saddle cloth, number plate, helmet and the giant's proportions are made in Blender by `art/pipeline` (original work, same CC0 terms as the repo).
The giant is an original design built from the Quaternius Man: gaunt stretched limbs and neck, oversized hands, sallow mottled skin, deep black eye sockets with pin-point pale pupils, a lipless grin of square teeth, ragged dark loincloth. It does not copy any existing character.
The motorcycle keeps the glb's frame and body panels; its wheels, exhaust and materials are rebuilt in Blender by `bike.py`.

## Audio

No audio file is downloaded or shipped. Every sound is synthesised at runtime from code in `game/audio/synth.ts` (oscillators, filtered noise, Karplus-Strong plucks), rendered into buffers in the browser on demand. It is original work under the repo's own terms. No recordings, samples or third-party sound packs are used, and the music is original note data written for this game, not modelled on any existing soundtrack.

| Cue | Renderer in `synth.ts` | Source | License |
|---|---|---|---|
| Title/lobby music loop (D major, 104 BPM) | `lobbyLoop` | original synthesis + original composition | CC0 (original work, same terms as the repo) |
| Race music base loop (A minor, 152 BPM, gallop bass + kit) | `raceBaseLoop` | original synthesis + original composition | CC0 (original work) |
| Race tension layer (strings, brass stabs, rising line) | `raceTensionLoop` | original synthesis + original composition | CC0 (original work) |
| Result sting (A major brass flourish, timpani) | `stingOneShot` | original synthesis + original composition | CC0 (original work) |
| Crowd bed, finish cheer, incident gasp | `crowdBed`, `cheer`, `gasp` | formant-filtered synthetic voices | CC0 (original work) |
| Hoofbeats (single horse and pack loops) | `hooves` | synthetic thumps on a four-beat gallop | CC0 (original work) |
| Start bell, stall gates | `bell`, `gate` | inharmonic partials; resonant noise clanks | CC0 (original work) |
| Collision thud, whinny | `thud`, `whinny` | pitch-swept sine + noise; formant-filtered saw | CC0 (original work) |
| Giant step, roar, chomp | `titanStep`, `titanRoar`, `chomp` | sub boom; growled saw through formants; noise crunches | CC0 (original work) |
| Graze, superhuman whoosh, bike pop, bike engine | `graze`, `whoosh`, `bikePop`, `engineLoop` | filtered noise; band sweep; pop + pings; pulse train | CC0 (original work) |
| UI click | `click` | short sine blip | CC0 (original work) |

Download size: 0 audio bytes. The audio code (`game/audio/*.ts` without tests) is about 15 KB gzipped source.
