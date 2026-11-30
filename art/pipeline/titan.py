"""Original 'abnormal giant': a Quaternius Man (CC0) rebuilt into a gaunt ~15 m figure with a loping, hunched sprint.
Design: sallow mottled skin, bald, long neck, arms past the knee, oversized hands, deep black eye sockets with pin-point
pale pupils, and a lipless grin of square teeth that splits open to bite. Ragged dark loincloth.
The proportions are baked into the rest skeleton (no bone scale at render time), so limbs keep their length in every pose."""
import bpy, math
from mathutils import Vector, Matrix, Quaternion
import lib, human

HEIGHT_M = 15.0
# (length along the bone, girth) per bone family. Man bones are stubs: the length scales the offset to the next joint.
STRETCH = {'UpperArm': (1.75, 0.8), 'LowerArm': (1.85, 0.75), 'UpperLeg': (1.45, 0.82), 'LowerLeg': (1.5, 0.75),
           'Neck': (2.0, 0.8), 'Abdomen': (1.3, 0.8), 'Torso': (1.1, 0.78)}
HAND_SCALE = 1.55   # the whole hand (palm, fingers, thumb) grows uniformly: big enough to close around a horse
HAND_KIDS = ('MiddleHand', 'Fingers', 'Thumb1', 'Thumb2')

SKIN_A, SKIN_B, SKIN_BLOTCH = (0.62, 0.53, 0.49), (0.72, 0.61, 0.56), (0.47, 0.36, 0.34)
CLOTH = (0.075, 0.055, 0.045)

# ---------------------------------------------------------------- build

def _skin_material(dims):
    m = bpy.data.materials.new('GiantSkin'); m.use_nodes = True
    nt = m.node_tree; b = nt.nodes['Principled BSDF']; L = nt.links.new
    tc = nt.nodes.new('ShaderNodeTexCoord')   # Generated = undeformed coordinates, so the mottling does not swim
    big = nt.nodes.new('ShaderNodeTexNoise'); big.inputs['Scale'].default_value = 3.0; big.inputs['Detail'].default_value = 4
    small = nt.nodes.new('ShaderNodeTexNoise'); small.inputs['Scale'].default_value = 18.0; small.inputs['Detail'].default_value = 6
    iso = nt.nodes.new('ShaderNodeVectorMath'); iso.operation = 'MULTIPLY'; iso.inputs[1].default_value = tuple(dims)  # undo the bbox stretch
    L(tc.outputs['Generated'], iso.inputs[0])
    L(iso.outputs[0], big.inputs['Vector']); L(iso.outputs[0], small.inputs['Vector'])
    tone = nt.nodes.new('ShaderNodeMix'); tone.data_type = 'RGBA'
    tone.inputs['A'].default_value = (*SKIN_A, 1); tone.inputs['B'].default_value = (*SKIN_B, 1); L(big.outputs['Fac'], tone.inputs['Factor'])
    blot_ramp = nt.nodes.new('ShaderNodeMapRange'); blot_ramp.inputs['From Min'].default_value = 0.55; blot_ramp.inputs['From Max'].default_value = 0.7
    L(small.outputs['Fac'], blot_ramp.inputs['Value'])
    blot = nt.nodes.new('ShaderNodeMix'); blot.data_type = 'RGBA'; blot.inputs['B'].default_value = (*SKIN_BLOTCH, 1)
    L(tone.outputs['Result'], blot.inputs['A']); L(blot_ramp.outputs['Result'], blot.inputs['Factor'])
    # cavities (armpits, under the ribs, between the fingers) go dark and ruddy: form without extra geometry
    ao = nt.nodes.new('ShaderNodeAmbientOcclusion'); ao.inputs['Distance'].default_value = 1.2; ao.samples = 8
    cav = nt.nodes.new('ShaderNodeMix'); cav.data_type = 'RGBA'; cav.blend_type = 'MULTIPLY'
    cav.inputs['B'].default_value = (0.45, 0.3, 0.28, 1)
    inv = nt.nodes.new('ShaderNodeMath'); inv.operation = 'SUBTRACT'; inv.inputs[0].default_value = 1.0
    L(ao.outputs['AO'], inv.inputs[1]); L(inv.outputs[0], cav.inputs['Factor']); L(blot.outputs['Result'], cav.inputs['A'])
    L(cav.outputs['Result'], b.inputs['Base Color'])
    bump = nt.nodes.new('ShaderNodeBump'); bump.inputs['Strength'].default_value = 0.25; bump.inputs['Distance'].default_value = 0.05
    L(small.outputs['Fac'], bump.inputs['Height']); L(bump.outputs['Normal'], b.inputs['Normal'])
    b.inputs['Roughness'].default_value = 0.62
    b.inputs['Subsurface Weight'].default_value = 0.25
    b.inputs['Subsurface Radius'].default_value = (1.0, 0.35, 0.2); b.inputs['Subsurface Scale'].default_value = 0.25
    b.inputs['Specular IOR Level'].default_value = 0.35
    return m

def _flat(name, rgb, rough=0.9, emit=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*rgb, 1); b.inputs['Roughness'].default_value = rough
    if emit:
        b.inputs['Emission Color'].default_value = (*rgb, 1); b.inputs['Emission Strength'].default_value = emit
    return m

def _bake_proportions(H):
    """Pose the stretch (no rotation), freeze it into the mesh, and make that pose the rest skeleton."""
    arm, body = H['arm'], H['body']
    if arm.animation_data: arm.animation_data.action = None
    for pb in arm.pose.bones:
        pb.location = (0, 0, 0); pb.rotation_quaternion = (1, 0, 0, 0); pb.scale = (1, 1, 1)
        pb.bone.inherit_scale = 'FULL' if pb.name.split('.')[0] in HAND_KIDS else 'NONE'
        key = pb.name.split('.')[0]
        if key in STRETCH: L, G = STRETCH[key]; pb.scale = (G, L, G)
        if key == 'Palm': pb.scale = (HAND_SCALE,) * 3
    bpy.context.view_layer.update()
    # the feet hang off the root bone, not the shin: move them to the new ankles before freezing
    for side in ('L', 'R'):
        lower, foot = arm.pose.bones[f'LowerLeg.{side}'], arm.pose.bones[f'Foot.{side}']
        ankle_local = lower.bone.matrix_local.inverted() @ foot.bone.head_local
        foot.matrix = Matrix.Translation(lower.matrix @ ankle_local) @ foot.bone.matrix_local.to_3x3().to_4x4()
        bpy.context.view_layer.update()
    with bpy.context.temp_override(object=body, active_object=body, selected_objects=[body]):
        bpy.ops.object.modifier_apply(modifier=[m for m in body.modifiers if m.type == 'ARMATURE'][0].name)
    bpy.context.view_layer.objects.active = arm; arm.select_set(True)
    bpy.ops.object.mode_set(mode='POSE'); bpy.ops.pose.armature_apply(selected=False); bpy.ops.object.mode_set(mode='OBJECT')
    for pb in arm.pose.bones:
        pb.bone.inherit_scale = 'FULL'; pb.scale = (1, 1, 1)
    mod = body.modifiers.new('Armature', 'ARMATURE'); mod.object = arm
    # ankle offsets in the new rest, for pinning the feet to the shins in every pose
    H['ankle'] = {s: arm.data.bones[f'LowerLeg.{s}'].matrix_local.inverted() @ arm.data.bones[f'Foot.{s}'].head_local for s in 'LR'}
    bpy.context.view_layer.update()

def build(mask=False):
    H = human.build(HEIGHT_M)
    arm, body = H['arm'], H['body']
    _bake_proportions(H)
    skin = _skin_material(body.dimensions / max(body.dimensions)); cloth = _flat('Loincloth', CLOTH, 1.0)
    for slot in body.material_slots:
        n = slot.material.name
        slot.material = cloth if n == 'Pants' else skin   # 'Eyes' also covers the shoes: bare feet, the face parts are added below
    import bmesh   # the glTF mesh is split per face (flat shading): weld it so the subdivision rounds it as one skin
    bm = bmesh.new(); bm.from_mesh(body.data); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4); bm.to_mesh(body.data); bm.free()
    sub = body.modifiers.new('Subdiv', 'SUBSURF'); sub.levels = sub.render_levels = 1
    lib.shade(body, 180)
    # normalise: the standing figure is exactly HEIGHT_M (Man_Standing starts crouched; Man_Idle frame 0 stands straight)
    lib.pose_blend(arm, [('Man_Idle', 0, 1)], prefix=human.PREFIX); pin_feet(H)
    lo, hi = mesh_z(H)
    k = HEIGHT_M / (hi - lo); H['rig'].scale = tuple(x * k for x in H['rig'].scale)
    bpy.context.view_layer.update()
    H['z0'] = {}
    add_face(H)
    return H

def mesh_z(H):
    dg = bpy.context.evaluated_depsgraph_get(); eo = H['body'].evaluated_get(dg); me = eo.to_mesh()
    zs = [(eo.matrix_world @ v.co).z for v in me.vertices]; eo.to_mesh_clear()
    return min(zs), max(zs)

def pin_feet(H):
    """Feet follow the shins (they are root children in the Man rig); the clip's foot rotation is kept."""
    arm = H['arm']
    for s in 'LR':
        lower, foot = arm.pose.bones[f'LowerLeg.{s}'], arm.pose.bones[f'Foot.{s}']
        rot = foot.matrix.to_3x3().normalized().to_4x4()
        foot.matrix = Matrix.Translation(lower.matrix @ H['ankle'][s]) @ rot
        bpy.context.view_layer.update()

# ---------------------------------------------------------------- face

def _head_frame(H):
    """World position of the Head bone and its orientation: local x = lateral, y = up the skull, z = out of the face."""
    arm = H['arm']; pb = arm.pose.bones['Head']
    q = arm.matrix_world.to_quaternion() @ pb.matrix.to_quaternion()
    return arm.matrix_world @ pb.head, q

def _head_box(H):
    """Bounds of the head mesh in the head frame (metres), from the vertices the Head bone drives."""
    body, arm = H['body'], H['arm']
    gi = body.vertex_groups['Head'].index
    # vertex groups are lost through the subdivision, so read the deformed base mesh with the modifier off
    sub = body.modifiers['Subdiv']; sub.show_viewport = False; bpy.context.view_layer.update()
    eo = body.evaluated_get(bpy.context.evaluated_depsgraph_get()); me = eo.to_mesh()
    p, q = _head_frame(H); qi = q.inverted()
    pts = [qi @ ((eo.matrix_world @ me.vertices[v.index].co) - p) for v in body.data.vertices if any(g.group == gi and g.weight > 0.6 for g in v.groups)]
    eo.to_mesh_clear(); sub.show_viewport = True; bpy.context.view_layer.update()
    lo = Vector([min(c[i] for c in pts) for i in range(3)]); hi = Vector([max(c[i] for c in pts) for i in range(3)])
    return lo, hi

def _blob(name, mat, segs=(16, 10)):
    import bmesh
    me = bpy.data.meshes.new(name); bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segs[0], v_segments=segs[1], radius=1.0); bm.to_mesh(me); bm.free()
    for p in me.polygons: p.use_smooth = True
    me.materials.append(mat)
    o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o); o.rotation_mode = 'QUATERNION'
    return o

def _box(name, mat):
    import bmesh
    me = bpy.data.meshes.new(name); bm = bmesh.new(); bmesh.ops.create_cube(bm, size=2.0); bm.to_mesh(me); bm.free()
    me.materials.append(mat)
    o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o); o.rotation_mode = 'QUATERNION'
    return o

def _surface(H, x, y, front):
    """Point and normal on the face at head-frame (x, y), found by a ray cast from in front of the face (head frame)."""
    from mathutils.bvhtree import BVHTree
    if 'bvh' not in H:
        H['bvh'] = BVHTree.FromObject(H['body'], bpy.context.evaluated_depsgraph_get())   # object space
    p, q = _head_frame(H); mw = H['body'].matrix_world; mi = mw.inverted(); qi = q.inverted()
    o = mi @ (p + q @ Vector((x, y, front + 3.0))); d = (mi.to_3x3() @ (q @ Vector((0, 0, -1)))).normalized()
    hit, nrm, _, _ = H['bvh'].ray_cast(o, d)
    if hit is None: return Vector((x, y, front)), Vector((0, 0, 1))
    return qi @ ((mw @ hit) - p), (qi @ (mw.to_3x3() @ nrm)).normalized()

def _facing(n, roll=0.0):
    """Rotation (head frame) that turns +z onto the surface normal n, with an optional roll about it."""
    return Vector((0, 0, 1)).rotation_difference(n) @ Quaternion(Vector((0, 0, 1)), math.radians(roll))

def add_face(H):
    """Face parts, fixed in the head frame and placed every frame from the Head bone: (object, f(k) -> centre, rotation,
    half size). k is the mouth opening (0 = closed grin, 1 = wide bite). Parts sit on the head surface (ray cast)."""
    lib.pose_blend(H['arm'], [('Man_Idle', 0, 1)], prefix=human.PREFIX); pin_feet(H)
    lo, hi = _head_box(H)
    W = (hi.x - lo.x) / 2; Hh = hi.y - lo.y; cx = (hi.x + lo.x) / 2
    socket = _flat('Socket', (0.012, 0.004, 0.004), 0.7)
    pupil = _flat('Pupil', (1.0, 0.9, 0.55), 0.3, emit=6.0)
    teeth = _flat('Teeth', (0.84, 0.78, 0.62), 0.4)
    maw = _flat('Maw', (0.05, 0.005, 0.006), 1.0)
    parts = []
    eye_y, eye_dx = lo.y + 0.56 * Hh, 0.36 * W
    for sx in (-1, 1):
        c, n = _surface(H, cx + sx * eye_dx, eye_y, hi.z)
        half = Vector((0.22 * W, 0.1 * Hh, 0.1 * W))
        rot = _facing(n, roll=-sx * 14)   # outer corners up: a fixed, unblinking glare
        parts.append((_blob('socket', socket), lambda k, c=c, n=n, rot=rot, half=half: (c - n * 0.45 * half.z, rot, half)))
        parts.append((_blob('pupil', pupil, (8, 6)), lambda k, c=c, n=n, rot=rot, half=half: (c + n * 0.48 * half.z, rot, Vector((0.045 * W,) * 3))))
    # a lipless grin almost ear to ear: one tooth per column, upper row fixed, lower row drops with the jaw
    mouth_y, cols, span = lo.y + 0.27 * Hh, 11, 0.64 * W
    th, tw = 0.075 * Hh, span / cols * 0.9
    for j in range(cols):
        x = cx - span + (j + 0.5) * 2 * span / cols
        c, n = _surface(H, x, mouth_y, hi.z); rot = _facing(n)
        bow = 0.015 * Hh * (1 - ((x - cx) / span) ** 2)   # the grin bows down in the middle
        parts.append((_box('maw', maw), lambda k, c=c, n=n, rot=rot, bow=bow: (c - n * 0.06 * W + Vector((0, -bow - 0.09 * Hh * k, 0)), rot, Vector((tw * 1.25, th * 0.9 + 0.11 * Hh * k, 0.08 * W)))))
        parts.append((_box('tooth_up', teeth), lambda k, c=c, n=n, rot=rot, bow=bow: (c + n * 0.004 * W + Vector((0, th * 0.55 - bow, 0)), rot, Vector((tw, th * 0.5, 0.03 * W)))))
        parts.append((_box('tooth_lo', teeth), lambda k, c=c, n=n, rot=rot, bow=bow: (c + n * 0.004 * W + Vector((0, -th * 0.55 - bow - 0.2 * Hh * k, -0.02 * W * k)), rot, Vector((tw * 0.9, th * 0.45, 0.03 * W)))))
    H['face'] = parts; H['mouth_open'] = 0.0; H['mouth_c'] = Vector((cx, mouth_y, hi.z))
    update_face(H)

def update_face(H):
    p, q = _head_frame(H); k = H['mouth_open']
    for o, f in H['face']:
        c, rot, half = f(k)
        o.location = p + q @ c; o.rotation_quaternion = q @ rot; o.scale = half

def mouth_pos(H):
    p, q = _head_frame(H)
    return p + q @ H['mouth_c']

# ---------------------------------------------------------------- run

RUN_PERIOD = 21.0   # Man_Run frames per stride (0 and 21 are the same pose)

def _base_run(H, t):
    arm = H['arm']
    lib.pose_blend(arm, [('Man_Run', t % RUN_PERIOD, 1)], prefix=human.PREFIX)
    # hunched, forward-thrown trunk and a lolling head: the odd part of the gait
    for b, d in (('Abdomen', -16), ('Torso', -22)): human.rotate_bone(arm, b, (1, 0, 0), d)
    human.rotate_bone(arm, 'Neck', (1, 0, 0), 30)
    human.rotate_bone(arm, 'Head', (0, 1, 0), 12)
    human.rotate_bone(arm, 'Head', (1, 0, 0), -8)
    # loose, half-open hands while running
    curl(H, 'R', 0.35); curl(H, 'L', 0.35)
    pin_feet(H)

def pose(S, i, n, clip='run'):
    H = S
    if clip not in H['z0']:  # ground the lowest point over the run cycle, or of the grab's first (standing) frame
        H['rig'].location = (0, 0, 0); bpy.context.view_layer.update()
        if clip == 'run': H['z0'][clip] = min((_base_run(H, k * RUN_PERIOD / 8), mesh_z(H)[0])[1] for k in range(8))
        else: H['feet0'] = None; _grab(H, 0, n); H['z0'][clip] = mesh_z(H)[0]
    H['rig'].location = (0, 0, -H['z0'][clip]); bpy.context.view_layer.update()
    if clip == 'run':
        _base_run(H, i * RUN_PERIOD / n); H['mouth_open'] = 0.15
    else:
        _grab(H, i, n)
    update_face(H)

# ---------------------------------------------------------------- hands

def curl(H, side, k):
    """Close the hand: k = 0 open, 1 fist. The finger block folds towards the thumb (bone z), the thumb folds over it (bone x)."""
    arm = H['arm']
    for name, ang, axis in ((f'Fingers.{side}', 120, 'Z'), (f'Thumb1.{side}', 40, 'X'), (f'Thumb2.{side}', 40, 'X')):
        pb = arm.pose.bones[name]
        pb.rotation_quaternion = pb.rotation_quaternion @ Quaternion(Vector((1, 0, 0)) if axis == 'X' else Vector((0, 0, 1)), math.radians(ang * k))
    bpy.context.view_layer.update()

def two_bone(arm, upper, lower, hand, target, pole):
    """Analytic two-bone reach: shoulder = head(upper), elbow = head(lower), wrist = head(hand). The segment lengths are
    fixed by the rest skeleton, so an out-of-reach target straightens the arm instead of stretching it."""
    S = human.wpos(arm, upper); E = human.wpos(arm, lower); W = human.wpos(arm, hand)
    L1 = (E - S).length; L2 = (W - E).length
    T = Vector(target); d = min(max((T - S).length, abs(L1 - L2) + 0.05), (L1 + L2) * 0.995)
    dirST = (T - S).normalized()
    a = (L1 * L1 + d * d - L2 * L2) / (2 * d); h = math.sqrt(max(L1 * L1 - a * a, 0))
    side = (Vector(pole) - dirST * Vector(pole).dot(dirST)).normalized()
    E2 = S + dirST * a + side * h
    W2 = S + dirST * d
    human.aim_bone(arm, upper, E2 - S)
    human.aim_bone(arm, lower, W2 - human.wpos(arm, lower))

def _keys(u, ks):
    """Smoothstep interpolation through [(u, value), ...]."""
    if u <= ks[0][0]: return ks[0][1]
    for (a, va), (b, vb) in zip(ks, ks[1:]):
        if u <= b:
            x = (u - a) / (b - a); x = x * x * (3 - 2 * x)
            if isinstance(va, tuple): return tuple(p + (q - p) * x for p, q in zip(va, vb))
            return va + (vb - va) * x
    return ks[-1][1]

# keys over u = i/(n-1): reach down, close the fist on the ground, lift, bring to the head, bite, chew
BEND = [(0, 0), (.33, 1.0), (.5, 1.0), (.62, .7), (.78, .25), (1.0, .2)]
# hand target in world metres (x right, y forward, z up); rest -> ground -> mid-lift; later keys follow the mouth
HAND = [(0, (0.6, 0.6, 6.5)), (.22, (0.55, 3.4, 2.6)), (.33, (0.45, 4.8, 0.6)), (.5, (0.45, 4.8, 0.6)), (.62, (0.5, 4.2, 4.5))]
TO_MOUTH = [(.62, 0.0), (.78, 1.0), (1.0, 1.0)]   # blend of the hand target from HAND to the point in front of the mouth
BITE = [(0, 0), (.78, 0), (.89, 1.0), (1.0, 0.25)]
MOUTH_OPEN = [(0, 0.1), (.62, 0.25), (.78, 0.7), (.89, 1.0), (.95, .15), (1.0, .55)]
CLOSE = [(0, 0.15), (.22, 0.0), (.33, 0.1), (.44, 1.0), (1.0, 1.0)]   # spread to reach, then the fist closes on the horse

def _grab(H, i, n):
    arm = H['arm']
    lib.pose_blend(arm, [('Man_Idle', 0, 1)], prefix=human.PREFIX)
    u = i / (n - 1)
    bend = _keys(u, BEND); bite = _keys(u, BITE)
    human.rotate_bone(arm, 'Abdomen', (1, 0, 0), -40 * bend)
    human.rotate_bone(arm, 'Torso', (1, 0, 0), -50 * bend)
    # head stays up while the trunk folds, so the face keeps looking ahead
    human.rotate_bone(arm, 'Neck', (1, 0, 0), 30 * bend)
    human.rotate_bone(arm, 'Head', (1, 0, 0), 18 * bend)
    # knees bend into a crouch so the hand reaches the track; the feet stay planted (see _plant)
    for s in 'LR':
        human.rotate_bone(arm, f'UpperLeg.{s}', (1, 0, 0), 38 * bend)
        human.rotate_bone(arm, f'LowerLeg.{s}', (1, 0, 0), -70 * bend)
    pin_feet(H); _plant(H)
    H['mouth_open'] = 0.0
    mouth0 = mouth_pos(H)
    front = mouth0 + Vector((0.25, 1.7, -0.9))   # the fist (with the horse) just below and in front of the teeth
    tgt = Vector(_keys(u, HAND)).lerp(front, _keys(u, TO_MOUTH))
    two_bone(arm, 'UpperArm.R', 'LowerArm.R', 'Palm.R', tgt, pole=Vector((0.6, 0.3, -1)))
    two_bone(arm, 'UpperArm.L', 'LowerArm.L', 'Palm.L', Vector((-1.0, 1.0 + 2.0 * bend, 5.5 - 3 * bend)), pole=Vector((-1, -0.3, -0.5)))
    human.rotate_bone(arm, 'Neck', (1, 0, 0), -24 * bite)
    human.rotate_bone(arm, 'Head', (1, 0, 0), -24 * bite)
    # palm turns down over the horse while reaching, then the fingers wrap it
    human.rotate_bone(arm, 'Palm.R', (0, 1, 0), 70 * _keys(u, [(0, 0), (.33, 1), (.62, 1), (.78, .3)]))
    curl(H, 'R', _keys(u, CLOSE)); curl(H, 'L', 0.4)
    pin_feet(H)
    H['mouth_open'] = _keys(u, MOUTH_OPEN)
    bpy.context.view_layer.update()

def _plant(H):
    """Keep the feet where they stood in the first grab frame: the crouch lowers the hips, so the whole figure drops."""
    rel = min(human.wpos(H['arm'], f'Foot.{s}').z for s in 'LR') - H['rig'].location.z   # feet height above the rig origin
    if H.get('feet0') is None: H['feet0'] = rel; return
    H['rig'].location.z -= rel - H['feet0']; bpy.context.view_layer.update()

def hand_world(H): return human.wpos(H['arm'], 'MiddleHand.R')  # centre of the palm / fist

def foot_ground(H):
    a = human.wpos(H['arm'], 'Foot.L'); b = human.wpos(H['arm'], 'Foot.R')
    return Vector(((a.x + b.x) / 2, (a.y + b.y) / 2, 0.0))

def frame_points(H):
    """World points the sheet maker projects into frame pixels: hand (palm centre) and ground (midpoint of the feet on the floor)."""
    return dict(hand_px=hand_world(H), ground_px=foot_ground(H))

def ground_anchor(S): return (0, 0, 0)
