# Downloads Poly Haven's models (glTF, 1k pictures; CC0), each in its own folder.
#   python3 fetch.py <folder> [id …]     (without ids: the ones props.py packs)
import concurrent.futures as cf
import json, os, re, sys, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
DIR = sys.argv[1]
IDS = sys.argv[2:] or sorted(set(re.findall(r"^    '[a-z-]+': \('([A-Za-z0-9_]+)'", open(HERE + '/props.py').read(), re.M)))
get = lambda u, t=90: urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'Mozilla/5.0'}), timeout=t).read()


def one(k):
    try:
        g = json.loads(get(f'https://api.polyhaven.com/files/{k}', 40))['gltf']['1k']['gltf']
        out = f'{DIR}/{k}/'
        size = 0
        for p, u in {k + '.gltf': g['url'], **{p: v['url'] for p, v in g['include'].items()}}.items():
            # (a file's name comes from elsewhere: it stays in this folder)
            assert '..' not in p and not p.startswith('/')
            q = out + p
            os.makedirs(os.path.dirname(q), exist_ok=True)
            if not os.path.exists(q) or os.path.getsize(q) == 0: open(q, 'wb').write(get(u))
            size += os.path.getsize(q)
        return k, f'{size / 1024 / 1024:.2f} MB'
    except Exception as e:
        return k, 'failed:', str(e)[:120]


with cf.ThreadPoolExecutor(10) as ex:
    for r in ex.map(one, IDS): print(*r)
