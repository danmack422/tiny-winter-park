"""Turn rendered frames into a flyover the site plays, then push it.

  python render/publish.py --run Cranmer --frames <folder with 00001.jpg...> [--crf 23] [--no-push]

Writes renders/<slug>.mp4, renders/<slug>.jpg (poster) and renders/<slug>.json
(timing + altitude track from the render's info.json), updates renders/index.json,
then commits and pushes so Vercel publishes it. Needs ffmpeg on PATH.
"""
import argparse, json, os, re, shutil, subprocess, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ap = argparse.ArgumentParser(); ap.add_argument('--run', required=True); ap.add_argument('--frames', required=True)
ap.add_argument('--crf', type=int, default=23); ap.add_argument('--no-push', action='store_true')
a = ap.parse_args()
slug = re.sub(r'[^a-z0-9]+', '-', a.run.lower()).strip('-')
info = json.load(open(os.path.join(a.frames, 'info.json')))
out = os.path.join(ROOT, 'renders'); os.makedirs(out, exist_ok=True)
mp4 = os.path.join(out, f'{slug}.mp4')
subprocess.run(['ffmpeg', '-y', '-framerate', str(info['fps']), '-i', os.path.join(a.frames, '%05d.jpg'),
                '-c:v', 'libx264', '-preset', 'slow', '-crf', str(a.crf), '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4], check=True)
mb = os.path.getsize(mp4) / 1e6
if mb > 95: sys.exit(f'{mp4} is {mb:.0f} MB; GitHub refuses files over 100 MB. Re-run with a higher --crf (e.g. 26).')
first = sorted(f for f in os.listdir(a.frames) if f.endswith('.jpg'))
shutil.copy(os.path.join(a.frames, first[min(len(first) - 1, 2 * info['fps'])]), os.path.join(out, f'{slug}.jpg'))
info.update(video=f'/renders/{slug}.mp4', poster=f'/renders/{slug}.jpg', mb=round(mb, 1))
json.dump(info, open(os.path.join(out, f'{slug}.json'), 'w'))
idx_p = os.path.join(out, 'index.json'); idx = json.load(open(idx_p)) if os.path.exists(idx_p) else {}
idx[a.run] = f'/renders/{slug}.json'; json.dump(idx, open(idx_p, 'w'), indent=1)
print(f'wrote {mp4} ({mb:.1f} MB)')
if not a.no_push:
    subprocess.run(['git', '-C', ROOT, 'add', 'renders'], check=True)
    subprocess.run(['git', '-C', ROOT, 'commit', '-m', f'Flyover video: {a.run}'], check=True)
    subprocess.run(['git', '-C', ROOT, 'pull', '--rebase'], check=True)
    subprocess.run(['git', '-C', ROOT, 'push'], check=True)
