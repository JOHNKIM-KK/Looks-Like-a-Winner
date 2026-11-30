"""Quaternius 'Man' (CC0) loaded as a rig in metres, heading +Y. Shared by the motorcycle rider and the giant."""
import bpy, math, os
from mathutils import Vector, Matrix
import lib

PREFIX = 'HumanArmature|'
BASE_HEIGHT = 4.8  # glb units, standing

def build(height_m=1.75, smooth_deg=None):
    """Load the Man rig at `height_m`. smooth_deg: smooth shading with edges sharper than this angle kept hard (None = flat)."""
    objs = lib.import_glb(os.path.join(lib.SRC, 'human', 'man.glb'))
    ico = [o for o in objs if o.name.startswith('Icosphere')]
    objs = [o for o in objs if o not in ico]
    for o in ico: bpy.data.objects.remove(o)
    arm = [o for o in objs if o.type == 'ARMATURE'][0]
    body = [o for o in objs if o.type == 'MESH'][0]
    root = [o for o in objs if o.name == 'RootNode'][0]
    rig = bpy.data.objects.new('HRIG', None); bpy.context.scene.collection.objects.link(rig)
    s = height_m / BASE_HEIGHT; rig.scale = (s, s, s); rig.rotation_euler = (0, 0, math.pi)
    root.parent = rig
    lib.shade(body, smooth_deg)
    return dict(rig=rig, arm=arm, body=body, scale=s)

def paint(body, colors, mask=False, mask_g=()):
    """colors: {Man material name: (rgb, roughness)}. In a mask render the materials in mask_g are G, the rest black."""
    for slot in body.material_slots:
        n = slot.material.name
        if mask:
            slot.material = lib.emission_mat('m_' + n, (0, 1, 0) if n in mask_g else (0, 0, 0))
        elif n in colors:
            rgb, rough = colors[n]
            b = slot.material.node_tree.nodes['Principled BSDF']
            b.inputs['Base Color'].default_value = (*rgb, 1); b.inputs['Roughness'].default_value = rough
            b.inputs['Metallic'].default_value = 0

def long_sleeves(body):
    """Silks have long sleeves: Skin faces driven mostly by the arm bones move to the Shirt material."""
    me = body.data; names = [m.name for m in me.materials]
    skin, shirt = names.index('Skin'), names.index('Shirt')
    arm_groups = {g.index for g in body.vertex_groups if g.name.split('.')[0] in ('UpperArm', 'LowerArm')}
    def army(vi):
        ws = me.vertices[vi].groups
        best = max(ws, key=lambda g: g.weight, default=None)
        return best is not None and best.group in arm_groups
    for p in me.polygons:
        if p.material_index == skin and all(army(v) for v in p.vertices): p.material_index = shirt

def add_helmet(H, mask=False, rgb=(0.5, 0.5, 0.5), height_m=1.72):
    """Jockey skull cap with a short peak, merged into the body mesh and 100% weighted to the Head bone. Faces +Y."""
    import bmesh
    arm, body = H['arm'], H['body']; bpy.context.view_layer.update(); bpy.context.scene.frame_set(0)
    k = height_m / 1.75   # the Head bone is only a stub at the neck; the skull sits ~0.1 m above it
    center = arm.matrix_world @ arm.data.bones['Head'].head_local + Vector((0, 0.005 * k, 0.098 * k)); r = 0.118 * k
    inv = body.matrix_world.inverted()
    bm = bmesh.new(); bm.from_mesh(body.data)
    dl = bm.verts.layers.deform.verify(); gi = body.vertex_groups['Head'].index
    if mask:
        m = lib.emission_mat('helm', (0, 1, 0))
    else:
        m = bpy.data.materials.new('Helmet'); m.use_nodes = True
        bs = m.node_tree.nodes['Principled BSDF']; bs.inputs['Base Color'].default_value = (*rgb, 1)
        bs.inputs['Roughness'].default_value = 0.32; bs.inputs['Coat Weight'].default_value = 0.4
    body.data.materials.append(m); mi = len(body.data.materials) - 1
    def add(verts, place):
        for v in verts: v.co = inv @ (center + place(v.co)); v[dl][gi] = 1.0
        for f in {f for v in verts for f in v.link_faces}: f.material_index = mi; f.smooth = True
    shell = bmesh.ops.create_uvsphere(bm, u_segments=20, v_segments=12, radius=1.0)['verts']
    add(shell, lambda c: Vector((c.x * r * 0.97, c.y * r * 1.12, max(c.z, -0.3) * r)))
    # the peak: a flat half-lens over the eyes, tipped down 12 degrees
    peak = bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=6, radius=1.0)['verts']
    tilt = Matrix.Rotation(math.radians(-12), 3, 'X')
    add(peak, lambda c: tilt @ Vector((c.x * r * 0.8, c.y * r * 0.7, c.z * r * 0.07)) + Vector((0, r * 0.8, -r * 0.24)))
    bm.to_mesh(body.data); bm.free()
    return body

def rotate_bone(arm, name, axis_world, deg, pivot='head'):
    """Rotate a pose bone about a WORLD axis through its head (pose is evaluated, so call after setting the base pose)."""
    pb = arm.pose.bones[name]
    aw = arm.matrix_world.to_3x3()
    ax = (aw.inverted() @ Vector(axis_world)).normalized()
    M = pb.matrix.copy(); p = M.translation.copy()
    R = Matrix.Translation(p) @ Matrix.Rotation(math.radians(deg), 4, ax) @ Matrix.Translation(-p)
    pb.matrix = R @ M
    bpy.context.view_layer.update()


def wpos(arm, bone, tail=False):
    pb = arm.pose.bones[bone]
    return arm.matrix_world @ (pb.tail if tail else pb.head)

def aim_bone(arm, bone, target_dir):
    """Rotate pose bone about its head so its head->tail direction points along target_dir (world)."""
    cur = (wpos(arm, bone, True) - wpos(arm, bone)).normalized()
    q = cur.rotation_difference(Vector(target_dir).normalized())
    ax, ang = q.to_axis_angle()
    if abs(ang) > 1e-6: rotate_bone(arm, bone, ax, math.degrees(ang))

def reach(arm, upper, lower, hand_tail_bone, target, pole=Vector((0, 0, -1))):
    """Two-bone analytic reach: bend the elbow/knee towards `pole`, hand (tail of lower bone) at `target`."""
    S = wpos(arm, upper); E = wpos(arm, lower); W = wpos(arm, lower, True)
    L1 = (E - S).length; L2 = (W - E).length
    T = Vector(target); d = min((T - S).length, (L1 + L2) * 0.999)
    dirST = (T - S).normalized()
    a = (L1 * L1 + d * d - L2 * L2) / (2 * d)
    h = math.sqrt(max(L1 * L1 - a * a, 0))
    side = (Vector(pole) - dirST * Vector(pole).dot(dirST)).normalized()
    E2 = S + dirST * a + side * h
    aim_bone(arm, upper, E2 - S)
    aim_bone(arm, lower, T - E2)
