"""Check an exported STL or 3MF for print-ready geometry."""
import json
import sys

import trimesh


def main():
    path = sys.argv[1]
    spec = json.loads(sys.argv[2])
    mesh = trimesh.load(path, force="mesh", process=False)
    if not isinstance(mesh, trimesh.Trimesh):
        raise SystemExit("file did not load as one mesh")
    mesh.merge_vertices(digits_vertex=5)
    mesh.remove_unreferenced_vertices()
    faces = len(mesh.faces)
    extents = [float(v) for v in mesh.bounding_box.extents]
    volume = float(mesh.volume)
    watertight = bool(mesh.is_watertight)
    winding = bool(mesh.is_winding_consistent)
    report = {
        "faces": faces,
        "extents": extents,
        "volume": volume,
        "watertight": watertight,
        "winding": winding,
    }
    if spec.get("watertight") and not watertight:
        raise SystemExit("mesh is not watertight " + json.dumps(report))
    if spec.get("winding") and not winding:
        raise SystemExit("normals are inconsistent " + json.dumps(report))
    if spec.get("min_faces") and faces < spec["min_faces"]:
        raise SystemExit("too few triangles " + json.dumps(report))
    if spec.get("max_faces") and faces > spec["max_faces"]:
        raise SystemExit("too many triangles " + json.dumps(report))
    if "extents" in spec:
        tol = float(spec.get("tol", 0.6))
        for index, expected in enumerate(spec["extents"]):
            if abs(extents[index] - float(expected)) > tol:
                raise SystemExit("extent mismatch " + json.dumps(report))
    if spec.get("volume_lt") is not None and not (volume < float(spec["volume_lt"])):
        raise SystemExit("volume did not shrink " + json.dumps(report))
    if spec.get("volume_gt") is not None and not (volume > float(spec["volume_gt"])):
        raise SystemExit("volume too small " + json.dumps(report))
    for point, expected in spec.get("contains", []):
        found = bool(mesh.contains([point])[0])
        if found != bool(expected):
            raise SystemExit("containment mismatch " + json.dumps({"point": point, "found": found, "report": report}))
    print(json.dumps(report))


if __name__ == "__main__":
    main()
