"""Cinematic flyover of one Winter Park run, rendered with Blender (Cycles).

Usage (Blender's Python, e.g. `pip install bpy` on Python 3.11):
  python render/scene.py --run Cranmer --mode stills --out renders/cranmer
  python render/scene.py --run Cranmer --mode frames --start 1 --end 120 --out renders/cranmer/frames

Everything comes from the repo: terrain/winter-park-dem.png (USGS 3DEP lidar),
terrain/winter-park-forest.png (forest from aerial imagery) and
terrain/winter-park-osm.json (runs and lifts from OpenStreetMap).
"""
import argparse, json, math, os, random, sys
import numpy as np
from PIL import Image, ImageDraw
import bpy, bmesh
from mathutils import Vector

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ap = argparse.ArgumentParser()
ap.add_argument('--run', default='Cranmer')
ap.add_argument('--mode', default='stills', choices=['stills', 'frames'])
ap.add_argument('--start', type=int, default=1)
ap.add_argument('--end', type=int, default=0)
ap.add_argument('--out', default='renders/cranmer')  # relative to the repo, or absolute
ap.add_argument('--res', default='720x1280')
ap.add_argument('--samples', type=int, default=24)
ap.add_argument('--fps', type=int, default=24)
ap.add_argument('--speed', type=float, default=17.0, help='metres per second down the run')
ap.add_argument('--trees', type=float, default=1.0, help='tree density multiplier')
args = ap.parse_args([a for a in sys.argv[1:] if a != '--'] if '--' not in sys.argv else sys.argv[sys.argv.index('--') + 1:])
RW, RH = map(int, args.res.split('x'))
rng = random.Random(7)

# ---------------------------------------------------------------- data
meta = json.load(open(f'{ROOT}/terrain/winter-park-dem.json'))
B, GM = meta['bbox'], meta['groundMetersPerPixel']
dem_px = np.asarray(Image.open(f'{ROOT}/terrain/winter-park-dem.png').convert('RGB')).astype('float64')
DEM = dem_px[..., 0] * 256 + dem_px[..., 1] + dem_px[..., 2] / 256 - 32768
H, W = DEM.shape
FOREST = np.asarray(Image.open(f'{ROOT}/terrain/winter-park-forest.png').convert('L')).astype('float32') / 255
osm = json.load(open(f'{ROOT}/terrain/winter-park-osm.json'))

def mx(lon): return (lon + 180) / 360
def my(lat): r = math.radians(lat); return (1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2
X0, X1, Y0, Y1 = mx(B['w']), mx(B['e']), my(B['n']), my(B['s'])
def ll_to_px(lat, lon): return (mx(lon) - X0) / (X1 - X0) * (W - 1), (my(lat) - Y0) / (Y1 - Y0) * (H - 1)
# scene units: metres; x east, y north, z up. Pixel (c, r) -> (c*GM, -r*GM)
def px_to_xy(c, r): return c * GM, -r * GM
def height_at(c, r):
    c = min(max(c, 0), W - 1.001); r = min(max(r, 0), H - 1.001); i, j = int(c), int(r); fc, fr = c - i, r - j
    return (DEM[j, i] * (1 - fc) * (1 - fr) + DEM[j, i + 1] * fc * (1 - fr) + DEM[j + 1, i] * (1 - fc) * fr + DEM[j + 1, i + 1] * fc * fr)
Z0 = float(DEM.min())
def z_at_xy(x, y): return height_at(x / GM, -y / GM) - Z0

# ---------------------------------------------------------------- the run
pistes = [e for e in osm['elements'] if e.get('type') == 'way' and e.get('tags', {}).get('piste:type') == 'downhill' and e.get('geometry')]
named = [p for p in pistes if (p['tags'].get('piste:name') or p['tags'].get('name', '')).lower() == args.run.lower()]
if not named: sys.exit(f'no run named {args.run}; examples: ' + ', '.join(sorted({p["tags"].get("name", "") for p in pistes})[:40]))
def poly(p): return [px_to_xy(*ll_to_px(g['lat'], g['lon'])) for g in p['geometry']]
def plen(P): return sum(math.dist(P[i], P[i + 1]) for i in range(len(P) - 1))
# chain the run's pieces end to end, starting from the highest point
pieces = [poly(p) for p in named]
for P in pieces:
    if z_at_xy(*P[0]) < z_at_xy(*P[-1]): P.reverse()
# the longest piece is the run's spine; short connectors are added onto either end when they touch it
pieces.sort(key=lambda P: -plen(P))
route = list(pieces[0]); used = {0}
grew = True
while grew:
    grew = False
    for k, P in enumerate(pieces):
        if k in used: continue
        if math.dist(route[-1], P[0]) < 40: route += P[1:]; used.add(k); grew = True
        elif math.dist(P[-1], route[0]) < 40: route = P[:-1] + route; used.add(k); grew = True
# resample every 2 m and smooth so the camera carves gently instead of kinking at every map node
def resample(P, step):
    out = [P[0]]; acc = 0
    for i in range(len(P) - 1):
        a, b = P[i], P[i + 1]; L = math.dist(a, b); t = step - acc
        while t <= L: out.append((a[0] + (b[0] - a[0]) * t / L, a[1] + (b[1] - a[1]) * t / L)); t += step
        acc = (acc + L) % step
    return out
R = np.array(resample(route, 2.0))
for _ in range(40): R[1:-1] = R[1:-1] * .5 + (R[:-2] + R[2:]) * .25
RUN_LEN = float(np.sum(np.linalg.norm(np.diff(R, axis=0), axis=1)))
print(f'run {args.run}: {len(named)} pieces, {RUN_LEN:.0f} m, top {z_at_xy(*R[0]) + Z0:.0f} m, bottom {z_at_xy(*R[-1]) + Z0:.0f} m')

# ---------------------------------------------------------------- scene
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.engine = 'CYCLES'
sc.cycles.device = 'CPU'
sc.cycles.samples = args.samples
sc.cycles.use_adaptive_sampling = True
sc.cycles.use_denoising = True
sc.cycles.max_bounces = 4; sc.cycles.diffuse_bounces = 2; sc.cycles.glossy_bounces = 1; sc.cycles.transmission_bounces = 1; sc.cycles.volume_bounces = 0
sc.render.resolution_x, sc.render.resolution_y = RW, RH
sc.render.fps = args.fps
sc.view_settings.view_transform = 'AgX'
try: sc.view_settings.look = 'AgX - Medium High Contrast'
except Exception: pass

def mesh_grid(name, c0, r0, c1, r1, step, drop_inside=None):
    cols = np.arange(c0, c1 + 1e-6, step); rows = np.arange(r0, r1 + 1e-6, step)
    nc, nr = len(cols), len(rows)
    C, Rr = np.meshgrid(cols, rows)
    Zs = np.vectorize(height_at)(C, Rr) - Z0
    if drop_inside:
        a, b, c, d = drop_inside
        Zs[(C > a) & (C < c) & (Rr > b) & (Rr < d)] -= 40
    verts = np.stack([C * GM, -Rr * GM, Zs], -1).reshape(-1, 3)
    idx = np.arange(nc * nr).reshape(nr, nc)
    faces = np.stack([idx[:-1, :-1], idx[:-1, 1:], idx[1:, 1:], idx[1:, :-1]], -1).reshape(-1, 4)
    me = bpy.data.meshes.new(name); me.from_pydata(verts.tolist(), [], faces.tolist()); me.update()
    for p in me.polygons: p.use_smooth = True
    ob = bpy.data.objects.new(name, me); sc.collection.objects.link(ob)
    uv = me.uv_layers.new(name='UVMap')
    u = (verts[:, 0] / GM) / (W - 1); v = 1 - (-verts[:, 1] / GM) / (H - 1)
    loops = np.zeros(len(me.loops), dtype=int); me.loops.foreach_get('vertex_index', loops)
    uv.data.foreach_set('uv', np.stack([u[loops], v[loops]], -1).ravel())
    return ob, verts, C, Rr

# the window around the run gets full detail; the rest of the mountain is a coarser backdrop
rc = R / [GM, -GM]
pad = 260
c0, c1 = max(0, rc[:, 0].min() - pad), min(W - 1, rc[:, 0].max() + pad)
r0, r1 = max(0, rc[:, 1].min() - pad), min(H - 1, rc[:, 1].max() + pad)
c0, c1, r0, r1 = int(c0), int(c1), int(r0), int(r1)
inner, iverts, IC, IR = mesh_grid('terrain', c0, r0, c1, r1, 1)
outer, _, _, _ = mesh_grid('backdrop', 0, 0, W - 1, H - 1, 5, drop_inside=(c0 + 3, r0 + 3, c1 - 3, r1 - 3))
print('terrain verts', len(iverts))

# forest density per vertex, with every run and lift line cleared
clear = Image.new('L', (W, H), 0); dr = ImageDraw.Draw(clear)
for e in osm['elements']:
    t = e.get('tags', {}); g = e.get('geometry')
    if not g or e.get('type') != 'way': continue
    pts = [ll_to_px(p['lat'], p['lon']) for p in g]
    if t.get('piste:type') == 'downhill':
        closed = e['nodes'][0] == e['nodes'][-1] and t.get('area') != 'no'
        if closed and len(pts) > 2: dr.polygon(pts, fill=255)
        else: dr.line(pts, fill=255, width=int(32 / GM))
    elif t.get('aerialway') and t['aerialway'] not in ('station', 'pylon'):
        dr.line(pts, fill=255, width=int(14 / GM))
CLEAR = np.asarray(clear).astype('float32') / 255
dens = (FOREST[IR.astype(int), IC.astype(int)] * (1 - CLEAR[IR.astype(int), IC.astype(int)])).ravel()
attr = inner.data.attributes.new('forest', 'FLOAT', 'POINT'); attr.data.foreach_set('value', dens.astype('float32'))

# ---------------------------------------------------------------- materials
def node_mat(name):
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial'); return m, nt, out

def snow_material():
    m, nt, out = node_mat('Snow')
    N = nt.nodes; L = nt.links
    snow = N.new('ShaderNodeBsdfPrincipled'); snow.inputs['Base Color'].default_value = (.86, .89, .94, 1)
    snow.inputs['Roughness'].default_value = .62
    snow.inputs['Subsurface Weight'].default_value = .08; snow.inputs['Subsurface Radius'].default_value = (.4, .55, .9)
    rock = N.new('ShaderNodeBsdfPrincipled'); rock.inputs['Roughness'].default_value = .85
    rn = N.new('ShaderNodeTexNoise'); rn.inputs['Scale'].default_value = .08; rn.inputs['Detail'].default_value = 10
    rr = N.new('ShaderNodeValToRGB'); rr.color_ramp.elements[0].color = (.12, .11, .1, 1); rr.color_ramp.elements[1].color = (.33, .31, .29, 1)
    L.new(rn.outputs['Fac'], rr.inputs['Fac']); L.new(rr.outputs['Color'], rock.inputs['Base Color'])
    # rock shows where the ground is too steep to hold snow
    geo = N.new('ShaderNodeNewGeometry'); sep = N.new('ShaderNodeSeparateXYZ'); L.new(geo.outputs['Normal'], sep.inputs['Vector'])
    bn = N.new('ShaderNodeTexNoise'); bn.inputs['Scale'].default_value = .05; bn.inputs['Detail'].default_value = 6
    add = N.new('ShaderNodeMath'); add.operation = 'MULTIPLY_ADD'; add.inputs[1].default_value = .12; add.inputs[2].default_value = -.06
    L.new(bn.outputs['Fac'], add.inputs[0])
    nz = N.new('ShaderNodeMath'); nz.operation = 'ADD'; L.new(sep.outputs['Z'], nz.inputs[0]); L.new(add.outputs['Value'], nz.inputs[1])
    ramp = N.new('ShaderNodeValToRGB'); ramp.color_ramp.elements[0].position = .70; ramp.color_ramp.elements[1].position = .80
    ramp.color_ramp.elements[0].color = (1, 1, 1, 1); ramp.color_ramp.elements[1].color = (0, 0, 0, 1)
    L.new(nz.outputs['Value'], ramp.inputs['Fac'])
    mix = N.new('ShaderNodeMixShader'); L.new(ramp.outputs['Color'], mix.inputs['Fac']); L.new(snow.outputs['BSDF'], mix.inputs[1]); L.new(rock.outputs['BSDF'], mix.inputs[2])
    # wind-blown texture in the snow surface
    tc = N.new('ShaderNodeTexCoord'); n1 = N.new('ShaderNodeTexNoise'); n1.inputs['Scale'].default_value = .9; n1.inputs['Detail'].default_value = 8
    n2 = N.new('ShaderNodeTexNoise'); n2.inputs['Scale'].default_value = .045; n2.inputs['Detail'].default_value = 4
    L.new(tc.outputs['Object'], n1.inputs['Vector']); L.new(tc.outputs['Object'], n2.inputs['Vector'])
    bmix = N.new('ShaderNodeMath'); bmix.operation = 'ADD'; L.new(n1.outputs['Fac'], bmix.inputs[0]); L.new(n2.outputs['Fac'], bmix.inputs[1])
    bump = N.new('ShaderNodeBump'); bump.inputs['Strength'].default_value = .18; bump.inputs['Distance'].default_value = .4
    L.new(bmix.outputs['Value'], bump.inputs['Height']); L.new(bump.outputs['Normal'], snow.inputs['Normal'])
    L.new(mix.outputs['Shader'], out.inputs['Surface'])
    return m

def backdrop_material():
    # far away, forest reads as dark blue-green between snowy openings
    m, nt, out = node_mat('Backdrop'); N = nt.nodes; L = nt.links
    img = bpy.data.images.load(f'{ROOT}/terrain/winter-park-forest.png'); img.colorspace_settings.name = 'Non-Color'
    tex = N.new('ShaderNodeTexImage'); tex.image = img; tex.interpolation = 'Cubic'
    ramp = N.new('ShaderNodeValToRGB'); ramp.color_ramp.elements[0].color = (.85, .88, .93, 1); ramp.color_ramp.elements[1].color = (.05, .08, .07, 1)
    L.new(tex.outputs['Color'], ramp.inputs['Fac'])
    b = N.new('ShaderNodeBsdfPrincipled'); b.inputs['Roughness'].default_value = .8
    L.new(ramp.outputs['Color'], b.inputs['Base Color']); L.new(b.outputs['BSDF'], out.inputs['Surface'])
    return m

def needles_material():
    m, nt, out = node_mat('Needles'); N = nt.nodes; L = nt.links
    b = N.new('ShaderNodeBsdfPrincipled'); b.inputs['Roughness'].default_value = .75
    oi = N.new('ShaderNodeObjectInfo'); ramp = N.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].color = (.012, .03, .02, 1); ramp.color_ramp.elements[1].color = (.04, .07, .045, 1)
    L.new(oi.outputs['Random'], ramp.inputs['Fac']); L.new(ramp.outputs['Color'], b.inputs['Base Color'])
    b.inputs['Subsurface Weight'].default_value = .05
    L.new(b.outputs['BSDF'], out.inputs['Surface']); return m

def branch_snow_material():
    m, nt, out = node_mat('BranchSnow'); N = nt.nodes; L = nt.links
    b = N.new('ShaderNodeBsdfPrincipled'); b.inputs['Base Color'].default_value = (.84, .87, .92, 1); b.inputs['Roughness'].default_value = .7
    L.new(b.outputs['BSDF'], out.inputs['Surface']); return m

def bark_material():
    m, nt, out = node_mat('Bark'); N = nt.nodes; L = nt.links
    b = N.new('ShaderNodeBsdfPrincipled'); b.inputs['Base Color'].default_value = (.06, .04, .03, 1); b.inputs['Roughness'].default_value = .9
    L.new(b.outputs['BSDF'], out.inputs['Surface']); return m

inner.data.materials.append(snow_material())
outer.data.materials.append(backdrop_material())
NEED, SNOWB, BARK = needles_material(), branch_snow_material(), bark_material()

# ---------------------------------------------------------------- spruce
def make_spruce(name, height, seed):
    """A shaggy Engelmann-spruce-like tree: a trunk plus whorls of drooping, snow-loaded branches."""
    r = random.Random(seed); bm = bmesh.new()
    mats = {'needles': 0, 'snow': 1, 'bark': 2}
    # trunk
    trunk = bmesh.ops.create_cone(bm, cap_ends=True, segments=6, radius1=height * .018, radius2=height * .004, depth=height)
    bmesh.ops.translate(bm, verts=trunk['verts'], vec=(0, 0, height / 2))
    for f in bm.faces: f.material_index = mats['bark']
    whorls = int(height / .42)
    for w in range(whorls):
        t = (w + r.uniform(-.3, .3)) / whorls
        z = height * (.08 + .9 * t)
        reach = height * .2 * (1 - t) ** .95 + .25
        n = r.randint(6, 9)
        for k in range(n):
            ang = (k + r.random() * .6) / n * 2 * math.pi
            L = reach * r.uniform(.75, 1.1); droop = r.uniform(.25, .55) * L * (1 - t * .5); wid = L * r.uniform(.22, .32)
            d = Vector((math.cos(ang), math.sin(ang), 0)); s = Vector((-d.y, d.x, 0))
            base = Vector((0, 0, z)); tip = base + d * L + Vector((0, 0, -droop))
            mid = base + d * L * .55 + Vector((0, 0, -droop * .3))
            th = .06 + .08 * L
            vs = [bm.verts.new(v) for v in (base + s * wid * .2, mid + s * wid * .5, tip, mid - s * wid * .5, base - s * wid * .2,
                                              base + Vector((0, 0, -th)), mid + Vector((0, 0, -th * 1.6)))]
            top = bm.faces.new((vs[0], vs[1], vs[2], vs[3], vs[4])); top.material_index = mats['snow']
            for a, b_, c in ((vs[4], vs[3], vs[6]), (vs[3], vs[2], vs[6]), (vs[2], vs[1], vs[6]), (vs[1], vs[0], vs[6]), (vs[0], vs[5], vs[6]), (vs[5], vs[4], vs[6])):
                f = bm.faces.new((a, b_, c)); f.material_index = mats['needles']
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    for m_ in (NEED, SNOWB, BARK): me.materials.append(m_)
    ob = bpy.data.objects.new(name, me)
    return ob

trees_col = bpy.data.collections.new('Trees'); sc.collection.children.link(trees_col)
for i, h in enumerate([11, 14, 17, 20, 23, 26]):
    t = make_spruce(f'spruce{i}', h, 100 + i); trees_col.objects.link(t); t.location = (0, 0, -500)
for lc in bpy.context.view_layer.layer_collection.children:
    if lc.collection == trees_col: lc.exclude = True  # only used as instances

# scatter trees with geometry nodes, driven by the forest attribute
gn = inner.modifiers.new('forest', 'NODES'); ng = bpy.data.node_groups.new('ForestScatter', 'GeometryNodeTree')
gn.node_group = ng
ng.interface.new_socket('Geometry', in_out='INPUT', socket_type='NodeSocketGeometry')
ng.interface.new_socket('Geometry', in_out='OUTPUT', socket_type='NodeSocketGeometry')
N, Lk = ng.nodes, ng.links
gi = N.new('NodeGroupInput'); go = N.new('NodeGroupOutput')
named_attr = N.new('GeometryNodeInputNamedAttribute'); named_attr.data_type = 'FLOAT'; named_attr.inputs['Name'].default_value = 'forest'
mul = N.new('ShaderNodeMath'); mul.operation = 'MULTIPLY'; mul.inputs[1].default_value = 1.0  # density factor is 0..1
Lk.new(named_attr.outputs['Attribute'], mul.inputs[0])
dist = N.new('GeometryNodeDistributePointsOnFaces'); dist.distribute_method = 'POISSON'
dist.inputs['Distance Min'].default_value = 2.6; dist.inputs['Density Max'].default_value = .06 * args.trees
Lk.new(gi.outputs[0], dist.inputs['Mesh']); Lk.new(mul.outputs['Value'], dist.inputs['Density Factor'])
coll = N.new('GeometryNodeCollectionInfo'); coll.inputs['Collection'].default_value = trees_col
coll.inputs['Separate Children'].default_value = True; coll.inputs['Reset Children'].default_value = True
inst = N.new('GeometryNodeInstanceOnPoints'); inst.inputs['Pick Instance'].default_value = True
rnd_i = N.new('FunctionNodeRandomValue'); rnd_i.data_type = 'INT'; rnd_i.inputs[4].default_value = 0; rnd_i.inputs[5].default_value = 5
rnd_r = N.new('FunctionNodeRandomValue'); rnd_r.data_type = 'FLOAT_VECTOR'; rnd_r.inputs['Min'].default_value = (0, 0, 0); rnd_r.inputs['Max'].default_value = (.06, .06, 6.283)
rnd_s = N.new('FunctionNodeRandomValue'); rnd_s.data_type = 'FLOAT'; rnd_s.inputs[2].default_value = .72; rnd_s.inputs[3].default_value = 1.15
Lk.new(dist.outputs['Points'], inst.inputs['Points']); Lk.new(coll.outputs['Instances'], inst.inputs['Instance'])
Lk.new(rnd_i.outputs[2], inst.inputs['Instance Index']); Lk.new(rnd_r.outputs[0], inst.inputs['Rotation']); Lk.new(rnd_s.outputs[1], inst.inputs['Scale'])
join = N.new('GeometryNodeJoinGeometry'); Lk.new(gi.outputs[0], join.inputs[0]); Lk.new(inst.outputs['Instances'], join.inputs[0])
Lk.new(join.outputs[0], go.inputs[0])

# ---------------------------------------------------------------- lifts near the run
tower_me = bpy.data.meshes.new('tower'); bm = bmesh.new(); bmesh.ops.create_cone(bm, cap_ends=True, segments=8, radius1=.55, radius2=.4, depth=1); bm.to_mesh(tower_me); bm.free()
steel = bpy.data.materials.new('Steel'); steel.use_nodes = True; steel.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (.08, .085, .1, 1); steel.node_tree.nodes['Principled BSDF'].inputs['Metallic'].default_value = .6
tower_me.materials.append(steel)
xmin, xmax, ymin, ymax = c0 * GM, c1 * GM, -r1 * GM, -r0 * GM
for e in osm['elements']:
    t = e.get('tags', {})
    if e.get('type') != 'way' or not t.get('aerialway') or t['aerialway'] in ('station', 'pylon') or not e.get('geometry'): continue
    P = [px_to_xy(*ll_to_px(g['lat'], g['lon'])) for g in e['geometry']]
    if not any(xmin < x < xmax and ymin < y < ymax for x, y in P): continue
    if t['aerialway'] in ('magic_carpet', 'rope_tow', 'platter', 't-bar', 'drag_lift'): continue
    S = resample(P, 4.0); Z = [z_at_xy(x, y) for x, y in S]
    for i in range(0, len(S), 32):
        x, y = S[i]; h = 11
        tw = bpy.data.objects.new('tower', tower_me); tw.location = (x, y, Z[i] + h / 2); tw.scale = (1, 1, h); sc.collection.objects.link(tw)
    cu = bpy.data.curves.new('cable', 'CURVE'); cu.dimensions = '3D'; cu.bevel_depth = .05
    for off in (-2.4, 2.4):
        sp = cu.splines.new('POLY'); sp.points.add(len(S) - 1)
        dx, dy = S[-1][0] - S[0][0], S[-1][1] - S[0][1]; L = math.hypot(dx, dy); nx, ny = -dy / L, dx / L
        for i, (x, y) in enumerate(S): sp.points[i].co = (x + nx * off, y + ny * off, max(Z[i] + 10.6, Z[i] + 4), 1)
    cob = bpy.data.objects.new('cable', cu); cob.data.materials.append(steel); sc.collection.objects.link(cob)

# ---------------------------------------------------------------- sky and sun (a clear mid-January morning)
world = bpy.data.worlds.new('World'); sc.world = world; world.use_nodes = True; wn = world.node_tree.nodes; wl = world.node_tree.links; wn.clear()
sky = wn.new('ShaderNodeTexSky')
SUN_EL, SUN_AZ = math.radians(22), math.radians(150)
try:
    sky.sky_type = 'NISHITA'; sky.sun_disc = False; sky.sun_elevation = SUN_EL; sky.sun_rotation = math.pi / 2 - SUN_AZ + math.pi; sky.altitude = 3000; sky.air_density = 1.6; sky.dust_density = .15; sky.ozone_density = 2.0
except Exception as ex: print('sky', ex)
bg = wn.new('ShaderNodeBackground'); bg.inputs['Strength'].default_value = .35
wo = wn.new('ShaderNodeOutputWorld'); wl.new(sky.outputs['Color'], bg.inputs['Color']); wl.new(bg.outputs['Background'], wo.inputs['Surface'])
sun_d = bpy.data.lights.new('Sun', 'SUN'); sun_d.energy = 4.2; sun_d.angle = math.radians(.6); sun_d.color = (1, .96, .9)
sun = bpy.data.objects.new('Sun', sun_d); sc.collection.objects.link(sun)
d = Vector((math.sin(SUN_AZ) * math.cos(SUN_EL), math.cos(SUN_AZ) * math.cos(SUN_EL), math.sin(SUN_EL)))
sun.rotation_euler = d.to_track_quat('Z', 'Y').to_euler()

# ---------------------------------------------------------------- camera along the run
cam_d = bpy.data.cameras.new('Cam'); cam_d.lens = 22; cam_d.clip_start = .3; cam_d.clip_end = 40000
cam = bpy.data.objects.new('Cam', cam_d); sc.collection.objects.link(cam); sc.camera = cam
cum = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(R, axis=0), axis=1))])
def at(s):
    s = min(max(s, 0), cum[-1]); i = min(np.searchsorted(cum, s), len(R) - 1); i = max(i, 1)
    f = (s - cum[i - 1]) / max(1e-6, cum[i] - cum[i - 1]); return R[i - 1] + (R[i] - R[i - 1]) * f
def cam_pose(s):
    """Skier-eye view with a slow carve; starts higher like a tee-box view and settles down."""
    p = at(s); a = at(s + 6); tan = (a - p) / max(1e-6, np.linalg.norm(a - p)); side = np.array([-tan[1], tan[0]])
    carve = math.sin(s / 48) * 6 * min(1, s / 120)
    x, y = p + side * carve
    rise = 1.9 + 30 * math.exp(-s / 70)
    z = max(z_at_xy(x, y), z_at_xy(*(p + tan * 8))) + rise
    look = at(s + 85); lz = z_at_xy(*look) + 3.0 + 12 * math.exp(-s / 70)
    return Vector((x, y, z)), Vector((look[0], look[1], lz))
def place(s):
    pos, look = cam_pose(s); cam.location = pos
    cam.rotation_euler = (look - pos).to_track_quat('-Z', 'Y').to_euler()

# compositing: distance haze from the mist pass
sc.view_layers[0].use_pass_mist = True
world.mist_settings.start = 250; world.mist_settings.depth = 7000; world.mist_settings.falloff = 'QUADRATIC'
sc.use_nodes = True; ct = sc.node_tree; ct.nodes.clear()
rl = ct.nodes.new('CompositorNodeRLayers'); comp = ct.nodes.new('CompositorNodeComposite')
mixn = ct.nodes.new('CompositorNodeMixRGB'); mixn.inputs[2].default_value = (.70, .78, .90, 1)
mp = ct.nodes.new('CompositorNodeMath'); mp.operation = 'MULTIPLY'; mp.inputs[1].default_value = .55
ct.links.new(rl.outputs['Mist'], mp.inputs[0]); ct.links.new(mp.outputs[0], mixn.inputs['Fac'])
ct.links.new(rl.outputs['Image'], mixn.inputs[1]); ct.links.new(mixn.outputs['Image'], comp.inputs['Image'])

OUTDIR = args.out if os.path.isabs(args.out) else f'{ROOT}/{args.out}'
os.makedirs(OUTDIR, exist_ok=True)
sc.render.image_settings.file_format = 'JPEG'; sc.render.image_settings.quality = 90
total_frames = int(RUN_LEN / args.speed * args.fps)
print('frames for the whole run:', total_frames)
json.dump({'run': args.run, 'length_m': RUN_LEN, 'frames': total_frames, 'fps': args.fps, 'speed': args.speed}, open(f'{OUTDIR}/info.json', 'w'))
if args.mode == 'stills':
    for k, frac in enumerate([.02, .25, .5, .8]):
        place(frac * RUN_LEN); sc.render.filepath = f'{OUTDIR}/still_{k + 1}.jpg'
        bpy.ops.render.render(write_still=True); print('wrote', sc.render.filepath, flush=True)
else:
    end = args.end or total_frames
    for fr in range(args.start, min(end, total_frames) + 1):
        place((fr - 1) / args.fps * args.speed); sc.render.filepath = f'{OUTDIR}/{fr:05d}.jpg'
        bpy.ops.render.render(write_still=True); print('frame', fr, flush=True)
