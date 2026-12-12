// Orono's surroundings, in the model's X/Z coordinates. Only the original GLB is
// pickable. The apron and foliage never enter the survey, the BVH or the replay.
window.OronoLandscape = function (T, { renderer, sunDir, rework, skyTex, skyScale, skyDome }) {
  const tau = 2 * Math.PI;
  let seed = 87319;
  const random = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296);
  const between = (lo, hi) => lo + (hi - lo) * random();
  const vec = (x, y, z) => new T.Vector3(x, y, z);
  function drawing(size) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    return canvas.getContext('2d');
  }

  // White arrows in the aerial are parked cars, not painted features. Trace
  // paving and stall markings underneath them, leaving transient objects out.
  // R = asphalt, G = concrete, B = striping. Black leaves the scanned turf.
  function pavement() {
    const g = drawing(2048);
    g.translate(1024, 1024); g.scale(16, 16);
    g.fillStyle = '#000'; g.fillRect(-64, -64, 128, 128);
    const road = '#f00', path = '#0f0', paint = '#00f';
    const line = (d, width, color) => {
      g.strokeStyle = color; g.lineWidth = width; g.stroke(new Path2D(d));
    };
    const lot = new Path2D('M-64 48 L-39 31 L-39 26 L-12 26 L-12 31 L1 31 L16 26 Q27 23 27 34 L27 54 Q27 61 19 61 L-12 61 L-16 57 L-52 57 L-64 64Z');
    g.fillStyle = road; g.fill(lot);
    g.strokeStyle = path; g.lineWidth = .34; g.stroke(lot);
    for (const x of [-41, 17]) {
      g.fillStyle = '#000'; g.beginPath(); g.roundRect(x - 2, 38, 4, 13, 2); g.fill(); g.stroke();
    }
    line('M-28 23 L-27 7 Q-25 -8 -10 -23 Q-2 -32 10 -42 M34 25 L34 14 Q34 -7 26 -17 L5 -48 L14 -63', 2.85, road);
    line('M-39 24 L-12 24 L-12 19 M-37 24 L-37 32', 3.95, path);
    line('M-27 19 L-27 26', 3.9, path);
    line('M31 46 L31 30 L54 28', 2.4, path);
    line('M-40 37 L-40 50 M19 37 L19 51', .11, paint);
    for (let i = 0; i < 18; i++) {
      const x = -39 + 2.96 * i;
      line('M' + x + ' 38 L' + x + ' 51', .1, paint);
    }
    line('M-39 44.5 L12 44.5 M-39 38 L12 38 M-39 51 L12 51', .1, paint);
    for (let x = -38; x < -12; x += 3.2) line('M' + x + ' 26 v5.7', .11, paint);
    for (let z = 31; z < 40; z += 1.25) line('M28 ' + z + ' h5', .56, paint);
    // Shallow panel joints and the darker rolled margin of the approach.
    for (let x = -38; x < -13; x += 2.35) line('M' + x + ' 22 v4', .065, '#051500');
    const tex = new T.CanvasTexture(g.canvas);
    tex.flipY = false;
    tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    return tex;
  }

  // Four different cutouts of leafy branches. Brightness here is local leaf
  // variation. The canopy shader supplies exposure, sky fill and transmission.
  function branches() {
    const g = drawing(1024);
    for (let i = 0; i < 4; i++) {
      g.save();
      g.translate(256 + i % 2 * 512, 256 + (i >> 1) * 512);
      const leaf = (x, y, angle) => {
        g.save(); g.translate(x, y); g.rotate(angle);
        const k = between(.32, 1);
        g.fillStyle = 'rgb(' + [238 * k, 245 * k, 217 * k].join(',') + ')';
        g.beginPath(); g.ellipse(0, 0, between(7, 16), between(4, 9), 0, 0, tau); g.fill();
        g.restore();
      };
      for (let j = 0; j < 22; j++) {
        const a = j * 2.4 + random(), x = Math.cos(a), y = Math.sin(a);
        const r = between(94, 221);
        g.strokeStyle = '#6c6548'; g.lineWidth = 2;
        g.beginPath(); g.moveTo(0, 0); g.lineTo(x * r, y * r); g.stroke();
        for (let k = 0; k < 7; k++) {
          const d = between(.22, .96) * r, w = between(-.8, .8);
          const bx = x * d, by = y * d;
          const angle = a + w, length = between(22, 65);
          const ex = bx + Math.cos(angle) * length, ey = by + Math.sin(angle) * length;
          if (Math.hypot(ex, ey) > 228) continue;
          g.lineWidth = 1.5; g.beginPath(); g.moveTo(bx, by); g.lineTo(ex, ey); g.stroke();
          for (let m = 0; m < 7; m++) {
            const t = random();
            leaf(ex + (bx - ex) * t + between(-12, 12), ey + (by - ey) * t + between(-12, 12), angle + between(-1.6, 1.6));
          }
        }
      }
      g.restore();
    }
    const tex = new T.CanvasTexture(g.canvas);
    tex.premultiplyAlpha = true;
    return tex;
  }

  // The tree belts and open sightlines follow the 2023 NAIP aerial and the
  // 2022 USGS returns. Individual crowns and understory are illustrative.
  function vegetation(ground) {
    const position = [], color = [], normal = [], uv = [], indices = [];
    function card(p, x, y, n, rgb, tile) {
      const offset = position.length / 3;
      const u = (tile % 2) * .5, v = Math.floor(tile / 2) * .5;
      for (let j = 0; j < 4; j++) {
        const a = j & 1, b = j >> 1;
        const q = p.clone().addScaledVector(x, a - .5).addScaledVector(y, b - .5);
        position.push(q.x, q.y, q.z); normal.push(n.x, n.y, n.z);
        color.push(rgb.r, rgb.g, rgb.b);
        uv.push(tile < 0 ? -1 : u + .003 + .494 * a, v + .003 + .494 * b);
      }
      indices.push(offset, offset + 1, offset + 2, offset + 2, offset + 1, offset + 3);
    }
    function stem(a, b, diameter) {
      const mid = a.clone().lerp(b, .5);
      const along = b.clone().sub(a);
      const wood = new T.Color().setRGB(.086, .065, .048);
      card(mid, vec(diameter, 0, 0), along, vec(0, .3, 0), wood, -1);
      card(mid, vec(0, 0, diameter), along, vec(0, .3, 0), wood, -1);
    }
    const palette = [0x5d632d, 0x545e2d, 0x606c35, 0x666a3c, 0x50622f, 0x756a37, 0x515932];
    function tree(x, z, h, r, shrub) {
      const foot = vec(x, ground - .24, z), trunk = foot.clone().add(vec(between(-.04, .04) * h, .58 * h, 0));
      if (!shrub) stem(foot, trunk, h * .027);
      const c = foot.clone().lerp(trunk, 1.15);
      const tint = new T.Color(palette[Math.floor(random() * palette.length)]);
      // Smaller overlapping lobes give the crown an irregular silhouette.
      const count = shrub ? 6 : 23;
      for (let j = 0; j < count; j++) {
        const a = j * 2.39996 + between(-.42, .42), level = j / count;
        const dr = Math.pow(1 - level, .42) * r * between(.45, .96);
        const p = vec(c.x + dr * Math.cos(a), c.y + (level - .5) * h * .48, c.z + dr * Math.sin(a));
        const scale = r * between(.22, .43);
        if (!shrub) stem(foot.clone().lerp(trunk, .52 + level * .45), p, h * .009);
        const axis = vec(Math.cos(a), between(-.4, .7) + level * .45, Math.sin(a)).normalize();
        const group = tint.clone().multiplyScalar(between(.7, 1.15));
        for (let i = 0; i < (shrub ? 13 : 24); i++) {
          const heading = tau * random(), y = between(-1, 1), d = Math.sqrt(1 - y * y);
          const n = vec(d * Math.cos(heading), y, d * Math.sin(heading));
          const b = p.clone().addScaledVector(n, scale * Math.sqrt(random()));
          const width = between(.58, 1.02) * scale;
          const right = vec(-n.z, 0, n.x).normalize().multiplyScalar(width);
          const up = vec(0, 1, 0).lerp(n, between(-.45, .85)).normalize().multiplyScalar(width);
          const light = axis.clone().addScaledVector(n, .75).normalize();
          const leaf = group.clone().multiplyScalar(between(.6, 1.35) * (.6 + .4 * level));
          card(b, right, up, light, leaf, Math.floor(random() * 4));
        }
      }
    }
    // Three broken stands, leaving the lake visible through the trees on the east.
    const plant = (x, z, h, r, shrubs) => {
      tree(x, z, h, r, false);
      for (let i = 0; i < shrubs; i++) tree(x + between(-5, 5), z + between(-4, 4), between(2, 4.8), between(1.6, 3), true);
    };
    for (let j = 0; j < 15; j++) {
      const z = -54 + j * 6.5;
      plant(-40 - z * .75 + between(-3, 3), z, between(8, 20), between(4, 7.4), 4);
    }
    for (const [x, z, h, r] of [[43, 10, 17, 6], [42, 1, 16, 7], [46, -12, 15, 6],
      [48, -32, 13, 5], [49, -46, 14, 6], [55, -51, 9, 4], [30, 65, 17, 7], [8, -61, 17, 6]]) {
      plant(x, z, h, r, z < 22 ? 2 : 0);
    }
    const geometry = new T.BufferGeometry();
    for (const [name, data, size] of [['position', position, 3], ['color', color, 3], ['normal', normal, 3], ['uv', uv, 2]]) {
      geometry.setAttribute(name, new T.Float32BufferAttribute(data, size));
    }
    geometry.setIndex(indices);
    const material = new T.ShaderMaterial({
      uniforms: { branches: { value: branches() }, sun: { value: sunDir }, shadow: { value: false }, floorY: { value: ground } },
      side: T.DoubleSide, vertexColors: true,
      vertexShader: `
        uniform vec3 sun;
        uniform bool shadow;
        uniform float floorY;
        varying vec3 albedo;
        varying vec2 atlas;
        varying float haze;
        void main() {
          atlas = uv;
          vec3 view = normalize(cameraPosition - position);
          float backlit = max(0., -dot(sun, view));
          float exposure = max(0., dot(normal, sun));
          albedo = color * (vec3(.13,.17,.24) + (1.04 + .44 * backlit) * exposure);
          haze = smoothstep(5., 160., distance(cameraPosition, position)) * .058;
          vec2 projected = position.xz - sun.xz * (position.y - floorY) / sun.y;
          gl_Position = shadow ? vec4(projected / 80., 0., 1.) : projectionMatrix * modelViewMatrix * vec4(position, 1.);
        }`,
      fragmentShader: `
        uniform sampler2D branches;
        uniform bool shadow;
        varying vec3 albedo;
        varying vec2 atlas;
        varying float haze;
        void main() {
          vec4 texel = texture2D(branches, atlas);
          if (atlas.x < 0.) texel = vec4(1.);
          if (texel.a < .35) discard;
          vec3 c = albedo * texel.rgb / texel.a;
          gl_FragColor = vec4(mix(c, vec3(.32,.46,.62), haze), 1.);
          if (shadow) gl_FragColor = vec4(0., 0., 0., 1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`
    });
    const mesh = new T.Mesh(geometry, material);
    mesh.raycast = () => {};
    mesh.frustumCulled = false;
    mesh.name = 'Orono tree line';
    return mesh;
  }

  const shared = {
    uPaths: { value: null }, uShade: { value: null }, uSun: { value: sunDir },
    uPhoto: { value: skyTex }, uScale: { value: skyScale },
    uRotation: { value: new T.Matrix3() },
  };
  let trees, target;
  function updateSun() {
    if (!trees) return;
    shared.uRotation.value.setFromMatrix4(skyDome.matrixWorld).transpose();
    // Project real gaps between branches onto the grass, without stretching
    // the park's higher resolution shadow map to include distant scenery.
    const previous = renderer.getRenderTarget(), color = renderer.getClearColor(new T.Color());
    const alpha = renderer.getClearAlpha(), shadow = trees.material.uniforms.shadow;
    const visible = trees.visible;
    trees.visible = true;
    shadow.value = true;
    renderer.setRenderTarget(target);
    renderer.setClearColor(0xffffff);
    renderer.render(trees, new T.Camera());
    renderer.setClearColor(color, alpha);
    renderer.setRenderTarget(previous);
    shadow.value = false;
    trees.visible = visible;
  }

  function grass(mat) {
    rework(mat, 'orono-verge', shader => {
      Object.assign(shader.uniforms, shared);
      shader.vertexShader = 'varying vec3 site;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>', '#include <begin_vertex>\nsite = (modelMatrix * vec4(position, 1.)).xyz;');
      shader.fragmentShader = `
        varying vec3 site;
        uniform mat3 uRotation;
        uniform float uScale;
        uniform sampler2D uPaths, uShade, uPhoto;
        uniform vec3 uSun;
        vec3 offsite(vec3 dir) {
          vec3 d = uRotation * dir;
          vec2 uv = vec2(atan(d.z,d.x) * .15915494, asin(clamp(d.y,-1.,1.)) * .31830989) + .5;
          return texture2D(uPhoto, uv).rgb * uScale;
        }
      ` + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <color_fragment>', `#include <color_fragment>
          vec2 p = site.xz;
          vec2 uv2m = vMapUv;
          vec3 grain = texture2D(map, mat2(.52, .74, -.74, .52) * uv2m + .7).rgb;
          float broad = texture2D(map, p * .018).g;
          float mottling = texture2D(map, p * .061 + .213).g;
          float dry = smoothstep(.09, .43, .6 * broad + .4 * mottling);
          vec3 turf = mix(diffuseColor.rgb, grain, .36) * mix(vec3(.67,.76,.68),vec3(1.20,.91,.87),dry);
          vec3 walks = texture2D(uPaths, p / 128. + .5).rgb;
          walks *= 1. - smoothstep(59., 64., max(abs(p.x),abs(p.y)));
          float hard = clamp(walks.r + walks.g + walks.b, 0., 1.);
          vec3 paving = walks.r * vec3(.15,.145,.133) + walks.g * vec3(.42,.397,.35) + walks.b * vec3(.72,.69,.59);
          float grit = clamp(.84 + .36 * grain.g + .27 * mottling + .12 * broad, .78, 1.3);
          diffuseColor.rgb = turf * (1. - hard) + paving * grit;
          float coast = 49. - 1.8*sin(p.y * .17) + 1.3*cos(p.y*.06) + 7. * smoothstep(16.,40.,p.y);
          float lake = smoothstep(coast-.9,coast+.5,p.x+mottling) * smoothstep(-62.,-26.,p.y);
          float beach = smoothstep(31.,36.,p.y) * (1. - smoothstep(62.,70.,p.y)) * smoothstep(35.,43.,p.x);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.49,.40,.29) * grit, beach);
        `)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          normal = normalize(mix(normal, nonPerturbedNormal, hard * .89));`)
        .replace('#include <aomap_fragment>', `#include <aomap_fragment>
          #ifdef USE_SHADOWMAP
            float lit = texture2D(uShade, p / 160. + .5, 1.1).r;
            reflectedLight.directDiffuse *= lit;
            reflectedLight.directSpecular *= lit;
          #endif`)
        .replace('#include <opaque_fragment>', `
          float d = distance(cameraPosition, site);
          vec3 eye = normalize(site - cameraPosition);
          if (lake > 0.) {
            float ripple = texture2D(map, p * vec2(.12,.51)).g - .20;
            vec3 wave = normalize(vec3(.14*ripple, 1., .23*(grain.g - .22)));
            vec3 dir = reflect(eye, wave);
            float reflection = pow(1.-clamp(dot(-eye,wave),0.,1.), 4.);
            vec3 water = mix(vec3(.031,.093,.127), offsite(dir), .16 + .56 * reflection);
            water += vec3(2.5) * pow(max(0.,dot(dir,uSun)), 1600.);
            outgoingLight = mix(outgoingLight, water, lake);
          }
          outgoingLight = mix(outgoingLight, vec3(.27,.36,.48), .10 * smoothstep(15.,115.,d));
          #include <opaque_fragment>`);
    });
  }

  function attach(land, turf, ground) {
    trees = vegetation(ground);
    shared.uPaths.value = pavement();
    target = new T.WebGLRenderTarget(2048, 2048, {
      depthBuffer: false, generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter,
    });
    shared.uShade.value = target.texture;
    updateSun();
    land.add(trees);
    grass(land.material);
    grass(turf.material);
  }
  return { attach, updateSun, get foliage() { return trees; } };
};
