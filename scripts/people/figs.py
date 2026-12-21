# The two figures: their base shape, and the shapes the sliders reach.
from body import *

def figure(g, m='averagemuscle', w='averageweight', age='young', race=(.5, .25, .25), prop=.45, extra=None):
    full = {'f': 'female', 'm': 'male'}[g]
    p = {f'macrodetails/universal-{full}-{age}-{m}-{w}': 1.0}
    for r, k in zip(('caucasian', 'asian', 'african'), race):
        if k: p[f'macrodetails/{r}-{full}-{age}'] = k
    if prop: p[f'macrodetails/proportions/{full}-{age}-{m}-{w}-idealproportions'] = prop
    if extra: p.update(extra)
    V = shape(p)
    if g == 'f':
        c = f'breast/female-young-{m}-{w}-mincup-averagefirmness'
        try: V += TARGETS(c) * .35
        except FileNotFoundError: pass
    return V

class Fig:
    def __init__(self, g, **k):
        self.g = g; self.V = figure(g, **k)
        self.J, self.T = joints(self.V); self.R = pose_matrices(self.J, self.T); self.P = rest(self.J, self.R)
        self.X = skin(self.V, W, self.J, self.P, self.R)
    def dress(self, clo):
        """a fitted piece of clothing in the resting pose, with its weights"""
        v = fit(clo, self.V); w = fit_weights(clo, W)
        return skin(v, w, self.J, self.P, self.R), w
