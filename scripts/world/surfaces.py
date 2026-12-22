# The surfaces of the 3D headquarters: photographed wood, stone, wool, leather…
# (CC0, Poly Haven and ambientCG), downloaded and made light for a browser.
#   python3 surfaces.py <download folder> <out folder>
import concurrent.futures as cf
import io, json, os, sys, urllib.request, zipfile
import numpy as np
from PIL import Image

RAW, OUT = sys.argv[1:3]
os.makedirs(OUT, exist_ok=True); os.makedirs(RAW, exist_ok=True)
get = lambda u: urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'Mozilla/5.0'}), timeout=120).read()

# our name: where it's from, its name there, the metres one tile covers, 1: to be tinted
S = {
    'oak-floor': ('ph', 'laminate_floor_02', 2.0, 0), 'herringbone': ('ph', 'herringbone_parquet', 1.9, 0), 'oak': ('ph', 'oak_veneer_01', 1.6, 0), 'walnut': ('ph', 'walnut_veneer', 1.6, 0),
    'plaster': ('ph', 'painted_plaster_wall', 2.4, 1), 'concrete': ('ph', 'concrete_floor_worn_001', 3.0, 0), 'leather': ('ph', 'leather_white', 0.7, 1), 'asphalt': ('ph', 'clean_asphalt', 4.0, 0),
    'pavement': ('ph', 'concrete_pavement_02', 3.2, 0), 'brick': ('ph', 'red_brick', 2.2, 0), 'slab': ('ph', 'concrete_slab_wall', 3.0, 1),
    'marble': ('acg', 'Marble012', 2.6, 0), 'dark-marble': ('acg', 'Marble016', 2.6, 0), 'terrazzo': ('acg', 'Terrazzo012', 1.8, 0), 'travertine': ('acg', 'Travertine009', 2.4, 0),
    'grass': ('acg', 'Grass004', 2.6, 0), 'rug': ('acg', 'Carpet016', 0.9, 1), 'carpet': ('acg', 'Carpet012', 1.1, 0), 'weave': ('acg', 'Fabric061', 0.55, 1), 'boucle': ('acg', 'Fabric045', 0.6, 1), 'linen': ('acg', 'Fabric030', 0.6, 1),
}
SMALL = {'linen', 'carpet', 'boucle', 'weave', 'rug', 'leather'}  # (their tile is small: fewer pixels do)
BUSY = {'pavement', 'grass'}  # (all detail: they compress badly, and hide it well)


def fetch(k):
    src, i, _, _ = S[k]
    d = f'{RAW}/{k}/'
    os.makedirs(d, exist_ok=True)
    if src == 'ph':
        if os.path.exists(d + 'arm.jpg'): return
        f = json.loads(get(f'https://api.polyhaven.com/files/{i}'))
        for key, name in (('Diffuse', 'col'), ('nor_gl', 'nor'), ('arm', 'arm')): open(d + name + '.jpg', 'wb').write(get(f[key]['1k']['jpg']['url']))
    elif not os.path.exists(d + 'nor.jpg'):
        z = zipfile.ZipFile(io.BytesIO(get(f'https://ambientcg.com/get?file={i}_1K-JPG.zip')))
        for n in z.namelist():
            for end, name in (('_Color.jpg', 'col'), ('_NormalGL.jpg', 'nor'), ('_Roughness.jpg', 'rough')):
                if n.endswith(end): open(d + name + '.jpg', 'wb').write(z.read(n))


lin = lambda c: np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)
srgb = lambda l: np.where(l <= .0031308, l * 12.92, 1.055 * np.maximum(l, 1e-9) ** (1 / 2.4) - .055)


def make(k):
    src, _, metres, tint = S[k]
    d = f'{RAW}/{k}/'
    N = 512 if k in SMALL else 1024
    read = lambda n, mode='RGB', s=N: np.asarray(Image.open(d + n + '.jpg').convert(mode).resize((s, s), Image.LANCZOS), np.float64) / 255
    col = lin(read('col'))
    mean = col.reshape(-1, 3).mean(0)
    if tint:
        # only how much lighter or darker than its own average each point is
        l = col @ [.2126, .7152, .0722]
        col = np.repeat(np.clip(l / l.mean() * .5, 0, 1)[..., None], 3, 2)
    Image.fromarray((srgb(col) * 255 + .5).clip(0, 255).astype(np.uint8)).save(f'{OUT}/s-{k}-c.webp', quality=68 if k in BUSY else 80, method=6)
    Image.fromarray((read('nor') * 255).astype(np.uint8)).save(f'{OUT}/s-{k}-n.webp', quality=70 if k in BUSY else 82, method=6)
    rough = read('arm', s=N // 2)[..., 1] if src == 'ph' else read('rough', 'L', N // 2)
    Image.fromarray((rough * 255).clip(0, 255).astype(np.uint8)).save(f'{OUT}/s-{k}-r.webp', quality=80, method=6)
    return k, dict(metres=metres, mean=[round(float(x), 3) for x in mean], rough=round(float(rough.mean()), 3), tint=tint)


with cf.ThreadPoolExecutor(11) as ex: list(ex.map(fetch, S))
with cf.ProcessPoolExecutor(4) as ex: res = dict(ex.map(make, S))
json.dump(res, open(OUT + '/surfaces.json', 'w'), indent=1)
print(len(res), 'surfaces,', sum(os.path.getsize(f'{OUT}/{f}') for f in os.listdir(OUT) if f.startswith('s-')) // 1024, 'k')
