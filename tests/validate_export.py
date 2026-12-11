"""Check an exported STL and 3MF plate from the packaged app."""
import sys
import zipfile
from pathlib import Path

import trimesh
from lxml import etree


def prepare(mesh):
    body = mesh.copy()
    body.merge_vertices(digits_vertex=5)
    body.remove_unreferenced_vertices()
    return body


def watertight_parts(mesh, expected):
    if isinstance(mesh, trimesh.Scene):
        pieces = [prepare(item) for item in mesh.geometry.values() if len(item.faces)]
        bodies = []
        for piece in pieces:
            bodies.extend(piece.split(only_watertight=False))
    else:
        bodies = prepare(mesh).split(only_watertight=False)
    solids = []
    for index, body in enumerate(bodies):
        if len(body.faces) < 4:
            continue
        if not body.is_watertight:
            raise SystemExit('body %s is not watertight (%s faces)' % (index, len(body.faces)))
        if body.volume <= 0:
            raise SystemExit('body %s has no volume' % index)
        if body.volume > 1:
            solids.append(body)
    needed = expected if expected is not None else 2
    if len(solids) < needed:
        raise SystemExit('expected at least %s solids, got %s from %s bodies' % (needed, len(solids), len(bodies)))
    return solids


def check_stl(path, expected):
    mesh = trimesh.load(path, file_type='stl', process=False)
    bodies = watertight_parts(mesh, expected)
    print('stl bodies=%s faces=%s' % (len(bodies), sum(len(body.faces) for body in bodies)))


def check_3mf(path, expected):
    archive = zipfile.ZipFile(path)
    names = set(archive.namelist())
    for required in ('[Content_Types].xml', '_rels/.rels', '3D/3dmodel.model'):
        if required not in names:
            raise SystemExit('3mf missing ' + required)
    rels = archive.read('_rels/.rels').decode('utf-8')
    if 'http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel' not in rels:
        raise SystemExit('3mf relationship type is wrong')
    model = archive.read('3D/3dmodel.model')
    root = etree.fromstring(model)
    ns = {'m': 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02'}
    if root.nsmap.get(None) != ns['m']:
        raise SystemExit('3mf model namespace is wrong')
    if root.get('unit') != 'millimeter':
        raise SystemExit('3mf unit is ' + str(root.get('unit')))
    objects = root.xpath('//m:resources/m:object', namespaces=ns)
    items = root.xpath('//m:build/m:item', namespaces=ns)
    ids = [obj.get('id') for obj in objects]
    item_ids = [item.get('objectid') for item in items]
    if expected is not None and len(objects) != expected:
        raise SystemExit('3mf objects=%s expected=%s' % (len(objects), expected))
    if len(objects) < 2 or len(items) < 2:
        raise SystemExit('3mf objects=%s items=%s' % (len(objects), len(items)))
    if sorted(ids) != sorted(item_ids):
        raise SystemExit('3mf build items do not match object ids: %s vs %s' % (ids, item_ids))
    scene = trimesh.load(path, file_type='3mf', process=False)
    bodies = watertight_parts(scene, None)
    centers = [body.centroid for body in bodies]
    gap = 0
    for i in range(len(centers)):
        for j in range(i + 1, len(centers)):
            gap = max(gap, abs(float(centers[i][0] - centers[j][0])) + abs(float(centers[i][1] - centers[j][1])))
    if gap < 5:
        raise SystemExit('exported parts are not separated: %s' % centers)
    print('3mf objects=%s items=%s bodies=%s gap=%.2f unit=millimeter' % (len(objects), len(items), len(bodies), gap))


if __name__ == '__main__':
    kind, path = sys.argv[1], sys.argv[2]
    expected = int(sys.argv[3]) if len(sys.argv) > 3 else None
    if not Path(path).is_file() or Path(path).stat().st_size < 200:
        raise SystemExit('missing export ' + path)
    if kind == 'stl':
        check_stl(path, expected)
    elif kind == '3mf':
        check_3mf(path, expected)
    else:
        raise SystemExit('unknown kind ' + kind)
