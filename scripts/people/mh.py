# Readers for the MakeHuman / MPFB data (CC0): meshes, shape targets, fitted clothes, rigs.
import gzip, json, os, re
import numpy as np

# where the downloaded data is (see README.md)
DATA = os.path.join(os.environ.get('HQ_PEOPLE_DATA', os.path.expanduser('~/hq-people-data')), '')
MPFB = DATA + 'mpfb2/'
FACE = DATA + 'faceunits/'
MHX = DATA + 'packs/'


def read_obj(path):
    v, vt, faces, groups, fgroup, fmat = [], [], [], {}, [], []
    g = None; m = None
    op = gzip.open if path.endswith('.gz') else open
    with op(path, 'rt', encoding='utf-8', errors='replace') as f:
        for line in f:
            p = line.split()
            if not p: continue
            k = p[0]
            if k == 'v': v.append([float(x) for x in p[1:4]])
            elif k == 'vt': vt.append([float(x) for x in p[1:3]])
            elif k == 'g': g = ' '.join(p[1:])
            elif k == 'usemtl': m = p[1] if len(p) > 1 else None
            elif k == 'f':
                c = []
                for q in p[1:]:
                    a = q.split('/')
                    vi = int(a[0]); ti = int(a[1]) if len(a) > 1 and a[1] else 0
                    vi = vi - 1 if vi > 0 else len(v) + vi
                    ti = ti - 1 if ti > 0 else (len(vt) + ti if ti < 0 else -1)
                    c.append((vi, ti))
                faces.append(c); fgroup.append(g); fmat.append(m)
    return dict(v=np.array(v, np.float64), vt=np.array(vt, np.float64).reshape(-1, 2), faces=faces, fgroup=fgroup, fmat=fmat)


def read_target(path):
    op = gzip.open if path.endswith('.gz') else open
    idx, d = [], []
    with op(path, 'rt', errors='replace') as f:
        for line in f:
            if line.startswith('#') or not line.strip(): continue
            p = line.split()
            if len(p) < 4: continue
            idx.append(int(p[0])); d.append([float(p[1]), float(p[2]), float(p[3])])
    return np.array(idx, int), np.array(d, np.float64).reshape(-1, 3)


def target(name, n):
    """a full delta array for a target by its path without the ending"""
    for base in (MPFB + 'targets/', FACE):
        for e in ('.target.gz', '.target'):
            p = base + name + e
            if os.path.exists(p):
                i, d = read_target(p)
                out = np.zeros((n, 3)); out[i] = d
                return out
    raise FileNotFoundError(name)


def read_mhclo(path):
    out = dict(verts=[], delete=[], scale={}, material=None, obj=None, name=None, z_depth=50)
    mode = None
    with open(path, encoding='utf-8', errors='replace') as f:
        for line in f:
            p = line.split()
            if not p: continue
            if p[0].startswith('#'): continue
            k = p[0]
            if k == 'verts': mode = 'verts'; continue
            if k == 'delete_verts': mode = 'delete'; continue
            if k in ('x_scale', 'y_scale', 'z_scale'): out['scale'][k[0]] = (int(p[1]), int(p[2]), float(p[3])); mode = None; continue
            if k in ('vertexboneweights_file', 'tag', 'uuid', 'basemesh', 'author', 'license', 'homepage', 'description'): continue
            if k == 'material': out['material'] = p[1]; continue
            if k == 'obj_file': out['obj'] = ' '.join(p[1:]); mode = None; continue
            if k == 'name': out['name'] = ' '.join(p[1:]); mode = None; continue
            if k == 'z_depth': out['z_depth'] = float(p[1]); continue
            if mode == 'verts':
                try:
                    if len(p) == 1: out['verts'].append((int(p[0]),) * 3 + (1.0, 0.0, 0.0, 0.0, 0.0, 0.0))
                    elif len(p) >= 9: out['verts'].append(tuple(int(x) for x in p[:3]) + tuple(float(x) for x in p[3:9]))
                    elif len(p) >= 6: out['verts'].append(tuple(int(x) for x in p[:3]) + tuple(float(x) for x in p[3:6]) + (0.0, 0.0, 0.0))
                    else: mode = None
                except ValueError: mode = None
            elif mode == 'delete':
                toks = line.split(); i = 0
                while i < len(toks):
                    a = toks[i]
                    if i + 2 < len(toks) and toks[i + 1] == '-':
                        out['delete'] += list(range(int(a), int(toks[i + 2]) + 1)); i += 3
                    else:
                        if a.isdigit(): out['delete'].append(int(a))
                        i += 1
    return out


def find_asset(folder):
    fs = os.listdir(folder)
    clo = [f for f in fs if f.endswith('.mhclo')][0]
    c = read_mhclo(os.path.join(folder, clo))
    objs = [f for f in fs if f.endswith('.obj')]
    obj = c['obj'] if c['obj'] in fs else objs[0]
    mats = [f for f in fs if f.endswith('.mhmat')]
    mat = {}
    mf = c['material'] if c['material'] in fs else (mats[0] if mats else None)
    if mf:
        for line in open(os.path.join(folder, mf), encoding='utf-8', errors='replace'):
            p = line.split()
            if len(p) >= 2 and not p[0].startswith('#') and p[0] not in ('shaderConfig', 'shaderParam'): mat[p[0]] = ' '.join(p[1:])
    return c, read_obj(os.path.join(folder, obj)), mat, folder


def fit(clo, V):
    """the clothes' vertices on a body shape V"""
    a = np.array([x[:3] for x in clo['verts']], int)
    w = np.array([x[3:6] for x in clo['verts']])
    d = np.array([x[6:9] for x in clo['verts']])
    s = np.ones(3)
    for i, k in enumerate('xyz'):
        if k in clo['scale']:
            p, q, m = clo['scale'][k]
            s[i] = abs(V[p, i] - V[q, i]) / m
    return (V[a] * w[..., None]).sum(1) + d * s


def fit_weights(clo, W):
    """bone weights of the clothes from the body's (W: verts x bones)"""
    a = np.array([x[:3] for x in clo['verts']], int)
    w = np.clip(np.array([x[3:6] for x in clo['verts']]), 0, None)
    w /= np.maximum(w.sum(1, keepdims=True), 1e-9)
    return (W[a] * w[..., None]).sum(1)
