"""Build a high-resolution elevation file for Tiny Winter Park from USGS 3DEP.

Runs on GitHub Actions (it needs internet access to USGS). It asks The National Map
for the sharpest DEM covering the resort (1 m lidar, else 1/9 arc-second ~3 m, else
1/3 arc-second ~10 m), reprojects and crops it to the site's exact Web Mercator box,
and writes it as a Terrarium-encoded PNG the browser decodes the same way as the
AWS terrain tiles.
"""
import json, math, os, subprocess, sys, urllib.parse, urllib.request
import numpy as np
from PIL import Image

BBOX = dict(s=39.842, w=-105.818, n=39.902, e=-105.722)   # keep in sync with js/data.js
TARGET_GROUND_M = float(os.environ.get('TARGET_M', '3'))  # ground metres per pixel
OUT = 'terrain'
DATASETS = [
    'Digital Elevation Model (DEM) 1 meter',
    'National Elevation Dataset (NED) 1/9 arc-second',
    'National Elevation Dataset (NED) 1/3 arc-second',
]

def merc(lat, lon):
    x = lon * 20037508.34 / 180
    y = math.log(math.tan((90 + lat) * math.pi / 360)) / (math.pi / 180) * 20037508.34 / 180
    return x, y

def tnm(dataset):
    q = urllib.parse.urlencode({
        'datasets': dataset, 'bbox': f"{BBOX['w']},{BBOX['s']},{BBOX['e']},{BBOX['n']}",
        'prodFormats': 'GeoTIFF', 'max': 200, 'outputFormat': 'JSON'})
    with urllib.request.urlopen('https://tnmaccess.nationalmap.gov/api/v1/products?' + q, timeout=120) as r:
        items = json.load(r).get('items', [])
    urls = [i['downloadURL'] for i in items if i.get('downloadURL', '').lower().endswith(('.tif', '.tiff'))]
    # oldest first: gdalwarp paints later sources on top, so the newest survey wins where two overlap
    items_by_url = {i['downloadURL']: i for i in items}
    urls.sort(key=lambda u: items_by_url[u].get('publicationDate', ''), reverse=False)
    return urls

def main():
    os.makedirs(OUT, exist_ok=True)
    chosen, urls = None, []
    for ds in DATASETS:
        try:
            urls = tnm(ds)
        except Exception as e:
            print('TNM query failed for', ds, e); urls = []
        print(ds, '->', len(urls), 'files')
        if urls:
            chosen = ds; break
    if not urls:
        sys.exit('No USGS elevation products found for the box')

    x0, y0 = merc(BBOX['s'], BBOX['w']); x1, y1 = merc(BBOX['n'], BBOX['e'])
    scale = 1 / math.cos(math.radians((BBOX['s'] + BBOX['n']) / 2))  # mercator metres per ground metre
    res = TARGET_GROUND_M * scale
    srcs = ['/vsicurl/' + u for u in urls]
    cmd = ['gdalwarp', '-overwrite', '-t_srs', 'EPSG:3857', '-te', str(x0), str(y0), str(x1), str(y1),
           '-tr', str(res), str(res), '-r', 'bilinear', '-dstnodata', '-9999', '-ot', 'Float32',
           '-multi', '-wo', 'NUM_THREADS=ALL_CPUS', '--config', 'GDAL_HTTP_MAX_RETRY', '5',
           '--config', 'CPL_VSIL_CURL_ALLOWED_EXTENSIONS', '.tif,.tiff', *srcs, '/tmp/dem.tif']
    print(' '.join(cmd[:12]), '...', len(srcs), 'sources')
    subprocess.run(cmd, check=True)

    from osgeo import gdal
    ds = gdal.Open('/tmp/dem.tif'); a = ds.GetRasterBand(1).ReadAsArray().astype('float64')
    bad = (a < -1000) | ~np.isfinite(a)
    if bad.any():
        print('filling', int(bad.sum()), 'nodata cells')
        good = a[~bad]; a[bad] = np.median(good)  # rare gaps at survey seams
    v = a + 32768
    r = np.floor(v / 256); g = np.floor(v - r * 256); b = np.floor((v - np.floor(v)) * 256)
    img = np.dstack([r, g, b]).clip(0, 255).astype('uint8')
    Image.fromarray(img, 'RGB').save(f'{OUT}/winter-park-dem.png', optimize=True)
    meta = dict(bbox=BBOX, width=int(a.shape[1]), height=int(a.shape[0]), groundMetersPerPixel=TARGET_GROUND_M,
                dataset=chosen, sources=len(urls), min=float(a.min()), max=float(a.max()), encoding='terrarium', projection='EPSG:3857')
    json.dump(meta, open(f'{OUT}/winter-park-dem.json', 'w'), indent=1)
    print(json.dumps(meta, indent=1))

if __name__ == '__main__':
    main()
