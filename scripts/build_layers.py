"""Bake Tiny Winter Park's map layers into the repo (runs on GitHub Actions).

- terrain/winter-park-forest.png: where the trees are, traced from USGS aerial
  imagery and aligned 1:1 with the elevation grid (white = forest).
- terrain/winter-park-osm.json: lifts, runs, rail, buildings and peaks from
  OpenStreetMap, so the site no longer waits on Overpass.
- terrain/debug/imagery.jpg: a small copy of the imagery, for tuning.
"""
import io, json, math, os, time, urllib.parse, urllib.request
import numpy as np
from PIL import Image, ImageFilter

BBOX = dict(s=39.842, w=-105.818, n=39.902, e=-105.722)
Z = 16
OUT = 'terrain'
UA = {'User-Agent': 'tiny-winter-park map builder (github actions)'}


def tx(lon, z):
    return (lon + 180) / 360 * 2 ** z


def ty(lat, z):
    r = math.radians(lat)
    return (1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * 2 ** z


def get(url, tries=4, timeout=60):
    for k in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout) as r:
                return r.read()
        except Exception:
            if k == tries - 1:
                raise
            time.sleep(2 + 3 * k)


def imagery():
    fx0, fx1, fy0, fy1 = tx(BBOX['w'], Z), tx(BBOX['e'], Z), ty(BBOX['n'], Z), ty(BBOX['s'], Z)
    X0, X1, Y0, Y1 = int(fx0), int(fx1), int(fy0), int(fy1)
    full = Image.new('RGB', ((X1 - X0 + 1) * 256, (Y1 - Y0 + 1) * 256))
    src = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}'
    for x in range(X0, X1 + 1):
        for y in range(Y0, Y1 + 1):
            full.paste(Image.open(io.BytesIO(get(src.format(z=Z, x=x, y=y)))).convert('RGB'), ((x - X0) * 256, (y - Y0) * 256))
    box = ((fx0 - X0) * 256, (fy0 - Y0) * 256, (fx1 - X0) * 256, (fy1 - Y0) * 256)
    return full.crop(tuple(int(round(v)) for v in box))


def main():
    os.makedirs(OUT + '/debug', exist_ok=True)
    meta = json.load(open(OUT + '/winter-park-dem.json'))
    W, H = meta['width'], meta['height']
    img = imagery()
    print('imagery', img.size)
    img.resize((1400, int(1400 * img.size[1] / img.size[0]))).save(OUT + '/debug/imagery.jpg', quality=82)
    a = np.asarray(img.resize((W, H), Image.LANCZOS)).astype('float32')
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    lum = .3 * r + .59 * g + .11 * b
    # conifer canopy in these summer aerials is dark and green-leaning; grassy runs and meadows are brighter.
    # 68 sits just under the photo's median brightness and separates runs from forest cleanly (checked by eye).
    forest = (lum < 68) & (g >= r * .85)
    m = Image.fromarray((forest * 255).astype('uint8')).filter(ImageFilter.MedianFilter(5))
    m.save(OUT + '/winter-park-forest.png', optimize=True)
    print('forest share', float(np.asarray(m).mean() / 255))

    bb = f"{BBOX['s']},{BBOX['w']},{BBOX['n']},{BBOX['e']}"
    q = (f'[out:json][timeout:90];(way["aerialway"]({bb});way["piste:type"="downhill"]({bb});way["railway"="rail"]({bb});'
         f'way["building"](39.878,-105.775,39.895,-105.750);node["amenity"~"restaurant|cafe|bar|pub"]["name"]({bb});'
         f'node["natural"="peak"]["name"]({bb}););out body geom;')
    for u in ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter']:
        try:
            d = json.loads(get(u + '?' + urllib.parse.urlencode({'data': q}), tries=2, timeout=120))
            if d.get('elements'):
                json.dump(d, open(OUT + '/winter-park-osm.json', 'w'), separators=(',', ':'))
                print('osm elements', len(d['elements']), 'from', u)
                break
        except Exception as e:
            print('overpass failed', u, e)


if __name__ == '__main__':
    main()
