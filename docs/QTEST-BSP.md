# QTest maps: BSP version 23

FTE defines `BSPVERSIONQTEST` (23) but registers no loader for it, and no other Quake engine source we checked
reads it. Searching the web found no documented format or converter
(December 2026). The plan: convert version 23 to version 29 **in the browser at load time**, as
the shareware overlay is built, so QTest's files are never modified or redistributed.

The notes below were decoded from test1–test3 in QTest's `ID1.PAK`. "Confirmed" means it was
checked against counts or cross-references in all three maps; "to confirm" means not yet.

## Header

`int version (23)` and **14** lumps (offset, length) rather than 15. The header is 116 bytes; lump 1
starts at 116.

| # | Lump | Record | Notes |
|---|---|---|---|
| 0 | entities | text | Confirmed |
| 1 | planes | **28 bytes** | `float normal[3], dist; int type;` + 8 bytes, always zero. Types 0–5. Confirmed (test1: 728 planes, faces use up to 727) |
| 2 | miptex | as v29 | Confirmed (test1: 26 textures) |
| 3 | vertexes | 12 bytes | Confirmed |
| 4 | visibility | RLE bits | Presumed as v29 |
| 5 | nodes | **32 bytes** | `int planenum; short children[2]; float mins[3], maxs[3];` with **no face range**. Confirmed: every plane index and child is valid |
| 6 | faces | **24 bytes** | `short planenum, side; ushort X, Y; int firstedge, numedges; byte styles[4]; int lightofs;`. **X**: low 13 bits = miptex index (confirmed: at most count-1 in all three maps), top 3 bits = a mode 0–3 (perhaps rotation). **Y**: 2048 only on sky and `*lava` (a surface flag); also 16/32/48/64/160/224/240/256 (unknown, perhaps a shift or scale) |
| 7 | lighting | bytes | As v29 |
| 8 | clipnodes | 8 bytes | As v29 |
| 9 | leafs | ? | **Not 28-byte v29 leafs**: they hold float bounds (`contents`, then floats). Record size and fields still to decode |
| 10 | marksurfaces | short | As v29 |
| 11 | edges | 2 × ushort | As v29 (edge 0 is 0,0) |
| 12 | surfedges | **short** | 16-bit, signed (v29: int) |
| 13 | models | **56 bytes** | `float mins[3], maxs[3], origin[3]; int headnode[2], visleafs, firstface, numfaces;`, **two hulls**. Confirmed: test1's world has 1346 faces, then the brush models' runs follow on |

**There is no texinfo lump.** Texture axes must come from the face itself. The check is the lighting
lump: each face's lightmap size (w × h from its texture extents) must equal the gap to the next
face's lightofs. With QuakeEd's axial projection (no shift, scale 1):
- `floor(max/16) - floor(min/16) + 1`: 215 of 1264 lit faces in test1;
- `ceil(max/16) - floor(min/16) + 1`: **469 of 1264** (the best so far);
- by mode bits (X >> 13): mode 0 465/1233, mode 2 4/24, mode 1 0/7.

So the axes or shifts differ from QuakeEd's for most faces. Y (16–256 values) may be a shift, and
the mode bits a rotation; neither is decoded yet. `tools/qtest/probe.py` runs these checks.

## Status (December 2026)

Stopped here; it is open-ended reverse engineering. Still to decode:
- texture axes and shifts (the lightmap check above is the measure);
- the leaf record;
- the third hull (v23 has two; the converter would give hull 2 the player hull's tree).

The converter waits on those.

## Converting to v29

1. **texinfo.** One v29 texinfo per distinct (axis from the plane normal, sofs, tofs, miptex):
   `vecs` from the axial base for that normal, offsets = shifts, flags 0 (sky and water special
   by name, as v29).
2. **planes.** Keep normal, dist, type; drop the extra 8 bytes.
3. **faces.** To 20 bytes with the new texinfo index (miptex = X & 0x1fff); surfedges widened to int.
4. **nodes.** v29 nodes need `firstface, numfaces`, with each node's faces contiguous. Each face
   goes to the node whose plane it lies on: the lowest common ancestor of the leafs that list it
   (via marksurfaces) whose planenum matches. Then faces are renumbered node by node, and
   marksurfaces, models' face ranges and the face→texinfo table are remapped. Bounds become shorts.
5. **models**: 56 → 64 bytes, headnode[2] and [3] from the player hull's. Leafs to the v29 layout
   once decoded. Clipnodes, edges, vertexes, vis, lighting and entities are copied as they are.

## Checks

- **Lightmaps.** For each face, extents from the derived texinfo give the lightmap size. Each
  face's lightofs plus that size must fit the lighting lump and not overlap the next face.
- **Rendering.** Headless screenshots of test1–test3 from their spawn points, checked by eye for
  texture alignment.
- **Collision and bots.** Clipnodes are unchanged, so movement and the bots' nav mesh should work
  as they do on v29 maps.
