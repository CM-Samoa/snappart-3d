import fs from 'fs';
import path from 'path';
import vm from 'vm';

const out = path.resolve('tests/fixtures');
fs.mkdirSync(out, { recursive: true });

function writeBinaryStl(file, triangles) {
  const buffer = new ArrayBuffer(84 + triangles.length * 50);
  const view = new DataView(buffer);
  view.setUint32(80, triangles.length, true);
  triangles.forEach((tri, index) => {
    const base = 84 + index * 50;
    for (let v = 0; v < 3; v++) {
      view.setFloat32(base + 12 + v * 12, tri[v][0], true);
      view.setFloat32(base + 16 + v * 12, tri[v][1], true);
      view.setFloat32(base + 20 + v * 12, tri[v][2], true);
    }
  });
  fs.writeFileSync(file, Buffer.from(buffer));
}

function cylinder(radius, height, segments) {
  const tris = [];
  const ring = (z) => {
    const pts = [];
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      pts.push([Math.cos(a) * radius, Math.sin(a) * radius, z]);
    }
    return pts;
  };
  const bottom = ring(0);
  const top = ring(height);
  for (let i = 0; i < segments; i++) {
    const j = (i + 1) % segments;
    tris.push([bottom[i], top[i], top[j]]);
    tris.push([bottom[i], top[j], bottom[j]]);
    tris.push([[0, 0, height], top[j], top[i]]);
    tris.push([[0, 0, 0], bottom[i], bottom[j]]);
  }
  return tris;
}

function asciiStl(triangles, name) {
  const lines = ['solid ' + name];
  triangles.forEach((tri) => {
    lines.push('facet normal 0 0 0');
    lines.push(' outer loop');
    tri.forEach((v) => lines.push('  vertex ' + v.map((n) => n.toFixed(5)).join(' ')));
    lines.push(' endloop');
    lines.push('endfacet');
  });
  lines.push('endsolid ' + name);
  return lines.join('\n') + '\n';
}

writeBinaryStl(path.join(out, 'cylinder-binary.stl'), cylinder(10, 30, 24));
fs.writeFileSync(path.join(out, 'cylinder-ascii.stl'), asciiStl(cylinder(8, 18, 8), 'cylinder'));
fs.writeFileSync(path.join(out, 'wedge.obj'), [
  'o wedge',
  'v 0 0 0',
  'v 30 0 0',
  'v 0 20 0',
  'v 0 0 25',
  'f 1 2 3',
  'f 1 4 2',
  'f 1 3 4',
  'f 2 4 3',
  '',
].join('\n'));

const cube = (id) => `<object id="${id}" type="model"><mesh><vertices>` +
  '<vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/><vertex x="10" y="10" z="0"/><vertex x="0" y="10" z="0"/>' +
  '<vertex x="0" y="0" z="10"/><vertex x="10" y="0" z="10"/><vertex x="10" y="10" z="10"/><vertex x="0" y="10" z="10"/>' +
  '</vertices><triangles>' +
  '<triangle v1="0" v2="1" v3="2"/><triangle v1="0" v2="2" v3="3"/>' +
  '<triangle v1="4" v2="6" v3="5"/><triangle v1="4" v2="7" v3="6"/>' +
  '<triangle v1="0" v2="4" v3="5"/><triangle v1="0" v2="5" v3="1"/>' +
  '<triangle v1="3" v2="2" v3="6"/><triangle v1="3" v2="6" v3="7"/>' +
  '<triangle v1="1" v2="5" v3="6"/><triangle v1="1" v2="6" v3="2"/>' +
  '<triangle v1="0" v2="3" v3="7"/><triangle v1="0" v2="7" v3="4"/>' +
  '</triangles></mesh></object>';
const model = '<?xml version="1.0" encoding="UTF-8"?>' +
  '<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">' +
  '<resources>' + cube(1) + cube(2) + '</resources>' +
  '<build><item objectid="1"/><item objectid="2" transform="1 0 0 0 1 0 0 0 1 40 0 0"/></build></model>';

vm.runInThisContext('(function(){\n' + fs.readFileSync('public/vendor/fflate.min.js', 'utf8') + '\n}).call(globalThis);');
const files = {};
files['[Content_Types].xml'] = globalThis.fflate.strToU8('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>');
files['_rels/.rels'] = globalThis.fflate.strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>');
files['3D/3dmodel.model'] = globalThis.fflate.strToU8(model);
fs.writeFileSync(path.join(out, 'plate.3mf'), globalThis.fflate.zipSync(files));
console.log('fixtures written');
