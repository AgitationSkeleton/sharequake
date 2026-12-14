"""Probe QTest (BSP v23) maps: check the decoded record layouts (docs/QTEST-BSP.md).

    "C:/Program Files/Python313/python.exe" tools/qtest/probe.py <path to QTest ID1.PAK>
"""
import math, struct, sys

def pak(path):
    f = open(path, 'rb'); h = f.read(12); off, ln = struct.unpack('<ii', h[4:]); f.seek(off); d = f.read(ln)
    out = {}
    for i in range(ln // 64):
        n = d[i*64:i*64+56].split(b'\0')[0].decode().lower(); o, s = struct.unpack('<ii', d[i*64+56:i*64+64])
        f.seek(o); out[n] = f.read(s)
    return out

BASEAXIS = [((0,0,1),(1,0,0),(0,-1,0)), ((0,0,-1),(1,0,0),(0,-1,0)), ((1,0,0),(0,1,0),(0,0,-1)),
            ((-1,0,0),(0,1,0),(0,0,-1)), ((0,1,0),(1,0,0),(0,0,-1)), ((0,-1,0),(1,0,0),(0,0,-1))]

def axes(n):
    best, bi = -1, 0
    for i, (a, _, _) in enumerate(BASEAXIS):
        d = n[0]*a[0] + n[1]*a[1] + n[2]*a[2]
        if d > best: best, bi = d, i
    return BASEAXIS[bi][1], BASEAXIS[bi][2]

def lumps(b):
    return [struct.unpack('<ii', b[4+i*8:12+i*8]) for i in range(14)]

def probe(name, b):
    L = lumps(b)
    get = lambda i: b[L[i][0]:L[i][0]+L[i][1]]
    planes = [struct.unpack('<4fi8s', get(1)[i:i+28]) for i in range(0, L[1][1], 28)]
    verts = [struct.unpack('<3f', get(3)[i:i+12]) for i in range(0, L[3][1], 12)]
    nodes = [struct.unpack('<i2h6f', get(5)[i:i+32]) for i in range(0, L[5][1], 32)]
    faces = [struct.unpack('<4hi2h4Bi', get(6)[i:i+24]) for i in range(0, L[6][1], 24)]
    leafs = [struct.unpack('<2i6h2H4B', get(9)[i:i+28]) for i in range(0, L[9][1], 28)]
    edges = [struct.unpack('<2H', get(11)[i:i+4]) for i in range(0, L[11][1], 4)]
    surfedges = struct.unpack('<%dh' % (L[12][1] // 2), get(12))
    models = [struct.unpack('<9f7i', get(13)[i:i+64]) for i in range(0, L[13][1], 64)]
    nmip = struct.unpack('<i', get(2)[:4])[0]
    print(f'== {name}: planes {len(planes)} verts {len(verts)} nodes {len(nodes)} faces {len(faces)} leafs {len(leafs)} edges {len(edges)} surfedges {len(surfedges)} models {len(models)} miptex {nmip}')
    print('   plane extra bytes (first 3):', [p[5].hex() for p in planes[:3]], ' types', sorted(set(p[4] for p in planes)))
    bad_child = sum(1 for n in nodes for c in n[1:3] if not (0 <= c < len(nodes) or -len(leafs) <= c < 0))
    print('   nodes: planenum ok', all(0 <= n[0] < len(planes) for n in nodes), ' bad children', bad_child, ' e.g.', nodes[0][:3], [round(x) for x in nodes[0][3:]])
    print('   leafs: contents', sorted(set(l[0] for l in leafs)), ' marksurf ok', all(l[6] + l[7] <= L[10][1] // 2 for l in leafs))
    print('   faces: side', sorted(set(f[1] for f in faces)), ' miptex max', max(f[6] for f in faces), '<', nmip, ' styles', sorted(set(f[7] for f in faces)))
    print('   models: firstface/numfaces', [(m[14], m[15]) for m in models][:4], ' visleafs', [m[13] for m in models][:4])
    # lightmap check: extents from the axial projection with the face's shifts
    lit = [i for i, f in enumerate(faces) if f[11] >= 0]
    ok = 0; mism = []
    order = sorted(lit, key=lambda i: faces[i][11])
    for k, i in enumerate(order):
        f = faces[i]
        n = planes[f[0]][:3]
        if f[1]: n = tuple(-x for x in n)
        sv, tv = axes(n)
        smin = tmin = 1e9; smax = tmax = -1e9
        for e in range(f[4], f[4] + f[5]):
            se = surfedges[e]
            v = verts[edges[se][0] if se >= 0 else edges[-se][1]]
            s = v[0]*sv[0] + v[1]*sv[1] + v[2]*sv[2] + f[2]
            t = v[0]*tv[0] + v[1]*tv[1] + v[2]*tv[2] + f[3]
            smin, smax, tmin, tmax = min(smin, s), max(smax, s), min(tmin, t), max(tmax, t)
        w = math.floor(smax / 16) - math.floor(smin / 16) + 1
        h = math.floor(tmax / 16) - math.floor(tmin / 16) + 1
        nxt = faces[order[k+1]][11] if k + 1 < len(order) else L[7][1]
        if w * h == nxt - f[11]: ok += 1
        elif len(mism) < 4: mism.append((i, w, h, w*h, nxt - f[11], f[2], f[3]))
    print(f'   lightmaps: {ok}/{len(order)} faces match the projected extents; misses e.g. {mism}')

if __name__ == '__main__':
    p = pak(sys.argv[1])
    for m in ('maps/test1.bsp', 'maps/test2.bsp', 'maps/test3.bsp'):
        probe(m, p[m])
