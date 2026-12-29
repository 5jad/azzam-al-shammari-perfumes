"""يولد صور الساعات والعلبة (Blender Cycles).
uv run --python 3.13 --with bpy python renders/render.py <scene> <out.png> [scale%] [samples]
"""
import math
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

HERE = Path(__file__).parent
scene_name, out = sys.argv[1], sys.argv[2]
scale = int(sys.argv[3]) if len(sys.argv) > 3 else 100
samples = int(sys.argv[4]) if len(sys.argv) > 4 else 160

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
col = scene.collection


# ---------- مواد ----------
def lin(h):
    c = [int(h[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c) + (1,)


def mat(name, color, metal=0.0, rough=0.5, aniso=0.0, coat=0.0, sheen=0.0, emit=0.0, bump=0.0, bump_scale=80):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = lin(color)
    b.inputs["Metallic"].default_value = metal
    b.inputs["Roughness"].default_value = rough
    b.inputs["Anisotropic"].default_value = aniso
    b.inputs["Coat Weight"].default_value = coat
    b.inputs["Coat Roughness"].default_value = 0.08
    b.inputs["Sheen Weight"].default_value = sheen
    if emit:
        b.inputs["Emission Color"].default_value = lin(color)
        b.inputs["Emission Strength"].default_value = emit
    if aniso:
        t = nt.nodes.new("ShaderNodeTangent")
        t.direction_type, t.axis = "RADIAL", "Z"
        nt.links.new(t.outputs[0], b.inputs["Tangent"])
    if bump:
        n = nt.nodes.new("ShaderNodeTexNoise")
        n.inputs["Scale"].default_value = bump_scale
        bp = nt.nodes.new("ShaderNodeBump")
        bp.inputs["Strength"].default_value = bump
        bp.inputs["Distance"].default_value = 0.02
        nt.links.new(n.outputs[0], bp.inputs["Height"])
        nt.links.new(bp.outputs[0], b.inputs["Normal"])
    return m


def crystal_mat():
    """زجاج رقيق: شفاف وية انعكاس خفيف، بدون تعتيم الـ refraction."""
    m = bpy.data.materials.new("crystal")
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    o = nt.nodes.new("ShaderNodeOutputMaterial")
    mix = nt.nodes.new("ShaderNodeMixShader")
    tr = nt.nodes.new("ShaderNodeBsdfTransparent")
    gl = nt.nodes.new("ShaderNodeBsdfGlossy")
    gl.inputs["Roughness"].default_value = 0.0
    fr = nt.nodes.new("ShaderNodeFresnel")
    fr.inputs["IOR"].default_value = 1.3
    nt.links.new(fr.outputs[0], mix.inputs[0])
    nt.links.new(tr.outputs[0], mix.inputs[1])
    nt.links.new(gl.outputs[0], mix.inputs[2])
    nt.links.new(mix.outputs[0], o.inputs[0])
    return m


STEEL = mat("steel", "#d9dcdc", 1, 0.09)
BRUSHED = mat("brushed", "#c6c9c9", 1, 0.3)
BRASS = mat("brass", "#d8ac5a", 1, 0.14)
DIAL = mat("dial", "#efeee8", 0.55, 0.34, aniso=0.85)
INK = mat("ink", "#23302c", 0, 0.4)
WHITE = mat("white", "#fbfaf6", 0, 0.5)
RESIN = mat("resin", "#17191a", 0, 0.42, bump=0.12, bump_scale=160)
RESIN_GLOSS = mat("resin_gloss", "#0b0c0d", 0, 0.12, coat=0.6)
LCD = mat("lcd", "#aebba6", 0, 0.35)
LCD_INK = mat("lcd_ink", "#141a15", 0, 0.5)
GREEN = mat("paper_green", "#0f3a2f", 0, 0.48, bump=0.18, bump_scale=220)
VELVET = mat("velvet", "#e9e2d0", 0, 0.9, sheen=0.7, bump=0.35, bump_scale=160)
SATIN = mat("satin", "#c99a45", 0.55, 0.3, sheen=0.3)
CRYSTAL = crystal_mat()


# ---------- أدوات هندسية ----------
def add(name, verts, faces, material, parent=None, bevel=0.0, smooth=False, solid=0.0):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], faces)
    me.validate()
    ob = bpy.data.objects.new(name, me)
    col.objects.link(ob)
    me.materials.append(material)
    if smooth:
        me.shade_smooth()
    if solid:
        s = ob.modifiers.new("s", "SOLIDIFY")
        s.thickness = solid
    if bevel:
        b = ob.modifiers.new("b", "BEVEL")
        b.width, b.segments, b.limit_method = bevel, 4, "ANGLE"
        b.harden_normals = True
        me.shade_smooth()
    ob.parent = parent
    return ob


def box(size, loc, material, parent=None, bevel=0.03, rot=None):
    x, y, z = (s / 2 for s in size)
    v = [(-x, -y, -z), (x, -y, -z), (x, y, -z), (-x, y, -z), (-x, -y, z), (x, -y, z), (x, y, z), (-x, y, z)]
    f = [(3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    ob = add("box", v, f, material, parent, bevel)
    ob.location = loc
    if rot:
        ob.rotation_euler = rot
    return ob


def prism(points, z0, z1, material, parent=None, bevel=0.03):
    n = len(points)
    v = [(x, y, z0) for x, y in points] + [(x, y, z1) for x, y in points]
    f = [tuple(reversed(range(n))), tuple(range(n, 2 * n))]
    f += [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)]
    return add("prism", v, f, material, parent, bevel)


def lathe(profile, material, parent=None, segs=192, sharp=math.radians(28)):
    v, f, k = [], [], len(profile)
    for i in range(segs):
        a = 2 * math.pi * i / segs
        v += [(r * math.cos(a), r * math.sin(a), z) for r, z in profile]
    for i in range(segs):
        j = (i + 1) % segs
        f += [(i * k + p, j * k + p, j * k + p + 1, i * k + p + 1) for p in range(k - 1)]
    ob = add("lathe", v, f, material, parent)
    ob.data.shade_smooth()
    ob.data.set_sharp_from_angle(angle=sharp)
    return ob


def disc(r, z, material, parent=None, segs=192):
    v = [(r * math.cos(2 * math.pi * i / segs), r * math.sin(2 * math.pi * i / segs), z) for i in range(segs)]
    return add("disc", v, [tuple(range(segs))], material, parent)


def empty(loc=(0, 0, 0), rot=(0, 0, 0), parent=None):
    e = bpy.data.objects.new("e", None)
    col.objects.link(e)
    e.location, e.rotation_euler, e.parent = loc, rot, parent
    return e


# داخل العلبة السوار ملفوف أضيق حتى ما يطلع من الحافة
STRAP_RADIUS = 1.45 if scene_name.startswith("hero") else 2.35


def strap_path(s, start=1.9, straight=0.35, radius=STRAP_RADIUS):
    """مسار السوار: مستقيم شوية، بعدين يلتف لجوه حول المخدة. يرجع (y, z, الميلان)."""
    if s < straight:
        return start + s, 0.0, 0.0
    a = (s - straight) / radius
    return start + straight + radius * math.sin(a), radius * (math.cos(a) - 1), a


# ---------- الساعات ----------
def dress_watch(root):
    lathe([(0, -0.42), (1.75, -0.42), (1.96, -0.3), (2.06, -0.08), (2.06, 0.12), (1.98, 0.2)], BRUSHED, root)
    lathe([(1.98, 0.2), (1.97, 0.26), (1.84, 0.41), (1.76, 0.43), (1.73, 0.4), (1.72, 0.16)], STEEL, root)
    lathe([(1.72, 0.3), (1.62, 0.13)], DIAL, root)
    disc(1.73, 0.13, DIAL, root)
    lathe([(1.74, 0.41), (1.6, 0.46), (1.2, 0.5), (0.6, 0.52), (0.001, 0.525)], CRYSTAL, root)
    for i in range(60):
        a = math.radians(i * 6)
        rot = (0, 0, -a)
        at = lambda r, z: (r * math.sin(a), r * math.cos(a), z)  # noqa: E731
        if i % 5:
            box((0.014, 0.07, 0.01), at(1.55, 0.136), INK, root, 0, rot)
        elif i == 0:
            for dx in (-0.065, 0.065):
                box((0.075, 0.36, 0.07), (dx, 1.33, 0.165), BRASS, root, 0.02)
        elif i != 15:
            box((0.075, 0.36, 0.07), at(1.33, 0.165), BRASS, root, 0.02, rot)
    # نافذة التاريخ
    box((0.40, 0.29, 0.03), (1.31, 0, 0.14), BRASS, root, 0.01)
    box((0.35, 0.24, 0.03), (1.31, 0, 0.146), WHITE, root, 0.005)
    t = bpy.data.curves.new("date", "FONT")
    t.body, t.size, t.align_x, t.align_y = "14", 0.2, "CENTER", "CENTER"
    t.materials.append(INK)
    o = bpy.data.objects.new("date", t)
    col.objects.link(o)
    o.location, o.parent = (1.31, 0, 0.164), root

    def hand(length, w, z, deg, m, tail=0.22):
        p = [(0, length), (w, length * 0.28), (w * 0.35, -tail), (-w * 0.35, -tail), (-w, length * 0.28)]
        # حافة وسطية مرفوعة حتى تلمع مثل العقارب الحقيقية
        v = [(x, y, z) for x, y in p] + [(0, length * 0.97, z + 0.004), (0, length * 0.28, z + 0.035), (0, -tail, z + 0.01)]
        f = [(0, 1, 6, 5), (1, 2, 7, 6), (0, 5, 6, 4), (4, 6, 7, 3), (0, 4, 3, 2, 1)]
        add("hand", v, f, m, root).rotation_euler = (0, 0, -math.radians(deg))

    hand(0.92, 0.085, 0.2, 10 * 30 + 4.6, BRASS)
    hand(1.42, 0.07, 0.245, 9.2 * 6, BRASS)
    box((0.016, 1.9, 0.012), (0, 0, 0), INK, empty((0, 0, 0.295), (0, 0, -math.radians(212)), root), 0).location = (0, 0.5, 0)
    lathe([(0.001, 0.33), (0.07, 0.325), (0.09, 0.3), (0.09, 0.2)], BRASS, root, 48)
    # التاج
    c = empty((2.05, 0, -0.02), (0, math.pi / 2, 0), root)
    lathe([(0.17, -0.1), (0.17, 0.03), (0.25, 0.04), (0.27, 0.07), (0.27, 0.27), (0.23, 0.31), (0.001, 0.32)], STEEL, c, 64)
    for i in range(36):
        a = 2 * math.pi * i / 36
        box((0.03, 0.022, 0.18), (0.268 * math.cos(a), 0.268 * math.sin(a), 0.17), STEEL, c, 0.006, (0, 0, a))
    # السوار
    for side in (0, math.pi):
        r = empty((0, 0, -0.12), (0, 0, side), root)
        prism([(-1.05, 1.45), (1.05, 1.45), (0.98, 2.2), (-0.98, 2.2)], -0.2, 0.18, BRUSHED, r, 0.06)
        for x in (-1.05, 1.05):
            box((0.26, 1.15, 0.42), (x, 1.75, -0.02), STEEL, r, 0.09, (-0.16, 0, 0))
        pitch, n = 0.37, 17
        for i in range(n):
            y, z, a = strap_path(0.38 + i * pitch)
            w = 0.94 - 0.012 * i
            e = empty((0, y, z), (-a, 0, 0), r)
            box((w * 0.78, 0.34, 0.24), (0, 0, 0.02), STEEL, e, 0.05)
            for s in (-1, 1):
                box((w * 0.58, 0.345, 0.21), (s * w * 0.69, 0.0, 0), BRUSHED, e, 0.045)


SEG = {"0": "abcdef", "1": "bc", "2": "abged", "3": "abgcd", "4": "fgbc", "5": "afgcd", "6": "afgedc", "7": "abc", "8": "abcdefg", "9": "abcdfg"}


def seven(ch, x, y, h, root, z):
    w, t = h * 0.5, h * 0.12
    H = [(-w / 2 + t * 0.35, 0), (-w / 2 + t, t / 2), (w / 2 - t, t / 2), (w / 2 - t * 0.35, 0), (w / 2 - t, -t / 2), (-w / 2 + t, -t / 2)]
    k = h / 2
    V = [(0, k / 2 - t * 0.35), (t / 2, k / 2 - t), (t / 2, -k / 2 + t), (0, -k / 2 + t * 0.35), (-t / 2, -k / 2 + t), (-t / 2, k / 2 - t)]
    pos = {"a": (0, k, H), "g": (0, 0, H), "d": (0, -k, H), "b": (w / 2, k / 2, V), "c": (w / 2, -k / 2, V), "f": (-w / 2, k / 2, V), "e": (-w / 2, -k / 2, V)}
    for s in SEG[ch]:
        dx, dy, shape = pos[s]
        pts = [(x + dx + px, y + dy + py, z) for px, py in shape]
        add("seg", pts, [tuple(reversed(range(6)))], LCD_INK, root)


def digital_watch(root):
    def octa(w, h, c):
        return [(-w + c, -h), (w - c, -h), (w, -h + c), (w, h - c), (w - c, h), (-w + c, h), (-w, h - c), (-w, -h + c)]

    prism(octa(1.95, 1.95, 0.55), -0.45, 0.22, RESIN, root, 0.12)
    prism(octa(1.72, 1.72, 0.5), 0.1, 0.4, RESIN, root, 0.07)
    prism(octa(1.5, 1.45, 0.42), 0.2, 0.43, STEEL, root, 0.03)
    prism(octa(1.44, 1.39, 0.4), 0.2, 0.445, RESIN_GLOSS, root, 0.012)
    box((2.36, 1.42, 0.02), (0, -0.05, 0.446), LCD, root, 0.008)
    z = 0.4585
    for ch, x in (("1", -0.94), ("0", -0.52), ("0", 0.06), ("8", 0.46)):
        seven(ch, x, -0.22, 0.62, root, z)
    for y in (-0.09, -0.36):
        box((0.065, 0.065, 0.002), (-0.22, y, z), LCD_INK, root, 0)
    for ch, x in (("3", 0.8), ("6", 1.02)):
        seven(ch, x, -0.36, 0.32, root, z)
    for ch, x in (("1", 0.8), ("4", 1.02)):
        seven(ch, x, 0.42, 0.24, root, z)
    box((2.2, 0.018, 0.002), (0, 0.22, z), LCD_INK, root, 0)
    for i in range(7):
        box((0.1, 0.05 if i != 3 else 0.14, 0.002), (-1.02 + i * 0.2, 0.42, z), LCD_INK, root, 0)
    for y in (1.02, -1.12):
        box((1.5, 0.035, 0.012), (0, y, 0.447), BRASS, root, 0.004)
    for x in (-1.98, 1.98):
        for y in (-0.85, 0.85):
            box((0.24, 0.42, 0.24), (x, y, -0.05), STEEL, root, 0.05)
    for side in (0, math.pi):
        r = empty((0, 0, -0.18), (0, 0, side), root)
        prism([(-1.32, 1.5), (1.32, 1.5), (1.12, 2.25), (-1.12, 2.25)], -0.2, 0.2, RESIN, r, 0.08)
        n, v, f = 60, [], []
        for i in range(n):
            y, z2, a = strap_path(0.2 + i * 0.105)
            w = 1.12 - 0.0045 * i
            nrm = (math.sin(a), math.cos(a))
            prof = [(-w, -0.13), (-w, 0.04), (-w + 0.07, 0.1), (-w + 0.28, 0.1), (-w + 0.34, 0.05), (w - 0.34, 0.05), (w - 0.28, 0.1), (w - 0.07, 0.1), (w, 0.04), (w, -0.13)]
            v += [(x, y + h * nrm[0], z2 + h * nrm[1]) for x, h in prof]
        k = 10
        for i in range(n - 1):
            f += [(i * k + p, i * k + p + 1, (i + 1) * k + p + 1, (i + 1) * k + p) for p in range(k - 1)]
        ob = add("strap", v, f, RESIN, r)
        ob.data.shade_smooth()
        ob.data.set_sharp_from_angle(angle=math.radians(25))
        for i in range(9):
            y, z2, a = strap_path(0.75 + i * 0.42)
            box((1.2, 0.1, 0.05), (0, y + 0.06 * math.sin(a), z2 + 0.06 * math.cos(a)), RESIN_GLOSS, r, 0.02, (-a, 0, 0))


WATCH = {"dress": dress_watch, "digital": digital_watch}


# ---------- العلبة ----------
def pillow(size, loc, material, parent=None, p=3.6):
    v, f, nu, nv = [], [], 96, 48
    pw = lambda x, e: math.copysign(abs(x) ** (2 / e), x)  # noqa: E731
    for j in range(nv + 1):
        t = -math.pi / 2 + math.pi * j / nv
        for i in range(nu):
            u = 2 * math.pi * i / nu
            v.append((size[0] / 2 * pw(math.cos(t), 2.6) * pw(math.cos(u), p), size[1] / 2 * pw(math.cos(t), 2.6) * pw(math.sin(u), p), size[2] / 2 * pw(math.sin(t), 2.6)))
    for j in range(nv):
        f += [(j * nu + i, j * nu + (i + 1) % nu, (j + 1) * nu + (i + 1) % nu, (j + 1) * nu + i) for i in range(nu)]
    ob = add("pillow", v, f, material, parent, smooth=True)
    ob.location = loc


BW, BL, BH = 7.8, 9.4, 3.4


def open_box(root):
    t = 0.32
    box((BW - 0.04, BL - 0.04, t), (0, 0, t / 2 + 0.01), GREEN, root, 0.05)
    for s in (-1, 1):
        box((t, BL - 2 * t + 0.02, BH), (s * (BW - t) / 2, 0, BH / 2), GREEN, root, 0.05)
        box((BW, t, BH), (0, s * (BL - t) / 2, BH / 2), GREEN, root, 0.05)
        box((0.08, BL - 2 * t, BH - 0.4), (s * ((BW - t) / 2 - 0.2), 0, BH / 2), VELVET, root, 0.02)
        box((BW - 2 * t, 0.08, BH - 0.4), (0, s * ((BL - t) / 2 - 0.2), BH / 2), VELVET, root, 0.02)
        # حافة ذهبية رفيعة
        box((0.05, BL - 2 * t + 0.06, 0.03), (s * (BW / 2 - t), 0, BH), BRASS, root, 0)
        box((BW - 2 * t + 0.06, 0.05, 0.03), (0, s * (BL / 2 - t), BH), BRASS, root, 0)
    box((BW - 0.7, BL - 0.7, 0.8), (0, 0, 0.7), VELVET, root, 0.15)
    pillow((4.9, 5.3, 3.4), (0, 0, 1.75), VELVET, root)


def ribbon(points, width, parent, axis=(0, 1, 0), taper=None):
    """شريط ساتان يمشي على نقاط، وعرضه بإتجاه axis."""
    pts, ax, v, f = [Vector(p) for p in points], Vector(axis), [], []
    for i, p in enumerate(pts):
        w = width * (taper(i / (len(pts) - 1)) if taper else 1)
        for k in range(7):
            u = k / 6 - 0.5
            v.append(p + ax * (w * u))
    for i in range(len(pts) - 1):
        f += [(i * 7 + k, i * 7 + k + 1, (i + 1) * 7 + k + 1, (i + 1) * 7 + k) for k in range(6)]
    ob = add("ribbon", v, f, SATIN, parent, smooth=True, solid=0.035)
    s = ob.modifiers.new("ss", "SUBSURF")
    s.levels = s.render_levels = 2
    return ob


def bow(root, loc, rot=0.0):
    e = empty(loc, (0, 0, rot), root)
    for s in (0, math.pi):
        r = empty((0, 0, 0), (0, 0, s + 0.12), e)
        loop = []
        for i in range(25):
            t = i / 24 * 2 * math.pi
            loop.append((1.28 * (1 - math.cos(t)), 0, 0.22 + 0.78 * math.sin(t) * -1 * (0.55 + 0.45 * math.sin(t / 2)) + 0.5 * (1 - math.cos(t)) / 2))
        ribbon(loop, 1.35, r, taper=lambda u: 0.36 + 0.64 * math.sin(math.pi * u) ** 0.7)
        q = empty((0, 0, 0), (0, 0, s - 0.75), e)
        tail = [(x, 0.12 * math.sin(x * 2.1), 0.3 * math.exp(-x * 1.2) + 0.09 + 0.09 * math.sin(x * 2.6) ** 2) for x in [i * 0.2 for i in range(15)]]
        ribbon(tail, 1.0, q, taper=lambda u: 0.4 + 0.6 * min(1, u * 1.8))
    pillow((0.78, 0.92, 0.72), (0, 0, 0.38), SATIN, e, 2.6)


def lid(root, h=1.5, bow_rot=0.35):
    """الغطا، أصله (0,0,0) بنص السطح العلوي."""
    w, l = BW + 0.22, BL + 0.22
    box((w, l, h), (0, 0, -h / 2), GREEN, root, 0.06)
    rw = 1.05
    ribbon([(0, y * l / 2, 0.025) for y in [-1.004 + i * 0.1004 for i in range(21)]], rw, root, (1, 0, 0))
    ribbon([(x * w / 2, 0, 0.045) for x in [-1.004 + i * 0.1004 for i in range(21)]], rw, root)
    for s in (-1, 1):
        ribbon([(0, s * (l / 2 + 0.025), -h * i / 6) for i in range(7)], rw, root, (1, 0, 0))
        ribbon([(s * (w / 2 + 0.025), 0, -h * i / 6) for i in range(7)], rw, root)
    bow(root, (0, 0, 0.05), bow_rot)


def card(loc, rot, w=3.3):
    m = bpy.data.materials.new("card")
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Roughness"].default_value = 0.6
    t = m.node_tree.nodes.new("ShaderNodeTexImage")
    t.image = bpy.data.images.load(str(HERE / "card.png"))
    m.node_tree.links.new(t.outputs[0], b.inputs["Base Color"])
    h = w * 2 / 3
    e = empty(loc, rot)
    box((w, h, 0.05), (0, 0, 0), WHITE, e, 0.008)
    ob = add("face", [(-w / 2, -h / 2, 0.027), (w / 2, -h / 2, 0.027), (w / 2, h / 2, 0.027), (-w / 2, h / 2, 0.027)], [(0, 1, 2, 3)], m, e)
    uv = ob.data.uv_layers.new()
    for i, c in enumerate([(0, 0), (1, 0), (1, 1), (0, 1)]):
        uv.data[i].uv = c


# ---------- إضاءة وكاميرا ----------
def light(loc, target, size, power, color="#ffffff"):
    l = bpy.data.lights.new("a", "AREA")
    l.shape, l.size, l.size_y, l.energy = "RECTANGLE", size[0], size[1], power
    l.color = lin(color)[:3]
    o = bpy.data.objects.new("a", l)
    col.objects.link(o)
    o.location = loc
    o.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()


def camera(loc, target, lens, res, up=None, fstop=0.0, shift=(0, 0)):
    c = bpy.data.cameras.new("c")
    c.lens, c.sensor_width, c.sensor_fit = lens, 36, "HORIZONTAL"
    c.shift_x, c.shift_y = shift
    o = bpy.data.objects.new("c", c)
    col.objects.link(o)
    fwd = (Vector(target) - Vector(loc)).normalized()
    if up:
        right = fwd.cross(Vector(up)).normalized()
        u = right.cross(fwd)
        o.matrix_world = Matrix.Translation(loc) @ Matrix((right, u, -fwd)).transposed().to_4x4()
    else:
        o.location, o.rotation_euler = loc, fwd.to_track_quat("-Z", "Y").to_euler()
    if fstop:
        c.dof.use_dof, c.dof.aperture_fstop = True, fstop
        c.dof.focus_distance = (Vector(target) - Vector(loc)).length
    scene.camera = o
    scene.render.resolution_x, scene.render.resolution_y = res


def ground(color, rough=0.7):
    g = mat("ground", color, 0, rough)
    add("ground", [(-90, -90, 0), (90, -90, 0), (90, 90, 0), (-90, 90, 0)], [(0, 1, 2, 3)], g)


def world(color, strength):
    w = bpy.data.worlds.new("w")
    w.use_nodes = True
    bg = w.node_tree.nodes["Background"]
    bg.inputs[0].default_value, bg.inputs[1].default_value = lin(color), strength
    scene.world = w


# ---------- المشاهد ----------
kind, _, look = scene_name.partition("-")
if kind in ("hero", "herowide"):
    ground("#0e382e", 0.6)
    world("#a9c0b7", 0.2)
    b = empty((0, 0, 0), (0, 0, math.radians(-7)))
    open_box(b)
    w = empty((0, 0, 3.8), (0, 0, 0), b)
    w.scale = (1.12, 1.12, 1.12)
    WATCH[look](w)
    L = empty((-6.7, 2.4, 5.0))
    L.rotation_euler = (math.radians(6), math.radians(-58), math.radians(14))
    lid(L, bow_rot=1.75)
    light((-9, 9, 18), (0, 0, 3), (10, 10), 3600, "#fff3df")
    light((13, 2, 10), (0, 0, 3), (3, 13), 1500)
    light((0, -15, 13), (0, -1, 2), (13, 3), 800, "#eef4ff")
    if kind == "hero":
        card((4.2, -5.35, 0.08), (0, 0, math.radians(10)), 3.5)
        camera((0.8, -11.5, 26), (-0.45, -0.85, 2.4), 60, (1200, 1200), fstop=2.8)
    else:
        card((5.9, -5.0, 0.08), (0, 0, math.radians(10)), 3.7)
        camera((0.8, -11.5, 26), (-0.3, -0.4, 2.4), 46, (1500, 1600), fstop=2.8)
elif kind == "product":
    ground("#eef0ec", 0.9)
    world("#ffffff", 0.3)
    WATCH[look](empty((0, 0, 4.75)))
    pillow((2.2, 4.8, 4.2), (0, 0, 2.2), mat("stand", "#eef0ec", 0, 0.8), None, 3.0)
    light((-9, 8, 17), (0, 0, 4), (7, 7), 3000, "#fff8ec")
    light((12, 2, 10), (0, 0, 4), (2, 14), 1500)
    light((-13, -4, 7), (0, 0, 4), (1.5, 12), 500)
    camera((0, -9, 30), (0, -0.2, 4.0), 96, (1200, 1350))
elif kind == "gift":
    ground("#eef0ec", 0.9)
    world("#ffffff", 0.3)
    b = empty((0, 0, 0), (0, 0, math.radians(24)))
    box((BW, BL, BH), (0, 0, BH / 2), GREEN, b, 0.05)
    lid(empty((0, 0, BH + 0.25), (0, 0, 0), b), bow_rot=math.radians(-28))
    card((5.0, -6.4, 0.6), (math.radians(16), 0, math.radians(-12)), 4.2)
    light((-10, 7, 18), (0, 0, 3), (9, 9), 4200, "#fff6e6")
    light((14, 0, 10), (0, 0, 3), (3, 13), 1500)
    light((0, -15, 9), (0, 0, 3), (12, 3), 700)
    camera((0.6, -21, 23), (0.7, -1.2, 1.6), 56, (1400, 1200), fstop=5)

scene.render.engine = "CYCLES"
c = scene.cycles
c.device, c.samples, c.use_denoising, c.denoiser = "CPU", samples, True, "OPENIMAGEDENOISE"
c.use_adaptive_sampling, c.adaptive_threshold = True, 0.02
c.max_bounces, c.caustics_reflective, c.caustics_refractive = 8, False, False
c.sample_clamp_indirect = 6
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"
scene.view_settings.exposure = 0.25 if kind in ("hero", "herowide") else 0.45
scene.render.resolution_percentage = scale
scene.render.image_settings.file_format = "PNG"
scene.render.filepath = str(Path(out).resolve())
bpy.ops.render.render(write_still=True)
