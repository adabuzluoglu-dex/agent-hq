# Packs the staged parts: people.json (what is where) and people.bin (the numbers, small integers).
#   python3 pack.py <stage> <out folder>
import sys, os, json, subprocess, gzip
import numpy as np
from PIL import Image
STAGE, OUT = sys.argv[1], sys.argv[2]; os.makedirs(STAGE + '/lod', exist_ok=True); os.makedirs(OUT, exist_ok=True)
geo = {g: json.load(open(f'{STAGE}/geo-{g}.json')) for g in 'mf'}
parts = {**geo['m']['parts'], **geo['f']['parts']}
Z = {n: dict(np.load(f'{STAGE}/geo/{n.replace("/", "_")}.npz')) for n in parts}
def normals(X, tris, weld):
    n = np.cross(X[tris[:, 1]] - X[tris[:, 0]], X[tris[:, 2]] - X[tris[:, 0]]); N = np.zeros((weld.max() + 1, 3))
    for k in range(3): np.add.at(N, weld[tris[:, k]], n)
    N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12); return N[weld]
def budget(n, t):
    k = n.split('/')[1]
    if k == 'skin': return [(t, .0), (5200, .02), (1300, .06)]
    if k == 'eyes': return [(1500, .02), (300, .1), (40, .5)]
    if k == 'cornea': return [(260, .05)]
    if k in ('round', 'square'): return [(min(t, 1700), .02), (420, .1), (90, .4)]
    if k == 'lashes': return [(t, 0)]
    if k == 'beard': return [(t, 0), (500, .05), (160, .2)]
    if k in ('dress', 'sneakers', 'boots', 'flats'): return [(min(t, 1500), .02), (520, .06), (150, .2)]
    if k.startswith('hair'): return [(t, 0), (min(t * .55, 1900), .04), (430, .15)]
    return [(min(t, 9000), .008), (2600, .03), (760, .1)]
jobs = []
for n, z in Z.items():
    f = n.replace('/', '_'); N = normals(z['X'], z['tri'].astype(int), z['weld'].astype(int)); z['N'] = N
    z['X'].astype(np.float32).tofile(f'{STAGE}/lod/{f}.pos'); np.concatenate([N, z['uv']], 1).astype(np.float32).tofile(f'{STAGE}/lod/{f}.attr'); z['tri'].astype(np.uint32).tofile(f'{STAGE}/lod/{f}.tri')
    jobs.append(dict(file=f, lods=budget(n, len(z['tri']))))
json.dump(jobs, open(STAGE + '/lod/jobs.json', 'w'))
print(subprocess.run(['node', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'lod.mjs'), STAGE], capture_output=True, text=True, check=True).stdout)
# the average colour under each vertex, for the farthest version (drawn without textures)
_tex = {}
def sample(tex, uv):
    for s in ('-c', ''):
        p = f'{STAGE}/tex/{tex}{s}.webp'
        if os.path.exists(p):
            if p not in _tex: im = Image.open(p).convert('RGB'); _tex[p] = np.asarray(im.resize((max(8, im.size[0] // 16), max(8, im.size[1] // 16)), Image.BOX))
            a = _tex[p]; h, w = a.shape[:2]; return a[np.clip(((1 - uv[:, 1]) % 1.0001 * h).astype(int), 0, h - 1), np.clip((uv[:, 0] % 1.0001 * w).astype(int), 0, w - 1)]
    return np.full((len(uv), 3), 188, np.uint8)
blob = bytearray(); meta = dict(v=1, bones=geo['m']['bones'], parents=geo['m']['parents'], figures={}, shoes=geo['m']['shoes'], parts={})
for g in 'mf':
    f = geo[g]['figures'][g]; r = lambda a: np.round(np.array(a), 5).tolist()
    meta['figures'][g] = dict(joints=r(f['joints']), morph={k: r(v) for k, v in f['morph'].items()}, eyes={k: {e: r(q) for e, q in v.items()} for k, v in f['eyes'].items()})
def put(a):
    while len(blob) % 4: blob.append(0)
    at = len(blob); blob.extend(a.tobytes()); return at
for n, z in Z.items():
    f = n.replace('/', '_'); lods = [np.fromfile(f'{STAGE}/lod/{f}.l{i + 1}', np.uint32) for i in range(len(next(j for j in jobs if j['file'] == f)['lods']))]
    used = np.zeros(len(z['X']), bool)
    # vertices in the order of the simplest version first; the ones no version uses are dropped
    order = []; seen = np.zeros(len(z['X']), bool)
    for l in reversed(lods):
        for i in l:
            if not seen[i]: seen[i] = True; order.append(i)
    order = np.array(order); at = np.full(len(z['X']), -1); at[order] = np.arange(len(order))
    X = z['X'][order]; lo, hi = X.min(0), X.max(0); q = np.round((X - lo) / np.maximum(hi - lo, 1e-6) * 65535).astype(np.uint16)
    uv = z['uv'][order]; ulo, uhi = uv.min(0), uv.max(0); uq = np.round((uv - ulo) / np.maximum(uhi - ulo, 1e-6) * 65535).astype(np.uint16)
    w = z['w'][order]; wq = np.floor(w * 255 + .5).astype(int); wq[:, 0] += 255 - wq.sum(1); weld = np.unique(z['weld'][order], return_inverse=True)[1]
    m = dict(n=len(order), lo=np.round(lo, 5).tolist(), hi=np.round(hi, 5).tolist(), ulo=np.round(ulo, 5).tolist(), uhi=np.round(uhi, 5).tolist(), pos=put(q), uv=put(uq), si=put(z['idx'][order].astype(np.uint8)), sw=put(wq.astype(np.uint8)), weld=put(weld.astype(np.uint16)), avg=put(sample(parts[n].get('tex', ''), uv).astype(np.uint8)), lod=[[put(at[l].astype(np.uint16)), len(l)] for l in lods], tex=parts[n].get('tex', ''), morph={})
    if z['rg'].max() > 0: m['rg'] = put(z['rg'][order].astype(np.uint8))
    for k in parts[n]['morphs']:
        d = z['m_' + k][order]; hit = np.where(np.abs(d).max(1) > 5e-5)[0]
        if not len(hit): continue
        s = float(np.abs(d).max()); a = np.round(d[hit] / s * 32767).astype(np.int16)
        # (only the vertices a shape moves)
        if len(hit) < len(order) * .8: m['morph'][k] = dict(s=round(s, 6), n=len(hit), at=put(hit.astype(np.uint16)), d=put(a))
        else: a = np.round(d / s * 32767).astype(np.int16); m['morph'][k] = dict(s=round(s, 6), n=len(order), d=put(a))
    if 'ground' in parts[n]: m['ground'] = round(parts[n]['ground'], 5)
    meta['parts'][n] = m; z['order'] = order
for g in 'mf':
    h = np.load(f'{STAGE}/geo/{g}_hidden.npz'); o = Z[f'{g}/skin']['order']; keys = list(h.keys())
    # a bit per outfit: the skin it covers
    bits = np.zeros(len(o), np.uint8)
    for i, k in enumerate(keys): bits |= (h[k][o].astype(np.uint8) << i).astype(np.uint8)
    meta['parts'][f'{g}/skin']['hide'] = dict(at=put(bits), outfits=keys)
meta['bytes'] = len(blob)
open(OUT + '/people.bin', 'wb').write(bytes(blob)); json.dump(meta, open(OUT + '/people.json', 'w'), separators=(',', ':'))
print('bin', len(blob) // 1024, 'k; gzip', len(gzip.compress(bytes(blob), 9)) // 1024, 'k; json', os.path.getsize(OUT + '/people.json') // 1024, 'k')
for f in os.listdir(STAGE + '/tex'): open(f'{OUT}/{f}', 'wb').write(open(f'{STAGE}/tex/{f}', 'rb').read())
