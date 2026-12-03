// Lightweight, closed 3D geometry for obstacle markers. Coordinates are in metres.
window.MobCrownModels = (() => {
  function outline(T, model) {
    const positions = [], indices = [];
    for (const part of model.children) {
      const geometry = part.geometry;
      const {position, normal} = geometry.attributes;
      const base = positions.length / 3;
      for (let i = 0; i < position.count; i++) {
        positions.push(position.getX(i) + .001 * normal.getX(i), position.getY(i) + .001 * normal.getY(i), position.getZ(i) + .001 * normal.getZ(i));
      }
      for (const i of geometry.index.array) indices.push(base + i);
    }
    const hull = new T.BufferGeometry();
    hull.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    hull.setIndex(indices);
    const shell = new T.Mesh(hull, new T.MeshBasicMaterial({color: 0x000000, side: 1}));
    shell.name = 'Crown outline';
    model.add(shell);
    return model;
  }
  const geometryCache = new WeakMap();
  function build(T, id) {
    const meshId = id;
    const packed = window.ParkCrownMeshes[id];
    const group = new T.Group();
    group.name = id === 'f31' ? 'Wheel Points' : 'Imperial Coping';
    const bytes = s => Uint8Array.from(atob(s),c=>c.charCodeAt(0)).buffer;
    if (!geometryCache.has(T)) geometryCache.set(T, new Map());
    const cache = geometryCache.get(T);
    packed.forEach(([material,coords,normals,indexSize,indices], slot) => {
      const [color,metal,rough] = material.split(',').map(Number);
      const key = meshId + '/' + slot;
      if (!cache.has(key)) {
        const g=new T.BufferGeometry();
        g.setAttribute('position',new T.Float32BufferAttribute(Float32Array.from(new Int16Array(bytes(coords)),v=>v/30000),3));
        g.setAttribute('normal',new T.Float32BufferAttribute(Float32Array.from(new Int8Array(bytes(normals)),v=>v/127),3));
        const Index=indexSize===2?Uint16Array:Uint32Array;
        g.setIndex(Array.from(new Index(bytes(indices))));
        cache.set(key, g);
      }
      const surface = new T.MeshStandardMaterial({color, metalness: metal/100, roughness: Math.max(.16, rough/100), side: T.DoubleSide});
      group.add(new T.Mesh(cache.get(key),surface));
    });
    return outline(T, group);
  }
  return { build };
})();
