"""Close-up look-dev render of one asset frame (not a sheet).
blender -b -P preview.py -- --asset bike --n 6 --frames 0,3 --yaw 0 --elev 24 --ppm 300 --canvas 900x700 --out DIR [--clip run] [--samples 32] [--target 0,0,0.8]"""
import sys, os, argparse, importlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy, lib

p = argparse.ArgumentParser()
p.add_argument('--asset', required=True); p.add_argument('--clip', default='')
p.add_argument('--n', type=int, required=True); p.add_argument('--frames', default='0')
p.add_argument('--yaw', type=float, default=0); p.add_argument('--elev', type=float, default=24)
p.add_argument('--ppm', type=float, default=300); p.add_argument('--canvas', default='900x700')
p.add_argument('--samples', type=int, default=32); p.add_argument('--target', default='0,0,0.8', help='x,y,z or bone:<name> (aim at a bone of S["arm"] in the first frame)')
p.add_argument('--out', required=True); p.add_argument('--mask', action='store_true')
a = p.parse_args(lib.argv())
W, H = map(int, a.canvas.split('x')); os.makedirs(a.out, exist_ok=True)
mod = importlib.import_module(a.asset)
lib.reset()
S = mod.build(mask=a.mask)
lib.setup_render(W, H, a.samples, mask=a.mask)
frames = [int(x) for x in a.frames.split(',')]
mod.pose(S, frames[0], a.n, a.clip) if a.clip else mod.pose(S, frames[0], a.n)
bpy.context.view_layer.update()
if a.target.startswith('bone:'):
    arm = S['arm'] if 'arm' in S else S['H']['arm']
    target = tuple(arm.matrix_world @ arm.pose.bones[a.target[5:]].head)
else:
    target = tuple(float(x) for x in a.target.split(','))
cam = lib.make_camera(a.elev, a.yaw, target, W, H, px_per_m=a.ppm)
if not a.mask:
    lib.make_light(cam)
    if hasattr(mod, 'after_light'): mod.after_light(S, cam)
for i in frames:
    mod.pose(S, i, a.n, a.clip) if a.clip else mod.pose(S, i, a.n)
    bpy.context.view_layer.update()
    lib.render_to(os.path.join(a.out, f'{a.asset}{a.clip}_y{int(a.yaw)}_f{i:02d}{"_mask" if a.mask else ""}.png'))
