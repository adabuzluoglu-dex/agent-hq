# Agent HQ's people: turns the CC0 MakeHuman / MPFB data into the parts the 3D
# view uses. Two figures; six outfits each; hair, shoes, glasses, a beard;
# one skin atlas per figure. Everything rests in a relaxed standing pose.
#   python3 make_people.py <stage folder> [geo] [tex] [m] [f]
import sys
from figs import *
from PIL import Image, ImageDraw, ImageFilter

STAGE = sys.argv[1]; WHAT = set(sys.argv[2:]) or {'geo', 'tex'}
FIGS = [g for g in 'mf' if g in WHAT] or ['m', 'f']
os.makedirs(STAGE + '/tex', exist_ok=True); os.makedirs(STAGE + '/geo', exist_ok=True)
SYS = 'makehuman_system_assets/clothes/'
FULL = (0, 0, 1, 1)

# ---------- shapes ----------
def D(*spec):
    out = np.zeros((NV, 3))
    for n, w in spec: out += TARGETS(n) * w
    return out

HEADMASK = np.clip(W[:, BI['head']] * 1.15 - .1, 0, 1)
SHAPES = {}
def shapes(g):
    if g in SHAPES: return SHAPES[g]
    full = {'f': 'female', 'm': 'male'}[g]
    U = lambda m, w, a='young': f'macrodetails/universal-{full}-{a}-{m}-{w}'
    avg = U('averagemuscle', 'averageweight')
    base = figure(g, prop=.25 if g == 'm' else .45, extra={'head/head-scale-vert-incr': .15, 'head/head-scale-horiz-incr': .12, 'head/head-scale-depth-incr': .12} if g == 'm' else {'head/head-scale-vert-incr': .05})
    body = {
        'thin': D((U('averagemuscle', 'minweight'), .75), (avg, -.75)),
        'heavy': D((U('averagemuscle', 'maxweight'), .62), (U('maxmuscle', 'averageweight'), .3 if g == 'm' else .1), (avg, -.92 if g == 'm' else -.72)),
    }
    race = lambda r, a='young': f'macrodetails/{r}-{full}-{a}'
    mix = [(race('caucasian'), -.5), (race('asian'), -.25), (race('african'), -.25)]
    lr = lambda n, w: [(f'cheek/{s}-{n}' if n.startswith('cheek') else f'eyes/{s}-{n}', w) for s in 'lr']
    face = {
        'asian': D((race('asian'), 1), *mix),
        'african': D((race('african'), 1), *mix),
        'old': D((U('averagemuscle', 'averageweight', 'old'), .7), (avg, -.7), (race('caucasian', 'old'), .35), (race('asian', 'old'), .18), (race('african', 'old'), .17), (race('caucasian'), -.35), (race('asian'), -.18), (race('african'), -.17), ('head/head-age-incr', .25)),
        'jawP': D(('chin/chin-width-incr', .75), ('head/head-square', .35), ('chin/chin-bones-incr', .5), ('chin/chin-height-incr', .15)),
        'jawN': D(('chin/chin-width-decr', .7), ('chin/chin-triangle', .35), ('head/head-oval', .3), ('chin/chin-bones-decr', .25)),
        'nose': D(('nose/nose-scale-horiz-incr', .5), ('nose/nose-scale-horiz-decr', -.5), ('nose/nose-scale-vert-incr', .3), ('nose/nose-scale-vert-decr', -.3), ('nose/nose-volume-incr', .35), ('nose/nose-volume-decr', -.35), ('nose/nose-hump-incr', .2)),
        'lips': D(('mouth/mouth-upperlip-volume-incr', .5), ('mouth/mouth-upperlip-volume-decr', -.4), ('mouth/mouth-lowerlip-volume-incr', .5), ('mouth/mouth-lowerlip-volume-decr', -.4), ('mouth/mouth-scale-vert-incr', .3), ('mouth/mouth-scale-vert-decr', -.3)),
        'cheeks': D(*lr('cheek-bones-incr', .6), *lr('cheek-bones-decr', -.5), *lr('cheek-volume-decr', .25)),
        'eyes': D(*lr('eye-scale-incr', .45), *lr('eye-scale-decr', -.45), *lr('eye-height2-incr', .25)),
        'long': D(('head/head-scale-vert-incr', .5), ('head/head-scale-vert-decr', -.3), ('head/head-round', -.4), ('chin/chin-height-incr', .4)),
    }
    # only the head changes: how the whole body moved in those shapes (its height) is taken off first
    edge = (HEADMASK[:13380] > .3) & (HEADMASK[:13380] < .7)
    for k in face: face[k] = (face[k] - face[k][:13380][edge].mean(0)) * HEADMASK[:, None]
    # expressions (on the head only; the face units are for the young adult)
    expr = {
        'blink': D(('eyeBlinkLeft', 1), ('eyeBlinkRight', 1)),
        'jaw': D(('jawOpen', .8)),
        'smile': D(('mouthSmileLeft', .75), ('mouthSmileRight', .75), ('cheekSquintLeft', .5), ('cheekSquintRight', .5)),
        'round': D(('mouthPucker', .45), ('mouthFunnel', .55)),
        'brow': D(('browInnerUp', .8), ('browOuterUpLeft', .7), ('browOuterUpRight', .7)),
    }
    J, T = joints(base); R = pose_matrices(J, T); P = rest(J, R)
    def posed(V):
        j, t = joints(V); r = pose_matrices(j, t); return j, t, r, rest(j, r)
    SHAPES[g] = dict(base=base, body=body, face=face, expr=expr, J=J, R=R, P=P, bodyJ={k: posed(base + d) for k, d in body.items()})
    return SHAPES[g]

def place(g, fitter, WT):
    """a piece in the resting pose, and how each shape moves it (metres)"""
    S = shapes(g); X = skin(fitter(S['base']), WT, S['J'], S['P'], S['R']) / 10
    out = {}
    for k, d in S['body'].items():
        j, t, r, p = S['bodyJ'][k]; out[k] = skin(fitter(S['base'] + d), WT, j, p, r) / 10 - X
    for k, d in {**S['face'], **S['expr']}.items(): out[k] = skin(fitter(S['base'] + d), WT, S['J'], S['P'], S['R']) / 10 - X
    return X, out

# ---------- meshes ----------
def roots(faces, col):
    par = {}
    def f(a):
        par.setdefault(a, a)
        while par[a] != a: par[a] = par[par[a]]; a = par[a]
        return a
    for fc in faces:
        r = f(fc[0][col])
        for c in fc[1:]: par[f(c[col])] = r
    return f

def tri_faces(faces):
    return [(f[0], f[k], f[k + 1]) for f in faces for k in range(1, len(f) - 1)]

def split(faces, region):
    """vertices split where the texture or the colour region is: corners -> ids"""
    key, vi, ti, rg, tri = {}, [], [], [], []
    for f, r in zip(faces, region):
        ids = []
        for v, t in f:
            k = (v, t, r)
            if k not in key: key[k] = len(vi); vi.append(v); ti.append(t); rg.append(r)
            ids.append(key[k])
        for k in range(1, len(ids) - 1):
            if len({ids[0], ids[k], ids[k + 1]}) == 3: tri.append((ids[0], ids[k], ids[k + 1]))
    return np.array(vi), np.array(ti), np.array(rg, np.uint8), np.array(tri, np.uint32)

def normals(X, tris):
    n = np.cross(X[tris[:, 1]] - X[tris[:, 0]], X[tris[:, 2]] - X[tris[:, 0]])
    N = np.zeros_like(X)
    for k in range(3): np.add.at(N, tris[:, k], n)
    return N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)

def covered(P, N, X, tris, out=.045, back=.012, also=None):
    """which points (with their normals) lie under a surface: it is just outside them, or they poke through it"""
    a, b, c = X[tris[:, 0]].astype(np.float32), X[tris[:, 1]].astype(np.float32), X[tris[:, 2]].astype(np.float32)
    e1, e2 = b - a, c - a; res = np.zeros(len(P), bool); P = P.astype(np.float32); N = N.astype(np.float32)
    lo, hi = np.minimum(np.minimum(a, b), c) - out, np.maximum(np.maximum(a, b), c) + out
    for i in range(len(P)):
        near = np.where(((lo <= P[i]) & (hi >= P[i])).all(1))[0]
        if not len(near): continue
        o = P[i] - N[i] * back; d = N[i]
        p = np.cross(d, e2[near]); det = (e1[near] * p).sum(1); ok = np.abs(det) > 1e-12; inv = np.where(ok, 1 / np.where(ok, det, 1), 0)
        s = o - a[near]; u = (s * p).sum(1) * inv; q = np.cross(s, e1[near]); v = (d * q).sum(1) * inv; t = (e2[near] * q).sum(1) * inv
        res[i] = bool((ok & (u >= -.02) & (v >= -.02) & (u + v <= 1.04) & (t > 0) & (t < out + back)).any())
    return res

def grow(mask, faces, rounds=1):
    """only what is covered all round stays covered (so no edge shows)"""
    m = mask.copy()
    for _ in range(rounds):
        k = m.copy()
        for f in faces:
            ids = [c[0] for c in f]
            if not m[ids].all(): k[ids] = False
        m = k
    return m

# ---------- the pieces ----------
def by_comp(o, X):
    f = roots(o['faces'], 0); r = [f(fc[0][0]) for fc in o['faces']]
    info = {}
    for i, k in enumerate(r): info.setdefault(k, []).append(i)
    return r, info

def islands(o):
    """for each face, the box its piece of the picture takes (u0, v0, u1, v1)"""
    f = roots(o['faces'], 1); r = [f(fc[0][1]) for fc in o['faces']]; box = {}
    for fc, k in zip(o['faces'], r):
        for c in fc:
            u, v = o['vt'][c[1]]; b = box.setdefault(k, [9, 9, -9, -9]); b[0] = min(b[0], u); b[1] = min(b[1], v); b[2] = max(b[2], u); b[3] = max(b[3], v)
    return [box[k] for k in r]

def region_of(name, o, X):
    """the colour each face takes: 0 its own, 1 the top's, 2 the trousers', 3 the shoes' (-1: left out)"""
    r, info = by_comp(o, X); out = np.zeros(len(r), int)
    big = {k: (len(v), X[[c[0] for i in v for c in o['faces'][i]]][:, 1]) for k, v in info.items()}
    cen = np.array([np.mean([o['vt'][c[1]] for c in f], 0) for f in o['faces']]); isl = islands(o) if name == 'male_elegantsuit01' else None
    for i, k in enumerate(r):
        n, y = big[k]; u, v = cen[i][0], 1 - cen[i][1]
        if name == 'male_casualsuit05': out[i] = 2 if y.min() < -.5 else (0 if n == 308 else 1)
        elif name == 'male_elegantsuit01': out[i] = 2 if y.min() < -.5 else (0 if isl[i][0] > .32 and isl[i][2] < .5 and isl[i][1] > .53 and (isl[i][1] > .8 or isl[i][2] - isl[i][0] < .05) else 1)
        elif name == 'male_casualsuit01': out[i] = 2 if .345 < u < .712 else 1
        elif name in ('toigo_fisherman_sweater',): out[i] = 1
        elif name == 'male_casualsuit06': out[i] = 2 if y.min() < -.5 else 1
        elif name == 'male_worksuit01': out[i] = 1 if n == 1048 else (0 if n == 1 or n == 44 else 2)
        elif name == 'female_casualsuit01': out[i] = 2 if y.min() < -.5 else 1
        elif name == 'female_elegantsuit01': out[i] = 2 if n == 364 else 1
        elif name == 'toigo_female_suit_2': out[i] = 2 if n == 2008 else (-1 if n == 616 else (0 if n in (696, 72) else 1))
        elif name.startswith('shoes0'): out[i] = 3 if n > 200 else 0
        elif 'boots' in name or 'flats' in name: out[i] = 3
    return out

SW, CS, FC = 'shirts01/clothes/toigo_fisherman_sweater', SYS + 'male_casualsuit06', SYS + 'female_casualsuit01'
JEANS_M, JEANS_F = (0, .43, .765, 1), (0, .43, .765, 1)
# outfit: layers of (asset, the regions taken, its part of the texture, where that goes in ours, plain regions)
OUTFITS = {
    'm': {
        'jacket': ([(SYS + 'male_casualsuit05', None, FULL, FULL, ())], 'dress'),
        'suit': ([(SYS + 'male_elegantsuit01', None, FULL, FULL, ())], 'dress'),
        'shirt': ([(SYS + 'male_casualsuit01', None, FULL, FULL, ())], 'dress'),
        'knit': ([(SW, None, FULL, (0, 0, 1, .56), ()), (CS, {2}, JEANS_M, (0, .56, 1, 1), ())], 'dress'),
        'tee': ([(CS, None, FULL, FULL, (1,))], 'sneakers'),
        'work': ([(SYS + 'male_worksuit01', None, FULL, FULL, (1,))], 'sneakers'),
    },
    'f': {
        'jacket': ([(SYS + 'male_casualsuit05', None, FULL, FULL, ())], 'boots'),
        'suit': ([('suits01/clothes/toigo_female_suit_2', None, FULL, FULL, ())], 'boots'),
        'shirt': ([(SYS + 'female_elegantsuit01', {1}, FULL, (0, 0, 1, .56), ()), (FC, {2}, JEANS_F, (0, .56, 1, 1), ())], 'boots'),
        'knit': ([(SW, None, FULL, (0, 0, 1, .56), ()), (FC, {2}, JEANS_F, (0, .56, 1, 1), ())], 'boots'),
        'tee': ([(FC, None, FULL, FULL, (1,))], 'sneakers'),
        'skirt': ([(SYS + 'female_elegantsuit01', None, FULL, FULL, ())], 'flats'),
        'work': ([(SYS + 'male_worksuit01', None, FULL, FULL, (1,))], 'sneakers'),
    },
}
SHOES = {'dress': SYS + 'shoes01', 'sneakers': SYS + 'shoes05', 'boots': 'shoes01/clothes/toigo_ankle_boots_female', 'flats': 'shoes01/clothes/toigo_ballet_flats'}
SHOE_USE = {'m': ('dress', 'sneakers'), 'f': ('boots', 'sneakers', 'flats')}
S_, H_ = 'makehuman_system_assets/hair/', 'hair01/hair/'
HAIR = {'short': S_ + 'short02', 'side': S_ + 'short03', 'slick': S_ + 'short04', 'crop': H_ + 'culturalibre_hair_02', 'bob': H_ + 'toigo_blunt_bob', 'bangs': H_ + 'toigo_blunt_bob_with_bangs', 'long': S_ + 'long01', 'waves': H_ + 'culturalibre_hair_01', 'bun': H_ + 'rehmanpolanski_hair_bun_brown', 'ponytail': S_ + 'ponytail01'}
EXTRA = {'lashes': 'makehuman_system_assets/eyelashes/eyelashes01', 'round': 'glasses01/clothes/toigo_round_glasses_leopard', 'square': 'glasses01/clothes/spamrakuen_tbm_glasses_frames_01', 'beard': 'bodyparts05/clothes/grinsegold_beard_sigmund_wip'}

_assets = {}
def asset(p):
    if p not in _assets: _assets[p] = find_asset(MHX + p)
    return _assets[p]

def remap(uv, src, dst):
    """texture coordinates (v up) from a part of the source to a part of ours (boxes: left, top, right, bottom)"""
    u, v = uv[:, 0], 1 - uv[:, 1]
    u = (u - src[0]) / (src[2] - src[0]) * (dst[2] - dst[0]) + dst[0]; v = (v - src[1]) / (src[3] - src[1]) * (dst[3] - dst[1]) + dst[1]
    return np.stack([u, 1 - v], 1)

PARTS = {}
def save(name, X, WT, uv, rg, weld, tri, morphs, **meta):
    idx = np.argsort(-WT, 1)[:, :4]; w = np.take_along_axis(WT, idx, 1); w /= np.maximum(w.sum(1, keepdims=True), 1e-9)
    used = {k: v for k, v in morphs.items() if np.abs(v).max() > (2.2e-3 if '/hair' in name else 1e-4)} if morphs else {}
    np.savez(f'{STAGE}/geo/{name.replace("/", "_")}.npz', X=X.astype(np.float32), idx=idx.astype(np.uint8), w=w.astype(np.float32), uv=uv.astype(np.float32), rg=rg, weld=weld.astype(np.uint32), tri=tri, **{'m_' + k: v.astype(np.float32) for k, v in used.items()})
    PARTS[name] = dict(verts=len(X), tris=len(tri), morphs=list(used), **meta); print(f'{name:16s} {len(X):6d} verts {len(tri):6d} tris', ' '.join(used))

BODYM, FACEM, EXPRM = ('thin', 'heavy'), ('asian', 'african', 'old', 'jawP', 'jawN', 'nose', 'lips', 'cheeks', 'eyes', 'long'), ('blink', 'jaw', 'smile', 'round', 'brow')

def body_faces(): return [(i, f) for i, (f, g) in enumerate(zip(BASE['faces'], BASE['fgroup'])) if g == 'body']

def geometry():
    skel = {}
    for g in FIGS:
        S = shapes(g); P = S['P'] / 10
        jm = {k: (S['bodyJ'][k][3] / 10 - P) for k in S['body']}
        eyes = {}
        for k, d in S['face'].items(): eyes[k] = {e: (d[GROUPS[f'helper-{e}-eye']].mean(0) / 10).tolist() for e in 'lr'}
        skel[g] = dict(joints=P.tolist(), morph={k: v.tolist() for k, v in jm.items()}, eyes=eyes)
        BX, BM = place(g, lambda V: V, W); bf = [f for _, f in body_faces()]; btri = np.array([[c[0] for c in t] for t in tri_faces(bf)]); BN = normals(BX, btri)
        neck = P[BI['neck_01']][1]; hidden = {}
        # shoes first (their soles are the floor)
        shoe = {}
        for s in SHOE_USE[g]:
            c, o, mat, fo = asset(SHOES[s]); WT = fit_weights(c, W); X, M = place(g, lambda V: fit(c, V), WT); rg = region_of(os.path.basename(SHOES[s]), o, X); shoe[s] = (c, o, X, M, WT, rg)
        for out, (layers, sh) in OUTFITS[g].items():
            pieces = []
            for a, take, src, dst, plain in layers:
                c, o, mat, fo = asset(a); WT = fit_weights(c, W); X, M = place(g, lambda V: fit(c, V), WT); rg = region_of(os.path.basename(a), o, X)
                keep = [i for i in range(len(rg)) if rg[i] >= 0 and (take is None or rg[i] in take)]
                pieces.append([c, o, X, M, WT, rg, keep, src, dst])
            # trousers under a jumper: the covered part goes
            if len(pieces) > 1:
                t, b = pieces[0], pieces[1]; tt = np.array([[c[0] for c in f] for f in tri_faces([t[1]['faces'][i] for i in t[6]])])
                fb = [b[1]['faces'][i] for i in b[6]]; bn = normals(b[2], np.array([[c[0] for c in f] for f in tri_faces(fb)])); tv = t[2][np.unique(tt)]; tv = tv[np.abs(tv[:, 0]) < .185]; zc = tv[:, 2].mean()
                ta, ba = np.arctan2(tv[:, 0], tv[:, 2] - zc), np.arctan2(b[2][:, 0], b[2][:, 2] - zc); cv = np.zeros(len(ba), bool)
                for q in range(len(ba)):
                    near = np.abs((ta - ba[q] + np.pi) % (2 * np.pi) - np.pi) < .22
                    if near.any(): cv[q] = b[2][q, 1] > tv[near][:, 1].min() + .03
                b[6] = [i for i in b[6] if not all(cv[c[0]] for c in b[1]['faces'][i])]
            Xs, Ws, UV, RG, WE, TR, MS = [], [], [], [], [], [], []; off = 0; weld = 0
            for c, o, X, M, WT, rg, keep, src, dst in pieces:
                vi, ti, r, tr = split([o['faces'][i] for i in keep], [int(rg[i]) for i in keep])
                Xs.append(X[vi]); Ws.append(WT[vi]); UV.append(remap(o['vt'][ti], src, dst)); RG.append(r); WE.append(vi + weld); TR.append(tr + off); MS.append({k: M[k][vi] for k in BODYM}); off += len(vi); weld += len(X)
            save(f'{g}/{out}', np.concatenate(Xs), np.concatenate(Ws), np.concatenate(UV), np.concatenate(RG), np.unique(np.concatenate(WE), return_inverse=True)[1], np.concatenate(TR), {k: np.concatenate([m[k] for m in MS]) for k in BODYM}, tex=f'{g}-{out}' if out in ('shirt', 'knit') else {'jacket': 'jacket', 'work': 'work'}.get(out, f'{g}-{out}'), shoes=sh)
            CT = np.concatenate([np.array([[c[0] for c in f] for f in tri_faces([p[1]['faces'][i] for i in p[6]])]) + o0 for p, o0 in zip(pieces, np.cumsum([0] + [len(p[2]) for p in pieces[:-1]]))]); CX = np.concatenate([p[2] for p in pieces])
            # what of the body shows: not what the clothes cover
            hide = np.zeros(NV, bool); hide[13380:] = True
            legs = out == 'skirt'
            openneck = out in ('jacket', 'shirt', 'skirt'); cov = covered(BX[:13380], BN[:13380], CX, CT, .022 if openneck else .045); full = np.zeros(NV, bool); full[:13380] = cov
            for p in pieces: full[[i for i in p[0]['delete'] if i < 13380]] = True
            c, o, X, M, WT, rg = shoe[sh]; full[[i for i in c['delete'] if i < 13380]] = True
            chest = (BX[:, 1] > neck - .16) & (np.abs(BX[:, 0]) < .1) & (BX[:, 2] > P[BI['neck_01']][2] - .01)
            if openneck: full &= ~(chest & ~np.concatenate([cov, np.zeros(NV - 13380, bool)]))
            hide |= grow(full, bf, 2 if openneck else 1)
            y, xw = BX[:, 1], W
            hands = W[:, [BI[b] for b in ORDER if any(b.startswith(q) for q in ('hand', 'thumb', 'index', 'middle', 'ring', 'pinky'))]].sum(1) > .5
            arms = W[:, [BI[b] for b in ('upperarm_l', 'lowerarm_l', 'upperarm_r', 'lowerarm_r')]].sum(1) > .5
            low = (y < neck - .16) & ~hands & ~arms
            hide |= low & ~(legs & (y < P[BI['calf_l']][1] + .16) & (y > P[BI['foot_l']][1] - .12))
            if out in ('jacket', 'suit', 'shirt', 'knit', 'skirt'): hide |= arms & full
            hidden[out] = hide
            # the shoes under the trousers
        for s, (c, o, X, M, WT, rg) in shoe.items():
            users = [k for k, (l, q) in OUTFITS[g].items() if q == s]; keep = list(range(len(rg)))
            cut = P[BI['foot_l']][1] + (.035 if g == 'm' else .03)
            if s != 'flats': keep = [i for i in keep if rg[i] == 3 or max(X[c0[0]][1] for c0 in o['faces'][i]) < cut + .06]
            vi, ti, r, tr = split([o['faces'][i] for i in keep], [int(rg[i]) for i in keep])
            save(f'{g}/{s}', X[vi], WT[vi], o['vt'][ti], r, np.unique(vi, return_inverse=True)[1], tr, {k: M[k][vi] for k in BODYM}, tex=s, ground=float(X[vi][:, 1].min()))
        # the skin: every face some outfit leaves showing
        show = {k: ~h for k, h in hidden.items()}
        faces = [f for f in bf if any(all(s[c[0]] for c in f) for s in show.values())]
        vi, ti, r, tr = split(faces, [0] * len(faces))
        sets = {k: [bool(h[v]) for v in vi] for k, h in hidden.items()}
        np.savez(f'{STAGE}/geo/{g}_skinuv.npz', vi=vi, ti=ti, tri=tr, X=BX[vi])
        save(f'{g}/skin', BX[vi], W[vi], BASE['vt'][ti], r, np.unique(vi, return_inverse=True)[1], tr, {k: BM[k][vi] for k in BODYM + FACEM + EXPRM}, tex=f'skin-{g}')
        np.savez(f'{STAGE}/geo/{g}_hidden.npz', **{k: np.array(v) for k, v in sets.items()})
        # eyes (they turn), teeth and tongue
        c, o, mat, fo = asset('makehuman_system_assets/eyes/high-poly'); X, M = place(g, lambda V: fit(c, V), np.eye(len(ORDER))[np.full(len(c['verts']), BI['head'])])
        EW = np.zeros((len(X), len(ORDER))); EW[X[:, 0] > 0, BI['eye_l']] = 1; EW[X[:, 0] <= 0, BI['eye_r']] = 1
        cu = np.array([np.mean([o['vt'][q[1]] for q in f], 0) for f in o['faces']]); ball = [f for f, u in zip(o['faces'], cu) if u[0] < .87 or u[1] > .13]; glass = [f for f, u in zip(o['faces'], cu) if not (u[0] < .87 or u[1] > .13)]
        vi, ti, r, tr = split(ball, [0] * len(ball)); u = o['vt'][ti]; ce = np.where(u[:, :1] + u[:, 1:] < 1, [[.2985, .2945]], [[.70, .695]]); u = (u - ce) / .54 + .5; u[:, 0] *= .8
        parts = [(X[vi], EW[vi], u, r, vi, tr, {k: M[k][vi] for k in BODYM + FACEM})]
        vi, ti, r, tr = split(glass, [0] * len(glass)); front = X[vi][:, 2] > np.median(X[vi][:, 2]) - .002; tr = tr[front[tr].all(1)]; kept = np.unique(tr); at = np.full(len(vi), -1); at[kept] = np.arange(len(kept))
        save(f'{g}/cornea', X[vi][kept], EW[vi][kept], o['vt'][ti][kept], r[kept], np.unique(vi[kept], return_inverse=True)[1], at[tr].astype(np.uint32), {k: M[k][vi][kept] for k in BODYM + FACEM})
        tf = [(f, 1 if 'teeth' in gr else 2) for f, gr in zip(BASE['faces'], BASE['fgroup']) if gr in ('helper-upper-teeth', 'helper-lower-teeth', 'helper-tongue')]
        vi, ti, r, tr = split([f for f, _ in tf], [k for _, k in tf]); uv = np.where(r[:, None] == 1, [[.85, .5]], [[.95, .5]])
        parts.append((BX[vi] + [0, 0, -.003], W[vi], uv, r * 0, vi, tr, {k: BM[k][vi] for k in BODYM + FACEM + ('jaw',)}))
        off = np.cumsum([0] + [len(p[0]) for p in parts]); ms = {}
        for k in BODYM + FACEM + ('jaw',): ms[k] = np.concatenate([p[6].get(k, np.zeros_like(p[0])) for p in parts])
        save(f'{g}/eyes', np.concatenate([p[0] for p in parts]), np.concatenate([p[1] for p in parts]), np.concatenate([p[2] for p in parts]), np.concatenate([p[3] for p in parts]), np.unique(np.concatenate([p[4] + i * 100000 for i, p in enumerate(parts)]), return_inverse=True)[1], np.concatenate([p[5] + q for p, q in zip(parts, off)]), ms, tex='eye')
        for n, a in {**{'hair-' + k: v for k, v in HAIR.items()}, **EXTRA}.items():
            if n == 'beard' and g == 'f': continue
            c, o, mat, fo = asset(a); WT = fit_weights(c, W)
            if n in EXTRA: WT = np.eye(len(ORDER))[np.full(len(WT), BI['head'])]
            else:
                # hair moves with the head; long hair a little with the neck and back
                h = WT[:, [BI['head'], BI['eye_l'], BI['eye_r']]].sum(1); k = np.zeros_like(WT); k[:, BI['head']] = 1
                X0, _ = place(g, lambda V: fit(c, V), k); y0 = P[BI['neck_01']][1]; f = np.clip((y0 + .02 - X0[:, 1]) / .16, 0, 1) * .75; k[:, BI['head']] = 1 - f; k[:, BI['spine_03']] = f; WT = k
            X, M = place(g, lambda V: fit(c, V), WT); fs = o['faces']
            if n == 'round':
                # (without the lenses)
                _, inf = by_comp(o, X); drop = {i for v in inf.values() if len(v) == 192 for i in v}; fs = [f for i, f in enumerate(fs) if i not in drop]
            vi, ti, r, tr = split(fs, [0] * len(fs))
            uv = o['vt'][ti] if len(o['vt']) else np.zeros((len(ti), 2))
            save(f'{g}/{n}', X[vi], WT[vi], uv, r, np.unique(vi, return_inverse=True)[1], tr, {k: M[k][vi] for k in (BODYM + FACEM + (('blink',) if n == 'lashes' else ('jaw', 'smile') if n == 'beard' else ()))}, tex=n)
    json.dump(dict(bones=ORDER, parents=[BI[PARENT[b]] if PARENT[b] else -1 for b in ORDER], figures=skel, parts=PARTS, shoes={g: {k: v[1] for k, v in OUTFITS[g].items()} for g in OUTFITS}), open(STAGE + '/geo-' + ''.join(FIGS) + '.json', 'w'))

if __name__ == '__main__':
    if 'geo' in WHAT: geometry()
    if 'tex' in WHAT:
        from textures import textures
        textures(STAGE)
