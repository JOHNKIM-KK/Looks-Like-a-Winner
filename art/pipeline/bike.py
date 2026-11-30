"""Motorcycle (CC0 'Cartoony Purple Motorcycle', AliceCassie, repainted, new wheels and exhaust) ridden by the jockey
(Quaternius Man in jockey colours: grey mannequin, silks and peaked cap in the lane colour, white breeches, black boots). Heading +Y."""
import bpy, bmesh, math, os
from mathutils import Vector
import lib, human

BIKE_SCALE = 2.0
WHEEL_R = 0.145
AXLES = {'WheelR': -0.40, 'WheelF': 0.30}  # y of the axle in model units (z = 0.14)
AXLE_Z = 0.14
CENTER_Y = -0.05                            # model-space point that becomes the anchor
SILK = (0.5, 0.5, 0.5)
SPIN_PER_FRAME = 67.5   # degrees per sheet frame: 6 x 67.5 = 9 x 45, so the 8 spokes loop; the shutter smears half of it

# Jockey colours, matched to public/jockey/ride_*: light grey mannequin, silks shaded in neutral grey for the lane tint.
JOCKEY = {'Skin': ((0.6, 0.6, 0.6), 0.6), 'Shirt': (SILK, 0.55), 'Pants': ((0.82, 0.81, 0.78), 0.7),
          'Socks': ((0.03, 0.03, 0.03), 0.35), 'Hair': ((0.6, 0.6, 0.6), 0.6), 'Eyes': ((0.05, 0.05, 0.05), 0.3)}

def _principled(name, rgb, rough, metal=0.0, coat=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*rgb, 1); b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal; b.inputs['Coat Weight'].default_value = coat
    return m

def _materials(mask):
    if mask:
        return {k: lib.emission_mat('mk_' + k, (0, 1, 0) if k == 'paint' else (0, 0, 0)) for k in ('paint', 'seat', 'engine', 'chrome', 'rubber', 'light', 'rim')}
    light = bpy.data.materials.new('headlight'); light.use_nodes = True; nt = light.node_tree; nt.nodes.clear()
    e = nt.nodes.new('ShaderNodeEmission'); e.inputs[0].default_value = (1.0, 0.86, 0.55, 1); e.inputs[1].default_value = 3.0
    o = nt.nodes.new('ShaderNodeOutputMaterial'); nt.links.new(e.outputs[0], o.inputs[0])
    return dict(
        paint=_principled('paint', SILK, 0.3, coat=1.0),     # tank and covers: neutral grey, tinted to the lane colour like the silks
        seat=_principled('seat', (0.02, 0.018, 0.016), 0.55),
        engine=_principled('engine', (0.16, 0.16, 0.17), 0.35, metal=1.0),   # gunmetal block, darker than the tinted tank
        chrome=_principled('chrome', (0.85, 0.85, 0.86), 0.12, metal=1.0),
        rubber=_principled('rubber', (0.025, 0.025, 0.025), 0.75),
        rim=_principled('rim', (0.6, 0.6, 0.62), 0.25, metal=1.0),
        light=light)

def _restyle(obj, M):
    """Strip the original wheels and assign new materials by part (the glb has three colours for everything)."""
    me = obj.data; names = [m.name for m in me.materials]
    slots = ['paint', 'seat', 'engine', 'chrome', 'light']
    bm = bmesh.new(); bm.from_mesh(me)
    def in_wheel(c): return any(math.hypot(c.y - yc, c.z - AXLE_Z) <= WHEEL_R + 0.012 and abs(c.x) <= 0.12 for yc in AXLES.values())
    wheel = [f for f in bm.faces if in_wheel(f.calc_center_median())]
    bmesh.ops.delete(bm, geom=wheel, context='FACES')
    for f in bm.faces:
        c = f.calc_center_median(); src = names[f.material_index]
        if src == 'Yellow': part = 'light'
        elif src == 'LightPurple': part = 'chrome' if c.y > 0.17 or c.z < 0.2 else 'paint'
        elif c.z > 0.25 and c.y < -0.12: part = 'seat'
        elif c.y > 0.27 and c.z > 0.35: part = 'chrome'   # headlight shell
        else: part = 'engine'
        f.material_index = slots.index(part)
    me.materials.clear()   # resets the face indices, so swap the slots before writing the new ones back
    for k in slots: me.materials.append(M[k])
    bm.to_mesh(me); bm.free()
    lib.shade(obj, 35)

def _wheel(name, M, disc):
    """Tyre, rim, 8 spokes, hub and (front) brake disc, axle along X, centred on the origin, model units."""
    parts = []
    def add(op, mat, **kw):
        op(**kw); o = bpy.context.active_object; o.data.materials.append(mat); parts.append(o); return o
    rot = (0, math.radians(90), 0)
    tyre = add(bpy.ops.mesh.primitive_torus_add, M['rubber'], major_radius=0.116, minor_radius=0.03, major_segments=40, minor_segments=12, rotation=rot)
    tyre.scale = (1.0, 1.0, 1.0); tyre.data.transform(__import__('mathutils').Matrix.Diagonal((1.0, 1.0, 1.35, 1.0)))  # wider tread (local z = axle)
    add(bpy.ops.mesh.primitive_torus_add, M['rim'], major_radius=0.088, minor_radius=0.009, major_segments=40, minor_segments=8, rotation=rot)
    add(bpy.ops.mesh.primitive_cylinder_add, M['rim'], radius=0.024, depth=0.07, vertices=16, rotation=rot)
    for k in range(8):
        a = k * math.pi / 4
        s = add(bpy.ops.mesh.primitive_cube_add, M['rim'], size=1.0, location=(0, math.cos(a) * 0.054, math.sin(a) * 0.054), rotation=(a, 0, 0))
        s.scale = (0.008, 0.07, 0.006)
    if disc: add(bpy.ops.mesh.primitive_cylinder_add, M['chrome'], radius=0.06, depth=0.006, vertices=32, location=(0.03, 0, 0), rotation=rot)
    for o in parts: o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.ops.object.join(); w = bpy.context.active_object; w.name = name
    for p in w.data.polygons: p.use_smooth = True
    w.data.set_sharp_from_angle(angle=math.radians(50))
    bpy.ops.object.select_all(action='DESELECT')
    return w

def _exhaust(M):
    """Chrome pipe from under the engine along the right side, ending in a silencer under the seat."""
    pts = [Vector((0.06, 0.14, 0.12)), Vector((0.085, -0.08, 0.09)), Vector((0.1, -0.28, 0.2)), Vector((0.1, -0.4, 0.27))]
    cu = bpy.data.curves.new('exhaust', 'CURVE'); cu.dimensions = '3D'; cu.bevel_depth = 0.016; cu.bevel_resolution = 3
    sp = cu.splines.new('BEZIER'); sp.bezier_points.add(len(pts) - 1)
    for bp, p in zip(sp.bezier_points, pts): bp.co = p; bp.handle_left_type = bp.handle_right_type = 'AUTO'
    o = bpy.data.objects.new('exhaust', cu); bpy.context.scene.collection.objects.link(o); cu.materials.append(M['chrome'])
    bpy.ops.mesh.primitive_cylinder_add(radius=0.03, depth=0.17, vertices=20, location=(0.1, -0.43, 0.29), rotation=(math.radians(90 - 22), 0, 0))
    can = bpy.context.active_object; can.data.materials.append(M['chrome']); lib.shade(can, 40)
    return [o, can]

def build(mask=False):
    objs = lib.import_glb(os.path.join(lib.SRC, 'motorcycle', 'moto.glb'))
    bike = [o for o in objs if o.type == 'MESH'][0]
    M = _materials(mask)
    _restyle(bike, M)
    wheels = {}
    for name, yc in AXLES.items():
        w = _wheel(name, M, disc=name == 'WheelF'); w.location = (0, yc, AXLE_Z); wheels[name] = w
    parts = [bike] + list(wheels.values()) + _exhaust(M)
    rig = bpy.data.objects.new('BRIG', None); bpy.context.scene.collection.objects.link(rig)
    for o in parts: o.parent = rig
    H = human.build(1.72, smooth_deg=75)
    human.long_sleeves(H['body'])
    human.paint(H['body'], JOCKEY, mask=mask, mask_g=('Shirt',))
    helmet = human.add_helmet(H, mask=mask, rgb=SILK, height_m=1.72)
    H['rig'].parent = rig
    rig.scale = (BIKE_SCALE,) * 3
    rig.location = (0, -CENTER_Y * BIKE_SCALE, 0)
    # the rider rig keeps its own scale relative to the bike rig: undo the bike scale
    H['rig'].scale = tuple(x / BIKE_SCALE for x in H['rig'].scale)
    sc = bpy.context.scene
    sc.render.use_motion_blur = not mask   # spinning wheels smear; nothing else is animated, so nothing else blurs
    sc.render.motion_blur_shutter = 0.5
    return dict(rig=rig, bike=bike, wheels=wheels, H=H, helmet=helmet)

def after_light(S, cam):
    lib.glossy_sky()

SEAT = Vector((0.0, -0.30, 0.285))   # model-space seat top
BARS = Vector((0.11, 0.17, 0.43))      # model-space grip (x is mirrored for the left hand)
PEG = Vector((0.07, -0.06, 0.17))

def bike_world(S, v):
    return S['rig'].matrix_world @ v

def pose_rider(S, bob=0.0, lean=80):
    H = S['H']; arm = H['arm']
    H['rig'].location = S.setdefault('rider_loc0', H['rig'].location.copy())
    lib.pose_blend(arm, [('Man_Sitting', 30, 1)], prefix=human.PREFIX)
    bpy.context.view_layer.update()
    hips = arm.matrix_world @ arm.pose.bones['Hips'].head
    target = bike_world(S, SEAT + Vector((0, -0.01, 0.065 + bob)))
    H['rig'].location += (target - hips) / S['rig'].scale[0]
    bpy.context.view_layer.update()
    # racing tuck: lean the trunk forward (about the world X axis; +y is forward, so a positive turn tips +z towards +y)
    for b, f in (('Abdomen', 0.45), ('Torso', 0.55)):
        human.rotate_bone(arm, b, (1, 0, 0), -lean * f)
    human.rotate_bone(arm, 'Neck', (1, 0, 0), lean * 0.75)
    human.rotate_bone(arm, 'Head', (1, 0, 0), lean * 0.25)
    for side, sx in (('L', -1), ('R', 1)):
        human.reach(arm, f'UpperArm.{side}', f'LowerArm.{side}', f'Palm.{side}', bike_world(S, Vector((sx * BARS.x, BARS.y, BARS.z))), pole=Vector((sx * 1.0, -0.3, -0.5)))
        human.reach(arm, f'UpperLeg.{side}', f'LowerLeg.{side}', f'Foot.{side}', bike_world(S, Vector((sx * PEG.x, PEG.y, PEG.z))), pole=Vector((sx * 0.35, 1, 0.2)))
    bpy.context.view_layer.update()

def _spin(S, i):
    """Keyframe the wheels around scene frame F so the shutter (centred on F) sees them turning."""
    sc = bpy.context.scene; F = 100 + i * 4
    for w in S['wheels'].values():
        w.animation_data_clear()
        for df in (-1, 0, 1):
            w.rotation_euler = (-math.radians((i + df) * SPIN_PER_FRAME), 0, 0)
            w.keyframe_insert('rotation_euler', index=0, frame=F + df)
        for fc in w.animation_data.action.fcurves if hasattr(w.animation_data.action, 'fcurves') else []:
            for kp in fc.keyframe_points: kp.interpolation = 'LINEAR'
    sc.frame_set(F)

def pose(S, i, n, clip='ride'):
    """Frame i of the n-frame loop: blurred wheel roll, a small suspension bob, and the rider's tuck breathing with it."""
    ph = 2 * math.pi * i / n
    S['bike'].location.z = 0.004 * math.sin(ph)
    pose_rider(S, bob=0.008 * math.sin(ph + 1.2) + 0.004 * math.sin(ph), lean=80 + 3 * math.sin(ph))
    _spin(S, i)
    bpy.context.view_layer.update()

def ground_anchor(S):
    return (0.0, 0.0, 0.0)
