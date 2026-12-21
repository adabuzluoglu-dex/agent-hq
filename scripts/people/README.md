# The people of the 3D headquarters

`public/models/people` (the bodies, clothes, hair and faces the 3D view, the
character studio and the portraits use) is made by the scripts in this folder.
You only need them to change the people themselves: Agent HQ ships the result.

Everything comes from the MakeHuman community and is CC0 (see
`public/models/people/LICENSE.md`).

## The data

Put it in one folder and point `HQ_PEOPLE_DATA` at it:

- `mpfb2/` and `faceunits/`: the base mesh, the shape targets, the rig and the
  face units. They are in the PyPI package `anny` (`anny/data/mpfb2` and
  `anny/data/faceunits01/targets/faceunits`), or in MPFB2 itself.
- `packs/<name>/`: these asset packs, unzipped, from
  https://static.makehumancommunity.org/assets/assetpacks.html:
  `makehuman_system_assets`, `shirts01`, `suits01`, `shoes01`, `hair01`,
  `glasses01`, `bodyparts05`, `skins01`, `skins02`.

## Making the pack

Python 3 with numpy and Pillow, Node with `meshoptimizer`:

```bash
npm i --no-save meshoptimizer@0.22.0
cd scripts/people
python3 make_people.py /tmp/people-stage geo tex m   # the man's parts
python3 make_people.py /tmp/people-stage geo tex f   # the woman's parts
python3 pack.py /tmp/people-stage ../../public/models/people
```

## What happens

- `mh.py` reads MakeHuman's files; `body.py` shapes the two bodies and stands
  them up, arms down; `figs.py` holds their proportions.
- `make_people.py` dresses them, drops what the clothes cover, and works out how
  every slider of the studio moves every part.
- `textures.py` makes the clothes' colours neutral (so they can be tinted),
  packs the skin, and draws the masks of the brows, the beard's shadow and the
  shaved scalp.
- `lod.mjs` makes simpler versions for people farther away; `pack.py` writes
  `people.json` and `people.bin`.
