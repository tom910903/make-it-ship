# Stylized character template (Make It Ship, G5): a blocky toy figure about 1.8 units tall standing on the origin, one box per
# part (a body, a head, two arms, two legs), each bound rigidly to its own bone, and three actions, idle, walk and jump, each
# stashed on its own NLA track, exported as <out>/character.glb. Copy it into the repository, change the sizes, poses and keys
# to fit the game's style, and run it with `mis 3d blender <the copy> --out <dir>`, which starts
# `blender --background --factory-startup --python-exit-code 1 --python <the copy> -- --out <dir>`: a failed assert or any
# other exception ends Blender with exit 1. The syntax stays Python 3.9 (no match statements, no parenthesized context
# managers, no X | Y annotations), since the plugin's tests parse it with python3.
#
# Needs Blender 4.4 or later (slotted actions).
# Checked against the Blender 5.3 API (4.4 to 5.2 not checked): it relies on these pages, read on 2026-12-03.
# - API (5.3), https://docs.blender.org/api/current/<page>.html: bpy.types.BlendDataObjects, bmesh.ops,
#   bpy.types.BlendDataArmatures, bpy.types.CollectionObjects, bpy.types.Scene, bpy.types.LayerObjects, bpy.ops,
#   bpy.ops.object, info_gotchas_armatures_and_bones, bpy.types.ArmatureEditBones, bpy.types.EditBone,
#   bpy.types.VertexGroups, bpy.types.VertexGroup, bpy.types.ObjectModifiers, bpy.types.ArmatureModifier,
#   bpy.types.Object, bpy.types.ID, bpy.types.BlendDataActions, bpy.types.Action, bpy.types.ActionSlots,
#   bpy.types.AnimData, bpy.types.bpy_struct, bpy.types.PoseBone, bpy_extras.anim_utils, bpy.types.NlaTracks,
#   bpy.types.NlaStrips, bpy.types.NlaStrip, bpy.types.NlaTrack, bpy.ops.export_scene, mathutils
# - Manual (5.3), https://docs.blender.org/manual/en/latest/<page>.html: advanced/command_line/arguments,
#   animation/armatures/bones/editing/extrude, modeling/modifiers/deform/armature, animation/armatures/skinning/parenting,
#   editors/dope_sheet/modes/action, addons/scene_gltf2
# - Release notes, https://developer.blender.org/docs/release_notes/: 4.4/python_api (assigning an action may leave no slot
#   assigned) and 5.0/python_api (Action.fcurves removed: F-Curves are read on the slot's channelbag)
#
# What the docs leave open (manual check 12, step 5, in the plugin's docs/manual-checks.md runs this on a real Blender).
# Source only means Blender's source or tests in the 5.3 release branch, not the docs.
# - [source only] mode_set in background mode: the docs only say to check poll() first; Blender's own
#   tests/python/bl_animation_keyframing.py enters Edit Mode this way under blender -b.
# - [source only] the skin needs both the Armature modifier and the armature as parent: the glTF exporter's
#   blender/exp/tree.py takes a mesh with an Armature modifier as skinned and wants the armature as its parent.
# - [source only] an NLA strip needs its slot and no mute: the exporter's blender/exp/animation/action.py skips a muted strip
#   and one with no slot; only tests/python/bl_animation_nla_strip.py shows that strips.new assigns a slot, so this sets it.
# - [source only] the identifier 'GLB': the export_scene page lists no export_format values since 4.1; the exporter's
#   io_scene_gltf2/__init__.py names 'GLB' first, as the default.
# - [not documented] the meaning of create_cube's size: the docs say only "Size of the cube."; read here as the edge length,
#   so a cube of size 1.0 scaled by a part's width, depth and height is that part's box.
# - [not documented] the space of PoseBone.location: read here as the bone's rest frame, where +Y runs from its head to its
#   tail, so +Y lifts the upright body bone and lowers a leg, which hangs from the hip; the poses lift the body this way and
#   raise the legs as it sinks, to keep the feet on the ground.
# - [inference] the axes of a new bone: one along Z keeps the world X axis as its own X, so a turn about X
#   (rotation_quaternion) swings an arm or a leg forward or back.
# - [inference] the armature stays at the origin with no transform, so a part parented to it with no parent inverse stays
#   in place; and clearing the active action once its NLA strip exists leaves what the manual's Stash leaves.
import argparse
import math
import os
import sys

import bmesh
import bpy
from bpy_extras import anim_utils
from mathutils import Matrix, Quaternion

# The figure faces -Y, so its left (.L) is on +X; Z is up and the feet stand on the origin.
HIP, NECK, TOP = 0.8, 1.4, 1.8  # joint heights: legs 0.8 long, body 0.6, head 0.4
LEG_X, ARM_X = 0.15, 0.4  # how far the legs and the arms sit from the middle
# part: (bone head, bone tail, box width (X) and depth (Y), parent bone). Each bone runs from the part's joint to its far end
# and the part's box runs along it; the body bone is the root, so it comes first.
PARTS = {
    "body": ((0, 0, HIP), (0, 0, NECK), (0.6, 0.3), None),
    "head": ((0, 0, NECK), (0, 0, TOP), (0.4, 0.4), "body"),
    "arm.L": ((ARM_X, 0, NECK), (ARM_X, 0, HIP), (0.18, 0.18), "body"),
    "arm.R": ((-ARM_X, 0, NECK), (-ARM_X, 0, HIP), (0.18, 0.18), "body"),
    "leg.L": ((LEG_X, 0, HIP), (LEG_X, 0, 0), (0.25, 0.25), "body"),
    "leg.R": ((-LEG_X, 0, HIP), (-LEG_X, 0, 0), (0.25, 0.25), "body"),
}

# A pose: bone -> (lift, swing), a bone left out at rest. lift moves the bone along its own Y, swing turns it about its own X
# in degrees (both readings are in the header): + lifts the body, lowers a leg and swings an arm or a leg back.
BREATH, CROUCH, JUMP = 0.02, 0.12, 0.5  # how far the body sinks or rises
STRIDE, ARM_SWING, ARMS_BACK, ARMS_UP = 25, 20, 40, 150  # degrees
STEP_DROP = HIP * (1 - math.cos(math.radians(STRIDE)))  # the hips drop so that both swung feet reach the ground


def sunk(depth):
    """The body sinks over the legs, which rise as far along their length, so the feet stay on the ground."""
    return {"body": (-depth, 0), "leg.L": (-depth, 0), "leg.R": (-depth, 0)}


LEFT_STEP = {"body": (-STEP_DROP, 0), "leg.L": (0, -STRIDE), "leg.R": (0, STRIDE),
             "arm.L": (0, ARM_SWING), "arm.R": (0, -ARM_SWING)}
RIGHT_STEP = {"body": (-STEP_DROP, 0), "leg.L": (0, STRIDE), "leg.R": (0, -STRIDE),
              "arm.L": (0, -ARM_SWING), "arm.R": (0, ARM_SWING)}
CROUCHED = {**sunk(CROUCH), "arm.L": (0, ARMS_BACK), "arm.R": (0, ARMS_BACK)}
RISEN = {"body": (JUMP, 0), "arm.L": (0, -ARMS_UP), "arm.R": (0, -ARMS_UP)}
# action: {frame: pose}
ACTIONS = {
    "idle": {1: {}, 21: sunk(BREATH), 41: {}},  # 40 frames: one slow breath
    "walk": {1: LEFT_STEP, 7: {}, 13: RIGHT_STEP, 19: {}, 25: LEFT_STEP},  # 24 frames: a step on each leg
    "jump": {1: {}, 8: CROUCHED, 16: RISEN, 24: CROUCHED, 31: {}},  # 30 frames: crouch, rise, land
}

# The arguments after -- are the script's (the command line arguments page); mis 3d blender passes --out <dir> there.
argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
parser = argparse.ArgumentParser(description="Build a stylized animated character as <out>/character.glb.")
parser.add_argument("--out", required=True, help="the folder for character.glb")
args = parser.parse_args(argv)
os.makedirs(args.out, exist_ok=True)

# 1. Empty the scene.
for ob in list(bpy.data.objects):
    bpy.data.objects.remove(ob, do_unlink=True)
scene = bpy.context.scene

# 2. The armature, one deforming bone per part. Edit bones exist only in Edit Mode: keep no reference to one past it.
arm = bpy.data.armatures.new("Rig")
rig = bpy.data.objects.new("Rig", arm)
scene.collection.objects.link(rig)
bpy.context.view_layer.objects.active = rig
rig.select_set(True)
if not bpy.ops.object.mode_set.poll():
    raise RuntimeError("mode_set cannot run here (its poll failed), so the bones cannot be made")
if bpy.ops.object.mode_set(mode='EDIT') != {'FINISHED'}:  # a cancelled operator raises nothing, as the export below notes
    raise RuntimeError("mode_set did not enter Edit Mode, so the bones cannot be made")
for name, (head, tail, _, parent) in PARTS.items():
    eb = arm.edit_bones.new(name)
    eb.head, eb.tail, eb.use_deform = head, tail, True  # head and tail apart: a zero-length bone is dropped on leaving
    if parent:
        eb.parent = arm.edit_bones[parent]
if bpy.ops.object.mode_set(mode='OBJECT') != {'FINISHED'}:
    raise RuntimeError("mode_set did not leave Edit Mode, so the bones are not written to the armature")
assert len(arm.bones) == len(PARTS), f"{len(arm.bones)} bones, not {len(PARTS)}"

# 3. One box per part, bound rigidly: all its vertices in its bone's vertex group at 1.0, an Armature modifier, the armature
#    as parent.
for name, (head, tail, (width, depth), _) in PARTS.items():
    center = [(h + t) / 2 for h, t in zip(head, tail)]
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.LocRotScale(center, None, (width, depth, abs(head[2] - tail[2]))))
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    scene.collection.objects.link(ob)
    vg = ob.vertex_groups.new(name=name)  # the Armature modifier moves a vertex group with the bone of the same name
    vg.add(list(range(len(me.vertices))), 1.0, 'REPLACE')
    mod = ob.modifiers.new("Armature", 'ARMATURE')
    mod.object = rig
    ob.parent = rig

# 4. idle, walk and jump: each an action with its own slot, every bone keyed at every key, then stashed on its own NLA track.
ad = rig.animation_data_create()
for act_name, keys in ACTIONS.items():
    act = bpy.data.actions.new(act_name)
    slot = act.slots.new(id_type='OBJECT', name=rig.name)
    ad.action = act
    ad.action_slot = slot  # assigning the action may leave no slot assigned
    assert ad.action_slot == slot, f"{act_name}: its slot is not assigned"
    for frame, pose in keys.items():
        for bone in PARTS:
            lift, swing = pose.get(bone, (0, 0))
            pb = rig.pose.bones[bone]
            pb.location = (0, lift, 0)
            pb.rotation_quaternion = Quaternion((1, 0, 0), math.radians(swing))  # a pose bone's rotation_mode is QUATERNION
            for path in ("location", "rotation_quaternion"):
                if not pb.keyframe_insert(path, frame=frame):  # the data path by position: 5.0 made it positional-only
                    raise RuntimeError(f"{act_name}: no key on {bone} {path} at frame {frame}")
    channels = anim_utils.action_get_channelbag_for_slot(act, slot)  # Action.fcurves is gone since 5.0
    assert channels is not None and len(channels.fcurves) > 0, f"{act_name}: no F-Curves for its slot"
    track = ad.nla_tracks.new()
    track.name = act_name  # glTF names the animation after the action, or after its track
    strip = track.strips.new(act_name, int(act.frame_range[0]), act)
    strip.action_slot = slot
    assert strip.action_slot == slot, f"{act_name}: its NLA strip has no slot"
    track.mute = True  # as the manual's Stash leaves the track; the strip itself stays unmuted
    ad.action = None

# 5. Export: each action on its own NLA track becomes a glTF animation.
result = bpy.ops.export_scene.gltf(filepath=os.path.join(args.out, "character.glb"), export_format='GLB',
                                   export_animations=True, export_animation_mode='ACTIONS')
if result != {'FINISHED'}:  # an operator cancelled without an error report raises nothing
    raise RuntimeError(f"the glTF export returned {result}")
