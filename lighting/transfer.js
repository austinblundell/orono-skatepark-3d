// The survey remains the source of positions, normals and primary UVs. Secondary
// UVs are supplied separately so the source GLBs stay useful in other viewers.
window.ParkLight = (() => {
  'use strict';
  async function texture(T, url, options = {}) {
    const t = await new T.TextureLoader().loadAsync(url);
    // Cap secondary texture dimensions to the active device tier's VRAM budget
    // while retaining the original survey UVs.
    const pic = t.image;
    const maxDim = options.maxDim !== undefined
      ? options.maxDim
      : (window.__parkQuality?.maxTex || (matchMedia('(pointer: coarse) and (max-width: 1024px)').matches ? 2048 : 0));
    const size = pic ? Math.max(pic.width || 0, pic.height || 0) : 0;
    if (maxDim && size > maxDim) {
      if (window.ParkQuality?.downscaleImage) {
        t.image = await window.ParkQuality.downscaleImage(pic, maxDim);
      } else {
        const scaled = document.createElement('canvas');
        scaled.width = Math.round(pic.width * maxDim / size);
        scaled.height = Math.round(pic.height * maxDim / size);
        const ctx = scaled.getContext('2d');
        if (ctx) {
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(pic, 0, 0, scaled.width, scaled.height);
          t.image = scaled;
        }
      }
    }
    t.colorSpace = options.srgb ? T.SRGBColorSpace : T.NoColorSpace;
    t.flipY = false;
    if (options.tile) t.wrapS = t.wrapT = T.RepeatWrapping;
    t.anisotropy = options.anisotropy || 1;
    if (options.noMips) {
      t.generateMipmaps = false;
      t.minFilter = T.LinearFilter;
    }
    t.needsUpdate = true;
    return t;
  }
  async function load(T, prefix, atlasUrl = prefix + '-light.webp', options = {}) {
    const [coords, illumination] = await Promise.all([
      fetch(prefix + '.uv.gz').then(async response => {
        if (!response.ok) throw Error('Missing light coordinates');
        const packed = new Uint8Array(await response.arrayBuffer());
        return packed[0] === 0x1f && packed[1] === 0x8b
          ? new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
          : packed.buffer;
      }),
      texture(T, atlasUrl, options),
    ]);
    return {
      illumination,
      bind(model) {
        const meshes = [];
        model.traverse(mesh => { if (mesh.isMesh) meshes.push(mesh); });
        let pointer = 0;
        const next = (n, Type = Uint32Array) => {
          const chunk = new Type(coords, pointer, n);
          pointer += chunk.byteLength;
          return chunk;
        };
        const [magic, count, records] = next(3);
        if (magic !== 0x3155564d || count !== meshes.length) throw Error('Light coordinates belong to a different model');
        const entries = [];
        for (let i = 0; i < records; ++i) {
          const [id, vertices, corners, seams, patches] = next(5);
          const mesh = meshes[id], g = mesh.geometry;
          if (g.attributes.position.count !== vertices || (g.index?.count ?? vertices) !== corners)
            throw Error('Light coordinates out of sync at primitive ' + id);
          const uv = next((vertices + seams) * 2, Uint16Array);
          const copy = next(seams), change = next(patches), value = next(patches);
          entries.push({ mesh, vertices, corners, uv, copy, change, value });
        }
        if (pointer !== coords.byteLength) throw Error('Malformed light coordinates');
        // Only duplicate vertices on a UV seam. Preserve quantized/interleaved
        // glTF attributes byte-for-byte, even on meshopt-decoded meshes.
        for (const {mesh, vertices, corners, uv, copy, change, value} of entries) {
          const src = mesh.geometry;
          const nextGeo = new T.BufferGeometry();
          if (copy.length) {
            for (const [key, attr] of Object.entries(src.attributes)) {
              const width = attr.itemSize;
              const stride = attr.isInterleavedBufferAttribute ? attr.data.stride : width;
              const start = attr.isInterleavedBufferAttribute ? attr.offset : 0;
              const target = new attr.array.constructor((vertices + copy.length) * width);
              for (let v = 0; v < vertices + copy.length; ++v) {
                const from = (v < vertices ? v : copy[v - vertices]) * stride + start;
                for (let k = 0; k < width; ++k) target[v * width + k] = attr.array[from + k];
              }
              nextGeo.setAttribute(key, new T.BufferAttribute(target, width, attr.normalized));
            }
            const IndexArray = vertices + copy.length >= 65535 ? Uint32Array : Uint16Array;
            const indices = src.index ? new IndexArray(src.index.array) : IndexArray.from({length: corners}, (_, j) => j);
            for (let k = 0; k < change.length; ++k) indices[change[k]] = value[k];
            nextGeo.setIndex(new T.BufferAttribute(indices, 1));
          } else {
            for (const [key, attr] of Object.entries(src.attributes)) nextGeo.setAttribute(key, attr);
            nextGeo.setIndex(src.index);
          }
          nextGeo.setAttribute('transferUV', new T.BufferAttribute(uv, 2, true));
          nextGeo.boundingBox = src.boundingBox;
          nextGeo.boundingSphere = src.boundingSphere;
          mesh.geometry = nextGeo;
        }
        return meshes;
      }
    };
  }

  // Three's physical shading still handles normal maps, GGX, Fresnel, shadow
  // comparison, environment BRDFs and tone mapping. Insert only the park terms.
  function patch(material, options) {
    const {key, transfer, uniforms = {}, declarations = '', albedo = '', finish = '',
      normals = '', lighting = '', film = ''} = options;
    material.customProgramCacheKey = () => 'park-1/' + key + (transfer ? '/transfer' : '');
    material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, uniforms);
      if (transfer) shader.uniforms.parkTransfer = { value: transfer };
      const varyings = 'varying vec3 parkPosition;\n' + (transfer ? 'varying vec2 parkUV;\n' : '');
      shader.vertexShader = varyings + (transfer ? 'attribute vec2 transferUV;\n' : '') +
        shader.vertexShader.replace('#include <project_vertex>', `
          parkPosition = (modelMatrix * vec4(transformed, 1.)).xyz;
          ${transfer ? 'parkUV = transferUV;' : ''}
          #include <project_vertex>`);
      shader.fragmentShader = varyings + (transfer ? 'uniform sampler2D parkTransfer;\n' : '') +
        declarations + '\n' + shader.fragmentShader
          .replace('#include <color_fragment>', `#include <color_fragment>
            ${transfer ? `// Five-pixel gutters protect the two lowest mip levels.
            vec2 footprint = fwidth(parkUV) * vec2(textureSize(parkTransfer, 0));
            float mip = clamp(log2(max(.01, max(footprint.x,footprint.y))), 0., 1.64);
            vec3 transferLight = textureLod(parkTransfer, parkUV, mip).rgb;` : 'vec3 transferLight = vec3(1.);'}
            ${albedo}`)
          .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n' + finish)
          .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + normals)
          .replace('#include <aomap_fragment>', '#include <aomap_fragment>\n' + lighting)
          .replace('#include <tonemapping_fragment>', '#include <tonemapping_fragment>\n' + film);
    };
    material.needsUpdate = true;
  }

  return { texture, load, patch };
})();
