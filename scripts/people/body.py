# Bodies: the two figures (shape targets), their joints, and the relaxed standing pose they rest in.
from mh import *

BASE = read_obj(MPFB + '3dobjs/base.obj')
NV = len(BASE['v'])
GROUPS = {}
for i, g in enumerate(BASE['fgroup']): GROUPS.setdefault(g, set()).update(c[0] for c in BASE['faces'][i])
GROUPS = {g: np.array(sorted(s)) for g, s in GROUPS.items()}
RIG = json.load(open(MPFB + 'rigs/standard/rig.game_engine.json'))
_w = json.load(open(MPFB + 'rigs/standard/weights.game_engine.json'))['weights']

# our skeleton: parents first (the game rig, without its root; plus the eyes)
ORDER = ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head',
         'clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l', 'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r',
         'thigh_l', 'calf_l', 'foot_l', 'ball_l', 'thigh_r', 'calf_r', 'foot_r', 'ball_r']
for s in 'lr':
    for f in ('thumb', 'index', 'middle', 'ring', 'pinky'):
        for k in (1, 2, 3): ORDER.append(f'{f}_0{k}_{s}')
ORDER += ['eye_l', 'eye_r']
BI = {b: i for i, b in enumerate(ORDER)}
PARENT = {}
for b in ORDER:
    if b.startswith('eye'): PARENT[b] = 'head'
    else:
        p = RIG[b]['parent']; PARENT[b] = p if p in BI else None

W = np.zeros((NV, len(ORDER)))
for b, lst in _w.items():
    if b in BI:
        for i, w in lst: W[i, BI[b]] = w
    elif lst:
        for i, w in lst: W[i, BI['pelvis']] += w
# helpers without weights follow the nearest body vertex
bad = W.sum(1) < 1e-6
if bad.any():
    good = np.where(~bad)[0]
    for i in np.where(bad)[0]: W[i] = W[good[np.argmin(((BASE['v'][good] - BASE['v'][i]) ** 2).sum(1))]]
W /= W.sum(1, keepdims=True)


def joint(V, spec):
    s = spec['strategy']
    if s == 'CUBE': return V[GROUPS[spec['cube_name']]].mean(0)
    if s == 'MEAN': return V[np.array(spec['vertex_indices'])].mean(0)
    if s == 'VERTEX': return V[spec['vertex_index']]
    raise ValueError(s)


def joints(V):
    J = np.zeros((len(ORDER), 3)); T = np.zeros((len(ORDER), 3))
    for b in ORDER:
        if b.startswith('eye'):
            g = GROUPS['helper-l-eye' if b.endswith('l') else 'helper-r-eye']; J[BI[b]] = V[g].mean(0); T[BI[b]] = J[BI[b]] + [0, 0, .2]
        else: J[BI[b]] = joint(V, RIG[b]['head']); T[BI[b]] = joint(V, RIG[b]['tail'])
    return J, T


def rot_between(a, b):
    a = a / np.linalg.norm(a); b = b / np.linalg.norm(b)
    c = np.cross(a, b); d = float(a @ b)
    if np.linalg.norm(c) < 1e-9: return np.eye(3)
    K = np.array([[0, -c[2], c[1]], [c[2], 0, -c[0]], [-c[1], c[0], 0]])
    return np.eye(3) + K + K @ K / (1 + d)


def axis(ax, deg):
    a = np.radians(deg); c, s = np.cos(a), np.sin(a); x, y, z = np.array(ax, float) / np.linalg.norm(ax)
    return np.array([[c + x * x * (1 - c), x * y * (1 - c) - z * s, x * z * (1 - c) + y * s], [y * x * (1 - c) + z * s, c + y * y * (1 - c), y * z * (1 - c) - x * s], [z * x * (1 - c) - y * s, z * y * (1 - c) + x * s, c + z * z * (1 - c)]])


def pose_matrices(J, T):
    """the relaxed standing pose: arms down by the sides, legs under the hips, as world rotations per bone"""
    R = {b: np.eye(3) for b in ORDER}
    for s, m in (('l', 1), ('r', -1)):
        cl = axis([0, 0, 1], -m * 7)  # the collarbones sink as the arms go down
        R[f'clavicle_{s}'] = cl
        up = T[BI[f'upperarm_{s}']] - J[BI[f'upperarm_{s}']]
        R[f'upperarm_{s}'] = rot_between(cl @ up, np.array([m * .115, -1, -.02])) @ cl
        lo = J[BI[f'hand_{s}']] - J[BI[f'lowerarm_{s}']]
        R[f'lowerarm_{s}'] = rot_between(R[f'upperarm_{s}'] @ lo, np.array([m * .075, -1, .10])) @ R[f'upperarm_{s}']
        ha = J[BI[f'middle_01_{s}']] - J[BI[f'hand_{s}']]
        R[f'hand_{s}'] = rot_between(R[f'lowerarm_{s}'] @ ha, np.array([m * .03, -1, .12])) @ R[f'lowerarm_{s}']
        for f in ('thumb', 'index', 'middle', 'ring', 'pinky'):
            for k in (1, 2, 3): R[f'{f}_0{k}_{s}'] = R[f'hand_{s}']
        th = J[BI[f'calf_{s}']] - J[BI[f'thigh_{s}']]
        R[f'thigh_{s}'] = rot_between(th, np.array([m * .015, -1, th[2] / -th[1] * .4]))
        ca = J[BI[f'foot_{s}']] - J[BI[f'calf_{s}']]
        R[f'calf_{s}'] = rot_between(R[f'thigh_{s}'] @ ca, np.array([m * .012, -1, -.035])) @ R[f'thigh_{s}']
        ft = J[BI[f'ball_{s}']] - J[BI[f'foot_{s}']]
        a = np.degrees(np.arctan2(ft[0] * m, ft[2]))
        R[f'foot_{s}'] = axis([0, 1, 0], m * (9 - a))
        R[f'ball_{s}'] = R[f'foot_{s}']
    return R


def rest(J, R):
    """where the joints are in that pose"""
    P = np.zeros_like(J)
    for b in ORDER:
        i = BI[b]; p = PARENT[b]
        P[i] = J[i] if p is None else P[BI[p]] + R[p] @ (J[i] - J[BI[p]])
    return P


def skin(V, WT, J, P, R):
    out = np.zeros_like(V)
    for b in ORDER:
        i = BI[b]; w = WT[:, i]
        k = w > 1e-6
        if k.any(): out[k] += w[k, None] * ((V[k] - J[i]) @ R[b].T + P[i])
    return out


def shape(parts):
    """a body: the base mesh plus weighted targets { name: weight }"""
    V = BASE['v'].copy()
    for n, w in parts.items():
        if abs(w) > 1e-6: V += TARGETS(n) * w
    return V


_cache = {}
def TARGETS(n):
    if n not in _cache: _cache[n] = target(n, NV)
    return _cache[n]
