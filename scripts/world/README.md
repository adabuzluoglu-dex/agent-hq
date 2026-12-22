# The surfaces and furniture of the 3D headquarters

`public/models/world` (the photographed oak, marble, wool and leather, the real
armchairs, lamps, plants and small things of the 3D view) is made by the
scripts in this folder. You only need them to change what's in it: Agent HQ
ships the result.

Everything comes from Poly Haven and ambientCG and is CC0 (see
`public/models/world/LICENSE.md`).

## Making the pack

Python 3 with numpy and Pillow, Node with `meshoptimizer`:

```bash
npm i --no-save meshoptimizer@0.22.0
cd scripts/world
OUT=../../public/models/world
python3 surfaces.py /tmp/world-surfaces $OUT      # downloads and shrinks the surfaces
python3 fetch.py /tmp/world-models                # downloads the models
python3 props.py /tmp/world-models /tmp/world-stage $OUT
```

## What happens

- `surfaces.py` holds the list of surfaces: where each comes from, how many
  metres one tile covers, and whether it's to be tinted (then its picture only
  says how much lighter or darker each point is).
- `fetch.py` downloads the models `props.py` names.
- `props.py` holds the list of furniture: how many triangles near and a few steps
  away, how big its pictures are, which part of the model is taken. Plants keep
  fewer, bigger leaves. It writes `props.json` and `props.bin`, and a stamp (`v`)
  over everything, so browsers fetch a changed pack again.
- `simplify.mjs` makes the simpler versions.
