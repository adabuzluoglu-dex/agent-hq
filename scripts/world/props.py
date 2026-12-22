# The furniture, plants and small things of the 3D headquarters: Poly Haven's
# CC0 models made light enough for a browser (see README.md). Run surfaces.py
# into the same folder first.
#   python3 props.py <downloaded models> <stage folder> <out folder>
import hashlib, json, os, subprocess, sys
import numpy as np
from PIL import Image

RAW, STAGE, OUT = sys.argv[1:4]
os.makedirs(STAGE + '/lod', exist_ok=True); os.makedirs(OUT, exist_ok=True)
lin = lambda c: np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)
srgb = lambda l: np.where(l <= .0031308, l * 12.92, 1.055 * np.maximum(l, 1e-9) ** (1 / 2.4) - .055)

# our name: the model, triangles near / a few steps away, texture size, and what to take of it
M = {
    'armchair': ('modern_arm_chair_01', 5200, 1300, 768, {}),
    'lounge': ('mid_century_lounge_chair', 5000, 1300, 1024, {}),
    'coffee-table': ('modern_coffee_table_01', 1800, 500, 512, {}),
    'round-table': ('coffee_table_round_01', 2600, 700, 512, {}),
    'cabinet': ('modern_wooden_cabinet', 5200, 1100, 1024, {}),
    'cubes': ('wooden_display_shelves_01', 1500, 420, 512, {}),
    'steel-shelf': ('steel_frame_shelves_03', 3600, 900, 768, {}),
    'pendant': ('modern_ceiling_lamp_01', 1700, 420, 256, {}),
    'desk-lamp': ('desk_lamp_arm_01', 3600, 800, 512, {'dark': 1}),
    'ivy': ('potted_plant_01', 6500, 1900, 1024, {}),
    'arum': ('potted_plant_02', 7000, 2000, 1024, {}),
    'haworthia': ('potted_plant_04', 2600, 700, 512, {}),
    'pachira': ('pachira_aquatica_01', 5600, 1700, 1024, {'only': ('_bark_a', '_leaves_a')}),
    'calathea': ('calathea_orbifolia_01', 3200, 1000, 512, {'only': ('_a',)}),
    'anthurium': ('anthurium_botany_01', 5000, 1500, 1024, {'only': ('01_a',)}),
    'vase-a': ('ceramic_vase_01', 1100, 260, 256, {}),
    'vase-b': ('ceramic_vase_02', 1100, 260, 256, {}),
    'vase-c': ('ceramic_vase_03', 500, 140, 256, {}),
    'vase-d': ('ceramic_vase_04', 1200, 280, 256, {}),
    'bust': ('marble_bust_01', 5200, 1200, 512, {}),
    'whale': ('bronze_whale_statue', 3400, 800, 512, {}),
    'cat': ('concrete_cat_statue', 3200, 800, 512, {}),
    'chess': ('chess_set', 7600, 1500, 512, {}),
    'bowl': ('wooden_bowl_02', 1300, 320, 512, {}),
    'apple': ('food_apple_01', 620, 160, 256, {}),
    'lemon': ('lemon', 420, 120, 256, {}),
    'croissant': ('croissant', 1100, 260, 512, {}),
    'tea-set': ('tea_set_01', 5200, 1200, 512, {'only': ('teapot', 'cup_small', 'saucer', 'sugar', 'milk', 'creamer')}),
    'pens': ('stationery_supplies', 1500, 400, 512, {'only': ('pencilcup',)}),
    'notebook': ('binder_notebook', 1500, 320, 512, {'only': ('closed',)}),
    'clipboard': ('clipboard', 1200, 300, 512, {}),
    'camera': ('Camera_01', 5200, 1100, 512, {'only': ('Camera_01',), 'skip': ('strap',)}),
    'tool-chest': ('metal_tool_chest', 3600, 900, 512, {}),
    'vice': ('bench_vice_01', 2200, 600, 512, {}),
    'microscope': ('industrial_microscope', 5200, 1200, 512, {'skip': ('cable',)}),
    'chesterfield': ('sofa_02', 2728, 1000, 1024, {}),
    'dining-chair': ('dining_chair_02', 3600, 800, 512, {}),
    'side-table': ('side_table_01', 700, 240, 512, {}),
    'board': ('wooden_cutting_board', 600, 160, 256, {}),
    'tape': ('measuring_tape_01', 1100, 280, 256, {}),
    'frame': ('standing_picture_frame_01', 700, 240, 256, {'skipmat': ('glass', 'artwork')}),
}
CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}


def gltf(name):
    d = f'{RAW}/{name}/'; g = json.load(open(d + name + '.gltf')); bufs = [open(d + b['uri'], 'rb').read() for b in g['buffers']]
    def acc(i):
        a = g['accessors'][i]; v = g['bufferViews'][a['bufferView']]; t = CT[a['componentType']]; n = NC[a['type']]; off = v.get('byteOffset', 0) + a.get('byteOffset', 0); st = v.get('byteStride')
        if st and st != n * np.dtype(t).itemsize: return np.stack([np.frombuffer(bufs[v['buffer']], t, n, off + k * st) for k in range(a['count'])])
        return np.frombuffer(bufs[v['buffer']], t, a['count'] * n, off).reshape(a['count'], n)
    def mat(n):
        if 'matrix' in n: return np.array(n['matrix']).reshape(4, 4).T
        T, Q, S = n.get('translation', [0, 0, 0]), n.get('rotation', [0, 0, 0, 1]), n.get('scale', [1, 1, 1]); x, y, z, w = Q
        R = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
        m = np.eye(4); m[:3, :3] = R * np.array(S); m[:3, 3] = T; return m
    out = []
    def walk(i, P):
        n = g['nodes'][i]; W = P @ mat(n)
        if 'mesh' in n:
            for p in g['meshes'][n['mesh']]['primitives']: out.append((n.get('name', ''), W, p))
        for c in n.get('children', []): walk(c, W)
    for r in g['scenes'][g.get('scene', 0)]['nodes']: walk(r, np.eye(4))
    return d, g, acc, out


def leaves_fewer(X, N, UV, T, budget, seed=5):
    """a plant keeps its look with fewer leaves, each a little bigger"""
    if len(T) <= budget: return X, N, UV, T
    key = {}; w = np.empty(len(X), int)
    for i, p in enumerate(np.round(X, 5)): w[i] = key.setdefault(tuple(p), len(key))
    par = np.arange(len(key))
    def f(a):
        while par[a] != a: par[a] = par[par[a]]; a = par[a]
        return a
    for t in w[T]:
        a = f(t[0]); par[f(t[1])] = a; par[f(t[2])] = f(a)
    root = np.array([f(i) for i in range(len(key))])[w]; tr = root[T[:, 0]]; ids, cnt = np.unique(tr, return_counts=True); rng = np.random.default_rng(seed); order = rng.permutation(len(ids)); keep = []; n = 0
    for k in order:
        if n >= budget: break
        keep.append(ids[k]); n += cnt[k]
    share = n / len(T); keep = np.array(keep); m = np.isin(tr, keep); grow = min(1.75, share ** -.42); X = X.copy()
    for r in keep:
        v = root == r; c = X[v]; base = c[np.argmin(np.linalg.norm(c - [0, c[:, 1].min(), 0], axis=1))]; X[v] = base + (c - base) * grow
    return X, N, UV, T[m]


parts, jobs = [], []
mats = {}
for name, (src, near, mid, size, o) in M.items():
    d, g, acc, prims = gltf(src); by = {}
    for node, W, p in prims:
        mt = g['materials'][p['material']]; mn = mt.get('name', '')
        if 'only' in o and not any(k in node for k in o['only']): continue
        if 'skip' in o and any(k in node for k in o['skip']): continue
        if 'skipmat' in o and any(k in mn for k in o['skipmat']): continue
        X = acc(p['attributes']['POSITION']).astype(float); X = X @ W[:3, :3].T + W[:3, 3]; N = acc(p['attributes']['NORMAL']).astype(float) @ np.linalg.inv(W[:3, :3]); N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)
        UV = acc(p['attributes']['TEXCOORD_0']).astype(float) if 'TEXCOORD_0' in p['attributes'] else np.zeros((len(X), 2)); T = acc(p['indices']).reshape(-1, 3).astype(np.int64); by.setdefault(p['material'], []).append((X, N, UV, T))
    pos = np.concatenate([q[0] for l in by.values() for q in l]); lo, hi = pos.min(0), pos.max(0); cx, cz = (lo[0] + hi[0]) / 2, (lo[2] + hi[2]) / 2; ground = lo[1]; total = sum(len(q[3]) for l in by.values() for q in l)
    print(f'{name:13s} {total:7d} tris, {hi[0] - lo[0]:.2f} x {hi[1] - lo[1]:.2f} x {hi[2] - lo[2]:.2f} m, {len(by)} materials')
    for mi, lst in by.items():
        mt = g['materials'][mi]; X = np.concatenate([q[0] for q in lst]); N = np.concatenate([q[1] for q in lst]); UV = np.concatenate([q[2] for q in lst]); off = np.cumsum([0] + [len(q[0]) for q in lst[:-1]]); T = np.concatenate([q[3] + f for q, f in zip(lst, off)])
        X = X - [cx, ground, cz]; share = len(T) / total; leafy = mt.get('alphaMode') == 'MASK' or 'leaves' in mt.get('name', ''); fo = f'{name}_{mi}'
        if leafy: X, N, UV, T = leaves_fewer(X, N, UV, T, near * max(share, .6) * 2.2)
        X.astype(np.float32).tofile(f'{STAGE}/lod/{fo}.pos'); np.concatenate([N, UV], 1).astype(np.float32).tofile(f'{STAGE}/lod/{fo}.attr'); T.astype(np.uint32).tofile(f'{STAGE}/lod/{fo}.tri')
        b = max(40, near * max(share, .08)); jobs.append(dict(file=fo, lods=[(b, .015 if not leafy else .05), (max(20, mid * max(share, .08)), .06 if not leafy else .2)]))
        parts.append((name, fo, f'{name}-{mi}' if len(by) > 1 else name, X, N, UV)); key = parts[-1][2]
        pbr = mt.get('pbrMetallicRoughness', {}); img = lambda t: d + g['images'][g['textures'][t['index']]['source']]['uri'] if t else None
        cp, np_, ap = img(pbr.get('baseColorTexture')), img(mt.get('normalTexture')), img(pbr.get('metallicRoughnessTexture'))
        e = dict(mask=mt.get('alphaMode') == 'MASK'); s = size if share > .12 or leafy else min(size, 256)
        if cp:
            im = Image.open(cp); a = None
            if e['mask']:
                a = im.convert('RGBA').split()[3].resize((s, s), Image.LANCZOS)
            c = lin(np.asarray(im.convert('RGB').resize((s, s), Image.LANCZOS), float) / 255)
            if ap: c = c * (.45 + .55 * (np.asarray(Image.open(ap).convert('RGB').resize((s, s), Image.LANCZOS), float)[..., :1] / 255))
            if o.get('dark'): c = np.repeat((c @ [.2126, .7152, .0722])[..., None], 3, 2) * .16
            r = Image.fromarray((srgb(c) * 255 + .5).clip(0, 255).astype(np.uint8))
            if a is not None: r.putalpha(a)
            r.save(f'{OUT}/p-{key}-c.webp', quality=82, method=6, **({'exact': True} if a is not None else {})); e['c'] = 1
        if np_: Image.open(np_).convert('RGB').resize((min(s, 768),) * 2, Image.LANCZOS).save(f'{OUT}/p-{key}-n.webp', quality=80, method=6); e['n'] = 1
        if ap: Image.open(ap).convert('RGB').resize((s // 2,) * 2, Image.LANCZOS).save(f'{OUT}/p-{key}-r.webp', quality=78, method=6); e['r'] = 1
        if 'glass' in mt.get('name', '') or 'globe' in mt.get('name', '') or 'light' in mt.get('name', ''): e['lamp'] = mt['name'].split('_')[-1]
        mats[key] = e
json.dump(jobs, open(STAGE + '/lod/jobs.json', 'w'))
print(subprocess.run(['node', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'simplify.mjs'), STAGE], capture_output=True, text=True, check=True).stdout)
blob = bytearray(); meta = dict(v=1, props={}, mats=mats)
def put(a):
    while len(blob) % 4: blob.append(0)
    at = len(blob); blob.extend(a.tobytes()); return at
for name, fo, key, X, N, UV in parts:
    lods = [np.fromfile(f'{STAGE}/lod/{fo}.l{i}', np.uint32) for i in (1, 2)]; order = []; seen = np.zeros(len(X), bool)
    for l in reversed(lods):
        for i in l:
            if not seen[i]: seen[i] = True; order.append(i)
    order = np.array(order); at = np.full(len(X), -1); at[order] = np.arange(len(order)); X, N, UV = X[order], N[order], UV[order]; assert len(X) < 65536
    lo, hi = X.min(0), X.max(0); ulo, uhi = UV.min(0), UV.max(0)
    meta['props'].setdefault(name, []).append(dict(mat=key, n=len(X), lo=np.round(lo, 5).tolist(), hi=np.round(hi, 5).tolist(), ulo=np.round(ulo, 5).tolist(), uhi=np.round(uhi, 5).tolist(),
        pos=put(np.round((X - lo) / np.maximum(hi - lo, 1e-6) * 65535).astype(np.uint16)), nor=put(np.round(N * 127).astype(np.int8)), uv=put(np.round((UV - ulo) / np.maximum(uhi - ulo, 1e-6) * 65535).astype(np.uint16)), lod=[[put(at[l].astype(np.uint16)), len(l)] for l in lods]))
meta['bytes'] = len(blob); open(OUT + '/props.bin', 'wb').write(bytes(blob))
# (the browser keeps the pictures for good: a change anywhere gives them all a new address)
seal = hashlib.sha1()
for f in sorted(os.listdir(OUT)):
    if f.endswith(('.webp', '.bin')) or f == 'surfaces.json': seal.update(open(OUT + '/' + f, 'rb').read())
meta['v'] = seal.hexdigest()[:10]; json.dump(meta, open(OUT + '/props.json', 'w'), separators=(',', ':'))
print('bin', len(blob) // 1024, 'k, pictures', sum(os.path.getsize(OUT + '/' + f) for f in os.listdir(OUT) if f.startswith('p-')) // 1024, 'k')
