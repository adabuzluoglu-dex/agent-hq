# Textures of the people pack: colours that can be tinted (each colour region
# divided by its own average), folds as normal maps, the skin atlas and its masks.
from make_people import *

lin = lambda c: np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)
srgb = lambda l: np.where(l <= .0031308, l * 12.92, 1.055 * np.maximum(l, 1e-9) ** (1 / 2.4) - .055)
def load(p, size=None, mode='RGB'):
    im = Image.open(p).convert(mode)
    if size and im.size != size: im = im.resize(size, Image.LANCZOS)
    return np.asarray(im, np.float64) / 255
def out(a, name, q=86, **k):
    a = np.clip(a, 0, 1); im = Image.fromarray((a * 255 + .5).astype(np.uint8)); p = f'{STAGE}/tex/{name}.webp'
    im.save(p, quality=q, method=6, **k); return os.path.getsize(p)
def tex(folder, mat, key):
    t = mat.get(key)
    if not t: return None
    p = os.path.join(folder, os.path.basename(t)); return p if os.path.exists(p) else None
def crop(p, src, size, mode='RGB'):
    im = Image.open(p).convert(mode); w, h = im.size
    return np.asarray(im.crop((round(src[0] * w), round(src[1] * h), round(src[2] * w), round(src[3] * h))).resize(size, Image.LANCZOS), np.float64) / 255
def fill(mask, faces_uv, ids, S):
    """each texel's region, from the faces' outlines (grown a little, so the edges don't bleed)"""
    im = Image.new('L', S, 255); d = ImageDraw.Draw(im)
    for pts, r in zip(faces_uv, ids): d.polygon([(u * S[0], (1 - v) * S[1]) for u, v in pts], fill=int(r), outline=int(r))
    a = np.asarray(im).copy()
    for _ in range(6):
        e = a == 255
        if not e.any(): break
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            s = np.roll(a, (dy, dx), (0, 1)); k = (a == 255) & (s != 255); a[k] = s[k]
    return a

def outfit(name, layers, size=1024):
    S = (size, size); col = np.full((size, size, 3), .5); nrm = np.zeros((size, size, 3)); nrm[..., :2] = .5; nrm[..., 2] = 1; has = False
    for a, take, src, dst, plain in layers:
        c, o, mat, fo = asset(a); X = fit(c, BASE['v']) / 10; X = X - [0, 0, 0]; rg = region_of(os.path.basename(a), o, X)
        x0, y0, x1, y1 = [round(v * size) for v in dst]; w, h = x1 - x0, y1 - y0
        dif = lin(crop(tex(fo, mat, 'diffuseTexture'), src, (w, h)))
        ap = tex(fo, mat, 'aomapTexture'); ao = crop(ap, src, (w, h), 'L') if ap else np.ones((h, w))
        keep = [i for i in range(len(rg)) if rg[i] >= 0 and (take is None or rg[i] in take)]
        fuv = [remap(np.array([o['vt'][q[1]] for q in o['faces'][i]]), src, FULL) for i in keep]
        m = fill(None, fuv, [rg[i] for i in keep], (w, h)); lum = dif @ [.2126, .7152, .0722]; res = np.full((h, w, 3), .5)
        shade = .35 + .65 * ao ** 1.1
        for r in np.unique(m[m != 255]):
            k = m == r
            if r == 0: res[k] = dif[k] * .5 * shade[k][:, None]
            elif int(r) in plain: res[k] = (.5 * shade[k])[:, None]
            else:
                mean = np.median(lum[k]); d = np.clip(lum[k] / max(mean, 1e-4), 0, 2)
                if a.endswith(('male_casualsuit05', 'female_elegantsuit01')) and r == 1 and 'elegant' in a: d = np.clip(.62 + .5 * lum[k] / max(lum[k].mean(), 1e-4), 0, 1.8)
                if 'fisherman' in a: d = np.clip(d, .25, 1.6)
                res[k] = np.clip(d * .5 * shade[k], 0, 1)[:, None]
        k = m != 255; col[y0:y1, x0:x1][k] = res[k]
        np_ = tex(fo, mat, 'normalmapTexture')
        if np_: n = crop(np_, src, (w, h)); nrm[y0:y1, x0:x1][k] = n[k]; has = True
    a = out(srgb(col), f'{name}-c'); b = out(nrm, f'{name}-n', 88) if has else 0
    print(name, a // 1024, 'k', b // 1024, 'k'); return dict(c=a, n=b)

def one(name, a, size=512, rgn=None):
    c, o, mat, fo = asset(a); return outfit(name, [(a, None, FULL, FULL, ())], size)

def hair(name, a, size=1024):
    c, o, mat, fo = asset(a); p = tex(fo, mat, 'diffuseTexture'); im = load(p, (size, size), 'RGBA'); al = im[..., 3]; L = lin(im[..., :3]) @ [.2126, .7152, .0722]; L = np.sqrt(L)
    k = al > .5; mu, sd = L[k].mean(), L[k].std(); d = np.clip(1 + (L - mu) / max(sd, 1e-3) * .30, .28, 1.95)
    use = fill(None, [np.array([o['vt'][q[1]] for q in f]) % 1.0000001 for f in o['faces']], [1] * len(o['faces']), (size, size)) == 1
    al = al * use; d[~use] = 1; d[~k] = np.where(al[~k] > .02, d[~k], 1); rgba = np.dstack([srgb(d * .5)] * 3 + [al]); s = out(rgba, name, 82, alpha_quality=80, exact=True); print(name, s // 1024, 'k alpha' if al.min() < .9 else 'k'); return s

# ---------- the skin ----------
SKINSRC = {'f': 'skins01/skins/onlytheghosts_young_eurasian_female/young_eurasian_female_diffuse.png', 'm': 'makehuman_system_assets/skins/young_caucasian_male/young_lightskinned_male_diffuse.png'}
BEARDSRC = 'skins02/skins/jartur69_middleage_slavic_male_with_genitals_and_beard/Jartur_mid_old_Slavic_Male_with_Genitals_and_Beard_lsdif_lighter.png'
SCALPSRC = {'f': 'makehuman_system_assets/skins/young_african_female/young_darkskinned_female_diffuse.png', 'm': 'makehuman_system_assets/skins/young_african_male/young_darkskinned_male_diffuse.png'}
NRMSRC = 'skins02/skins/mindfront_skin_male_african_middleage/skin_male_african_middleage_NRM.png'
BROW = {'f': 'makehuman_system_assets/eyebrows/eyebrow010', 'm': 'makehuman_system_assets/eyebrows/eyebrow012'}

def mirror():
    v = np.round(BASE['v'][:13380], 4); key = {tuple(x): i for i, x in enumerate(v)}; m = np.full(NV, -1)
    for i, x in enumerate(v):
        j = key.get((round(-x[0], 4) + 0.0, x[1], x[2]))
        if j is None: j = int(np.argmin(((v - x * [-1, 1, 1]) ** 2).sum(1)))
        m[i] = j
    return m

def skin_atlas(g):
    z = np.load(f'{STAGE}/geo/{g}_skinuv.npz'); vi, ti, tri, X = z['vi'], z['ti'].copy(), z['tri'], z['X']; vt = BASE['vt']
    mir = mirror(); byset = {frozenset(c[0] for c in f): f for _, f in body_faces()}
    # islands of the texture
    par = list(range(len(vi)))
    def f(a):
        while par[a] != a: par[a] = par[par[a]]; a = par[a]
        return a
    first = {}
    for i, t in enumerate(ti):
        if t in first: par[f(i)] = f(first[t])
        else: first[t] = i
    for t in tri: par[f(t[1])] = f(t[0]); par[f(t[2])] = f(t[0])
    root = np.array([f(i) for i in range(len(vi))])
    # the right arm and hand use the left one's part (they are mirror images)
    tmap = {}
    for _, fc in body_faces():
        ms = frozenset(int(mir[c[0]]) for c in fc); o = byset.get(ms)
        if o is None: continue
        d = {c[0]: c[1] for c in o}
        for v, t in fc: tmap[(v, t)] = d[int(mir[v])]
    for r in np.unique(root):
        k = root == r
        if X[k][:, 0].max() < -.02:
            for i in np.where(k)[0]: ti[i] = tmap.get((int(vi[i]), int(ti[i])), ti[i])
    uv = vt[ti]; px = np.stack([uv[:, 0] * 2048, (1 - uv[:, 1]) * 2048], 1)
    boxes = []
    for r in np.unique(root):
        k = root == r; lo, hi = np.floor(px[k].min(0)) - 5, np.ceil(px[k].max(0)) + 5; dup = [b for b in boxes if np.abs(b['lo'] - lo).max() < 8 and np.abs(b['hi'] - hi).max() < 8]
        if dup: dup[0]['roots'].append(r); dup[0]['lo'] = np.minimum(dup[0]['lo'], lo); dup[0]['hi'] = np.maximum(dup[0]['hi'], hi)
        else: boxes.append(dict(lo=lo, hi=hi, roots=[r]))
    # pack them: the biggest first, in shelves
    for b in boxes: b['s'] = 1.0; b['w'], b['h'] = (b['hi'] - b['lo']).astype(int)
    boxes.sort(key=lambda b: -b['w'] * b['h']); print(g, 'islands', [(b['w'], b['h']) for b in boxes])
    best = None
    for Wd in range(1024, 2049, 32):
        free = [(0, 0, Wd, 4096)]; ok = True; put = []
        for b in boxes:
            cand = []
            for q in free:
                for rot in (0, 1):
                    w, h = (b['h'], b['w']) if rot else (b['w'], b['h'])
                    if w <= q[2] and h <= q[3]: cand.append((q[1] + h, q[0], q, rot, w, h))
            if not cand: ok = False; break
            _, _, q, rot, w, h = min(cand, key=lambda c: (c[0], c[1])); x, y = q[0], q[1]; put.append((x, y, rot))
            nf = []
            for r in free:
                if x >= r[0] + r[2] or x + w <= r[0] or y >= r[1] + r[3] or y + h <= r[1]: nf.append(r); continue
                if x > r[0]: nf.append((r[0], r[1], x - r[0], r[3]))
                if x + w < r[0] + r[2]: nf.append((x + w, r[1], r[0] + r[2] - x - w, r[3]))
                if y > r[1]: nf.append((r[0], r[1], r[2], y - r[1]))
                if y + h < r[1] + r[3]: nf.append((r[0], y + h, r[2], r[1] + r[3] - y - h))
            free = [a for a in nf if not any(a is not c and a[0] >= c[0] and a[1] >= c[1] and a[0] + a[2] <= c[0] + c[2] and a[1] + a[3] <= c[1] + c[3] for c in nf)]
        if ok:
            Hd = max(p[1] + (b['w'] if p[2] else b['h']) for p, b in zip(put, boxes)); score = max(Wd, Hd) ** 2 * .3 + Wd * Hd
            if best is None or score < best[0]: best = (score, Wd, Hd, put)
    _, Wd, Hd, put = best; Wd, Hd = (Wd + 7) // 8 * 8, (Hd + 7) // 8 * 8; print(g, 'atlas', Wd, Hd, f'{sum(b["w"] * b["h"] for b in boxes) / Wd / Hd:.0%} used')
    new = np.zeros_like(px)
    for b, (x, y, rot) in zip(boxes, put):
        k = np.isin(root, b['roots']); q = px[k] - b['lo']
        new[k] = (np.stack([b['h'] - q[:, 1], q[:, 0]], 1) if rot else q) + [x, y]
    def atlas(im, bg):
        im = np.asarray(im, np.float64); im = im if im.ndim == 3 else im[..., None]; A = np.zeros((Hd, Wd, im.shape[2])) + bg
        for b, (x, y, rot) in zip(boxes, put):
            x0, y0 = int(b['lo'][0]), int(b['lo'][1]); yy = np.clip(np.arange(y0, y0 + b['h']), 0, 2047); xx = np.clip(np.arange(x0, x0 + b['w']), 0, 2047); c = im[yy][:, xx]
            if rot: c = np.rot90(c, -1)
            A[y:y + c.shape[0], x:x + c.shape[1]] = c
        return A
    fuv = np.stack([new[:, 0] / Wd, 1 - new[:, 1] / Hd], 1)
    return dict(uv=fuv, px=new, atlas=atlas, size=(Wd, Hd), tri=tri, X=X, vi=vi)

def positions(A):
    """the 3D point under every texel of the head"""
    Wd, Hd = A['size']; P = np.full((Hd, Wd, 3), np.nan); px, X = A['px'], A['X']; head = W[A['vi'], BI['head']] > .3
    for t in A['tri']:
        if not head[t].all(): continue
        p = px[t]; x0, y0 = np.floor(p.min(0)).astype(int) - 1; x1, y1 = np.ceil(p.max(0)).astype(int) + 1; x0, y0 = max(x0, 0), max(y0, 0); x1, y1 = min(x1, Wd - 1), min(y1, Hd - 1)
        gx, gy = np.meshgrid(np.arange(x0, x1 + 1) + .5, np.arange(y0, y1 + 1) + .5); d = (p[1][1] - p[2][1]) * (p[0][0] - p[2][0]) + (p[2][0] - p[1][0]) * (p[0][1] - p[2][1])
        if abs(d) < 1e-9: continue
        a = ((p[1][1] - p[2][1]) * (gx - p[2][0]) + (p[2][0] - p[1][0]) * (gy - p[2][1])) / d; b = ((p[2][1] - p[0][1]) * (gx - p[2][0]) + (p[0][0] - p[2][0]) * (gy - p[2][1])) / d; c = 1 - a - b
        k = (a >= -.02) & (b >= -.02) & (c >= -.02); q = a[..., None] * X[t[0]] + b[..., None] * X[t[1]] + c[..., None] * X[t[2]]; P[y0:y1 + 1, x0:x1 + 1][k] = q[k]
    return P

def blur(a, r):
    im = Image.fromarray((np.clip(a, 0, 1) * 65535).astype(np.uint16).astype(np.int32)); return np.asarray(Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r)), np.float64) / 255

def skin_textures(g):
    A = skin_atlas(g); geo = dict(np.load(f'{STAGE}/geo/{g}_skin.npz')); geo['uv'] = A['uv'].astype(np.float32); np.savez(f'{STAGE}/geo/{g}_skin.npz', **geo)
    src = lin(load(MHX + SKINSRC[g], (2048, 2048))); P = positions(A); S = shapes(g); eye = S['P'][BI['eye_l']] / 10; nk = S['P'][BI['neck_01']] / 10
    x, y, z = P[..., 0], P[..., 1], P[..., 2]; face = np.isfinite(x)
    col = A['atlas'](src, np.median(src[1000:1400, 600:900].reshape(-1, 3), 0)); cheek = face & (np.abs(np.abs(x) - .045) < .015) & (np.abs(y - (eye[1] - .04)) < .015) & (z > eye[2] - .03)
    mean = np.median(col[cheek], 0); print(g, 'skin mean', (srgb(mean) * 255).round())
    det = np.clip(col / mean, 0, 2); lum = det @ [.2126, .7152, .0722]
    # keep the redness and tan of the source, but gently: any skin tone is multiplied by it
    det = det * .8 + lum[..., None] * .2
    Wd, Hd = A['size']; use = fill(None, [np.stack([A['px'][t][:, 0] / Wd, 1 - A['px'][t][:, 1] / Hd], 1) for t in A['tri']], [1] * len(A['tri']), (Wd, Hd)) == 1; det[~use] = 1
    s1 = out(srgb(det * .5), f'skin-{g}-c', 90)
    # masks: eyebrows, the beard's shadow, the shaved head's hair
    br = np.zeros(face.shape); c, o, mat, fo = asset(BROW[g]); BXx, _ = place(g, lambda V: fit(c, V), np.eye(len(ORDER))[np.full(len(c['verts']), BI['head'])]); bt = load(tex(fo, mat, 'diffuseTexture'), None, 'RGBA'); bh, bw = bt.shape[:2]
    near = face & (np.abs(y - (eye[1] + .018)) < .035) & (z > eye[2] - .045); yy, xx = np.where(near); pt = P[yy, xx]
    val = np.zeros(len(pt))
    for f in o['faces']:
        for t in ((0, 1, 2), (0, 2, 3)) if len(f) == 4 else ((0, 1, 2),):
            q = np.array([BXx[f[i][0]] for i in t]); u = np.array([o['vt'][f[i][1]] for i in t]); d = (q[1][1] - q[2][1]) * (q[0][0] - q[2][0]) + (q[2][0] - q[1][0]) * (q[0][1] - q[2][1])
            if abs(d) < 1e-12: continue
            a = ((q[1][1] - q[2][1]) * (pt[:, 0] - q[2][0]) + (q[2][0] - q[1][0]) * (pt[:, 1] - q[2][1])) / d; b = ((q[2][1] - q[0][1]) * (pt[:, 0] - q[2][0]) + (q[0][0] - q[2][0]) * (pt[:, 1] - q[2][1])) / d; e = 1 - a - b
            k = (a >= -.01) & (b >= -.01) & (e >= -.01) & (np.sign(pt[:, 0]) == np.sign(q[:, 0].mean()))
            if k.any():
                U = a[k, None] * u[0] + b[k, None] * u[1] + e[k, None] * u[2]; val[k] = np.maximum(val[k], bt[np.clip(((1 - U[:, 1]) * bh).astype(int), 0, bh - 1), np.clip((U[:, 0] * bw).astype(int), 0, bw - 1), 3])
    br[yy, xx] = val
    beard = A['atlas'](lin(load(MHX + BEARDSRC, (2048, 2048))), .5); bl = beard @ [.2126, .7152, .0722]; base = np.median(bl[cheek]); st = np.clip((base * .97 - bl) / base * 2.1, 0, 1)
    my = eye[1] - .072; region = np.clip((my + .028 - y) / .012, 0, 1) * np.clip((y - (nk[1] - .01)) / .03, 0, 1) * np.clip((z - (nk[2] - .0)) / .025, 0, 1)
    side = np.clip((np.abs(x) - .052) / .008, 0, 1) * np.clip((eye[1] - .012 - y) / .02, 0, 1) * np.clip((z - nk[2] - .005) / .02, 0, 1) * np.clip((y - (nk[1] - .01)) / .03, 0, 1)
    region = np.nan_to_num(np.maximum(region, side)); lips = np.nan_to_num(np.clip((det[..., 0] / np.maximum(det[..., 1], 1e-3) - 1.32) / .12, 0, 1)); st = st * region * (1 - lips)
    sc = A['atlas'](lin(load(MHX + SCALPSRC[g], (2048, 2048))), .5); sl = sc @ [.2126, .7152, .0722]; sb = np.median(sl[cheek]); hr = np.clip((sb * .72 - sl) / sb * 1.75, 0, 1); hr = hr * np.nan_to_num(np.clip((y - (eye[1] - .035)) / .02, 0, 1) * np.clip(((eye[2] - .012 - z) + (y - eye[1] - .045) * 1.0) / .02, 0, 1))
    hr[~face] = 0; hr[~use] = 0; st[~use] = 0; br[~near] = 0; m = np.dstack([br, np.where(face, st, 0), hr]); s2 = out(m, f'skin-{g}-m', 84)
    n = load(MHX + NRMSRC, (2048, 2048)); n = A['atlas'](n, [.5, .5, 1]); low = np.dstack([blur(n[..., i], 7) for i in range(3)]); n2 = n.copy(); n2[..., :2] = .5 + (n[..., :2] - low[..., :2]) * 1.25 + (low[..., :2] - .5) * (.3 if g == 'm' else .08); n2[..., 2] = 1; n2[~use] = [.5, .5, 1]; s3 = out(n2, f'skin-{g}-n', 84)
    print(f'skin-{g}', s1 // 1024, 'k', s2 // 1024, 'k', s3 // 1024, 'k'); return A['size']

def eye_texture():
    # one eyeball (both use it): the iris grey, to be tinted (its place in the alpha), the white as it is
    d = MHX + 'makehuman_system_assets/eyes/materials/'; im = Image.open(d + 'grey_eye.png').convert('RGB'); w = im.size[0]; cx, cy, r = .2985 * w, (1 - .2945) * w, .27 * w
    c = np.asarray(im.crop((round(cx - r), round(cy - r), round(cx + r), round(cy + r))).resize((512, 512), Image.LANCZOS), np.float64) / 255
    yy, xx = np.mgrid[0:512, 0:512]; q = np.hypot(xx - 255.5, yy - 255.5) / 256; ri = .115 / .27; iris = np.clip((ri * 1.0 - q) / .018, 0, 1); gl = lin(c) @ [.2126, .7152, .0722]
    k = (q < ri * .85) & (q > ri * .4); d2 = np.clip(gl / gl[k].mean(), 0, 2.2); ring = 1 - .75 * np.clip((q / ri - .80) / .2, 0, 1) ** 1.5; pupil = np.clip((q - ri * .34) / .02, 0, 1)
    white = np.clip(lin(c) * 1.3, 0, .82); white = white * (1 - .45 * np.clip((q - .62) / .38, 0, 1))[..., None]; res = white * (1 - iris[..., None]) + (d2 * .45 * ring * pupil)[..., None] * iris[..., None]
    left = np.dstack([srgb(res), iris]); right = np.ones((512, 128, 4)); right[:, :64, :3] = [.66, .62, .55]; right[:, 64:, :3] = [.5, .24, .24]; right[..., 3] = 0
    s = out(np.concatenate([left, right], 1), 'eye', 92, exact=True, alpha_quality=95); print('eye', s // 1024, 'k'); return s

def textures(stage):
    done = {}
    for g in FIGS:
        for o_, (layers, sh) in OUTFITS[g].items():
            n = {'jacket': 'jacket', 'work': 'work'}.get(o_, f'{g}-{o_}')
            if n in done or (n in ('jacket', 'work') and g == 'f' and 'm' in WHAT): continue
            if n in ('jacket', 'work') and FIGS == ['f']: continue
            done[n] = outfit(n, layers)
        skin_textures(g)
    if 'm' in FIGS:
        for s, a in SHOES.items(): one(s, a, 512)
        eye_texture()
    if 'f' in FIGS:
        for h, a in HAIR.items(): hair('hair-' + h, a)
        for k, a in (('beard', EXTRA['beard']),): hair(k, a, 512)
        c, o, mat, fo = asset(EXTRA['lashes']); im = load(tex(fo, mat, 'diffuseTexture'), (512, 512), 'RGBA'); im[..., :3] = .05; print('lashes', out(im, 'lashes', 80, exact=True) // 1024)
