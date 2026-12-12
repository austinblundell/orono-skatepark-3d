// Orono's surroundings, in the model's X/Z coordinates. Only the original GLB is
// pickable. The apron and foliage stay outside the survey and its picking BVH.
window.OronoLandscape = function (T, { renderer, sunDir, rework, skyTex, skyScale, skyDome, mobile = false, quality = null }) {
  const tier = quality?.oronoLandscape || (mobile ? 'low' : 'ultra');
  const TIER_CFG = {
    low:   { pave: 512,  branch: 512,  rt: 512,  aniso: 2, limbs: 14, twigs: 7,  leaves: 5, rx: [8, 16], ry: [4, 8], lobes: [5, 14], cards: [6, 8],   scale: 1.45 },
    mid:   { pave: 1024, branch: 512,  rt: 512,  aniso: 4, limbs: 16, twigs: 8,  leaves: 6, rx: [7, 15], ry: [3.5, 7.5], lobes: [7, 20], cards: [8, 12], scale: 1.25 },
    high:  { pave: 1024, branch: 1024, rt: 1024, aniso: 8, limbs: 18, twigs: 9,  leaves: 7, rx: [6, 14], ry: [3, 7], lobes: [8, 26], cards: [10, 15], scale: 1.08 },
    ultra: { pave: 2048, branch: 1024, rt: 2048, aniso: 8, limbs: 19, twigs: 10, leaves: 7, rx: [6, 14], ry: [3, 7], lobes: [9, 30], cards: [12, 18], scale: 1.0 },
  };
  const cfg = TIER_CFG[tier] || TIER_CFG.mid;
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

  // Paving and stall markings traced from the aerial, leaving parked cars out.
  // R = asphalt, G = concrete, B = striping. Black leaves the scanned turf.
  function pavement() {
    const size = cfg.pave;
    const scale = size / 128;
    const g = drawing(size);
    g.translate(size / 2, size / 2); g.scale(scale, scale);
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
    line('M-27 19 L-27 7 Q-25 -8 -10 -23 Q-2 -32 8 -40 M32 29 L34 14 Q34 -7 26 -17 L5 -48 L18 -66', 2.85, road);
    line('M-39 24 L-12 24 L-12 21.5 M-37 24 L-37 32', 3.95, path);
    line('M-27 17 L-27 26', 3.9, path);
    line('M31 65 L31 30 L54 28', 2.4, path);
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
    tex.anisotropy = Math.min(cfg.aniso, renderer.capabilities.getMaxAnisotropy());
    return tex;
  }

  // Break up the uniformity of turf, bare earth and worn asphalt. These are
  // continuous, tileable octaves in world space rather than screen noise.
  function fieldNoise() {
    const side = 256, data = new Uint8Array(side * side);
    for (let i = 0; i < data.length; i++) data[i] = random() * 256;
    const tex = new T.DataTexture(data, side, side, T.RedFormat);
    tex.minFilter = T.LinearMipmapLinearFilter;
    tex.magFilter = T.LinearFilter;
    tex.generateMipmaps = true;
    tex.wrapS = tex.wrapT = T.RepeatWrapping;
    tex.needsUpdate = true;
    return tex;
  }

  // Brightness here is leaf-to-leaf variation. At runtime we use the
  // solar depth map for the light filtering through each crown.
  function branches() {
    const size = cfg.branch;
    const g = drawing(size);
    if (size < 1024) g.scale(size / 1024, size / 1024);
    const limbs = cfg.limbs, twigs = cfg.twigs, leaves = cfg.leaves;
    const [rxLo, rxHi] = cfg.rx, [ryLo, ryHi] = cfg.ry;
    for (let i = 0; i < 4; i++) {
      g.save();
      g.translate(256 + i % 2 * 512, 256 + (i >> 1) * 512);
      const leaf = (x, y, angle) => {
        g.save(); g.translate(x, y); g.rotate(angle);
        const k = between(.32, 1);
        g.fillStyle = 'rgb(' + [238 * k, 245 * k, 217 * k].join(',') + ')';
        g.beginPath(); g.ellipse(0, 0, between(rxLo, rxHi), between(ryLo, ryHi), 0, 0, tau); g.fill();
        g.restore();
      };
      for (let j = 0; j < limbs; j++) {
        const a = j * 2.4 + random(), x = Math.cos(a), y = Math.sin(a);
        const r = between(94, 221);
        g.strokeStyle = '#6c6548'; g.lineWidth = 3;
        g.beginPath(); g.moveTo(0, 0); g.lineTo(x * r, y * r); g.stroke();
        for (let k = 0; k < twigs; k++) {
          const d = between(.22, .96) * r, w = between(-.8, .8);
          const bx = x * d, by = y * d;
          const angle = a + w, length = between(22, 65);
          const ex = bx + Math.cos(angle) * length, ey = by + Math.sin(angle) * length;
          if (Math.hypot(ex, ey) > 228) continue;
          g.lineWidth = 1.5; g.beginPath(); g.moveTo(bx, by); g.lineTo(ex, ey); g.stroke();
          for (let m = 0; m < leaves; m++) {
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
  function vegetation(ground, branchTex) {
    const position = [], color = [], normal = [], uv = [], indices = [];
    function card(p, x, y, n, rgb, tile, taper = 1) {
      const offset = position.length / 3;
      const u = (tile % 2) * .5, v = Math.floor(tile / 2) * .5;
      for (let j = 0; j < 4; j++) {
        const a = j & 1, b = j >> 1;
        const q = p.clone().addScaledVector(x, (a - .5) * (b ? taper : 1)).addScaledVector(y, b - .5);
        position.push(q.x, q.y, q.z); normal.push(n.x, n.y, n.z);
        color.push(rgb.r, rgb.g, rgb.b);
        uv.push(tile < 0 ? -1 : u + .003 + .494 * a, v + .003 + .494 * b);
      }
      indices.push(offset, offset + 1, offset + 2, offset + 2, offset + 1, offset + 3);
    }
    function stem(a, b, diameter, taper = .52) {
      const mid = a.clone().lerp(b, .5);
      const along = b.clone().sub(a);
      const wood = new T.Color().setRGB(.107, .080, .055);
      card(mid, vec(diameter, 0, 0), along, vec(0, .3, 0), wood, -1, taper);
      card(mid, vec(0, 0, diameter), along, vec(0, .3, 0), wood, -1, taper);
    }
    const palette = [0x676f42, 0x5c673c, 0x607039, 0x5c6539, 0x485e35, 0x6e6c34, 0x556338];
    function tree(x, z, h, r, shrub) {
      const foot = vec(x, ground - .26, z);
      const lean = between(-.09, .09);
      const fork = foot.clone().add(vec(lean * h * .35, .28 * h, h * between(-.018, .018)));
      const trunk = foot.clone().add(vec(lean * h, .65 * h, between(-.07,.07) * h));
      if (!shrub) {
        stem(foot, fork, h * .021, .78);
        stem(fork, trunk, h * .017);
      }
      const c = foot.clone().lerp(trunk, shrub ? .59 : 1);
      const spread = between(.88, 1.22);
      const tint = new T.Color(palette[Math.floor(random() * palette.length)]);
      // Smaller overlapping lobes give the crown an irregular silhouette.
      const count = shrub ? cfg.lobes[0] : cfg.lobes[1];
      const cardsPerLobe = shrub ? cfg.cards[0] : cfg.cards[1];
      const cardScale = cfg.scale;
      for (let j = 0; j < count; j++) {
        const a = j * 2.39996 + between(-.42, .42), level = j / count;
        const dr = Math.pow(1 - level, .29) * r * between(.4, 1.02) * spread;
        const p = vec(c.x + dr * Math.cos(a), c.y + (level - .5 + between(-.09,.09)) * h * .5, c.z + dr * Math.sin(a));
        const scale = r * between(.26, .48);
        if (!shrub) {
          const base = fork.clone().lerp(trunk, .7 * level);
          const elbow = base.clone().lerp(p, .55);
          elbow.x += .11 * Math.sin(j) * r;
          elbow.y -= .09 * r;
          stem(base, elbow, h * .008, .55);
          stem(elbow, p, h * .0044, .1);
        }
        const axis = vec(Math.cos(a), between(-.4, .7) + level * .45, Math.sin(a)).normalize();
        const group = tint.clone().multiplyScalar(between(.7, 1.15));
        for (let i = 0; i < cardsPerLobe; i++) {
          const heading = tau * random(), y = between(-1, 1), d = Math.sqrt(1 - y * y);
          const n = vec(d * Math.cos(heading), y, d * Math.sin(heading));
          const b = p.clone().addScaledVector(n, scale * Math.sqrt(random()));
          const width = between(.66, 1.16) * scale * cardScale;
          const right = vec(-n.z, 0, n.x).normalize().multiplyScalar(width);
          const up = vec(0, 1, 0).lerp(n, between(-.45, .85)).normalize().multiplyScalar(width);
          const light = axis.clone().addScaledVector(n, 1.02).normalize();
          const leaf = group.clone().multiplyScalar(between(.85, 1.35) * (.75 + .25 * level));
          card(b, right, up, light, leaf, Math.floor(random() * 4));
        }
      }
    }
    // Three broken stands, leaving the lake visible through the trees on the east.
    const plant = (x, z, h, r, shrubs) => {
      tree(x, z, h, r, false);
      for (let i = 0; i < shrubs; i++) tree(x + between(-5, 5), z + between(-4, 4), between(2.4, 5.2), between(2.6, 4.6), true);
    };
    // Upper returns along the west belt at 6.5 m intervals. The low
    // section behind the bowl is a break in the canopy, mostly shrubs.
    const heights = [13,12,4.3,16.4,16.8,1.8,3.8,3.2,12.5,17.1,17.4,16.9,16.7,16.4,15.6];
    heights.forEach((h, j) => {
      const z = -54 + j * 6.5, x = -40 - z * .75 + between(-2, 2);
      if (h > 6) plant(x, z, h, between(4.6, 6.9), 3);
      else for (let i = 0; i < 5; i++) {
        tree(x + between(-5, 5), z + between(-4, 4), h * between(.9, 1.28), between(2.3, 4.8), true);
      }
    });
    for (const [x, z, h, r] of [[43, 10, 17, 6], [42, 1, 16, 7], [46, -12, 15, 6],
      [48, -32, 13, 5], [49, -46, 14, 6], [55, -51, 9, 4], [30, 65, 17, 7], [8, -61, 17, 6]]) {
      plant(x, z, h, r, z < 22 ? 2 : 0);
    }
    for (let j = 0; j < 8; j++) {
      plant(12 + j * 6.8, -68 + between(-8, 4), between(7, 15), between(5, 9), 2);
    }
    const geometry = new T.BufferGeometry();
    for (const [name, data, size] of [['position', position, 3], ['color', color, 3], ['normal', normal, 3], ['uv', uv, 2]]) {
      geometry.setAttribute(name, new T.Float32BufferAttribute(data, size));
    }
    geometry.setIndex(indices);
    const material = new T.ShaderMaterial({
      // Coverage selects MSAA samples. Keep the opaque sky's alpha at
      // those samples so the film pass cannot brighten fine leaf edges.
      alphaToCoverage: true, blending: T.CustomBlending,
      blendSrc: T.OneFactor, blendDst: T.ZeroFactor, blendEquationAlpha: T.MaxEquation,
      uniforms: { canopy: { value: null }, textureDetail: { value: skyTex }, branches: { value: branchTex || branches() }, sun: { value: sunDir }, shadow: { value: false }, floorY: { value: ground } },
      side: T.DoubleSide, vertexColors: true,
      vertexShader: `
        uniform vec3 sun;
        uniform bool shadow;
        uniform float floorY;
        varying vec3 albedo;
        varying vec2 atlas;
        varying float haze;
        varying vec3 world;
        varying vec3 lightSpace;
        varying float direct;
        void main() {
          atlas = uv;
          vec3 view = normalize(cameraPosition - position);
          float backlit = max(0., -dot(sun, view));
          float exposure = max(0., dot(normal, sun));
          direct = .22 + (.95 + .5 * backlit) * exposure;
          albedo = color;
          world = position;
          haze = smoothstep(0., 160., distance(cameraPosition, position)) * .066;
          vec2 projected = position.xz - sun.xz * (position.y - floorY) / sun.y;
          lightSpace = vec3(projected / 160. + .5, (position.y - floorY) / 32.);
          gl_Position = shadow ? vec4(projected / 80., -lightSpace.z, 1.) : projectionMatrix * modelViewMatrix * vec4(position, 1.);
        }`,
      fragmentShader: `
        uniform sampler2D branches, canopy, textureDetail;
        uniform bool shadow;
        varying vec3 albedo;
        varying vec2 atlas;
        varying float haze;
        varying vec3 world;
        varying vec3 lightSpace;
        varying float direct;
        void main() {
          vec4 texel = texture2D(branches, atlas);
          if (atlas.x < 0.) texel = vec4(1.);
          float coverage = 1.;
          if (atlas.x >= 0.) {
            // Trilinear filtering alone turns edge-on leaves into green slivers.
            vec3 plane = normalize(cross(dFdx(world),dFdy(world)));
            float facing = abs(dot(plane, normalize(cameraPosition - world)));
            vec2 card = fract(atlas * 2.) - .5;
            float taper = 1. - smoothstep(.24, .47, length(card));
            coverage = smoothstep(.07, .67, texel.a * taper);
            if (!shadow) coverage *= smoothstep(.1,.42,facing);
          }
          if (coverage < .12) discard;
          if (shadow) {
            gl_FragColor = vec4(0., max(0., lightSpace.z), 0., 1.);
            return;
          }
          vec2 h = texture2D(canopy, lightSpace.xy).rg;
          float depth = 32. * (h.g - h.r - lightSpace.z);
          float transmission = .13 + .87 * exp(-max(0., depth - .08) * .88);
          // Use the fine leaf structure of the HDR trees to vary reflectance
          // naturally within a spray. Coordinates stay anchored in the wood.
          vec2 pos = vec2(world.x + .7 * world.z, world.y + .2 * world.z);
          vec2 st = .5 + .5 * sin(pos * vec2(.83, 1.1));
          vec3 bark = texture2D(textureDetail, vec2(.222, .523) + st * vec2(.039, .030)).rgb;
          float tone = clamp(.50 + bark.g * 8., .52, 1.47);
          vec3 c = albedo * texel.rgb / max(.01,texel.a) * tone;
          c *= vec3(.22,.25,.33) + vec3(1.02,1.,.83) * direct * transmission;
          c *= .60 + .40 * smoothstep(.2, 3.5, world.y);
          gl_FragColor = vec4(mix(c, vec3(.37,.48,.62), haze), coverage);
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
    uGrounds: { value: null }, uField: { value: null }, uPaths: { value: null }, uShade: { value: null }, uSun: { value: sunDir },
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
    trees.material.uniforms.canopy.value = null;
    renderer.setRenderTarget(target);
    renderer.setClearColor(0xffffff);
    renderer.render(trees, new T.Camera());
    renderer.setClearColor(color, alpha);
    renderer.setRenderTarget(previous);
    shadow.value = false;
    trees.material.uniforms.canopy.value = target.texture;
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
        uniform sampler2D uPaths, uShade, uPhoto, uField, uGrounds;
        float noiseAt(vec2 p, float period) { return texture2D(uField, p / (period * 256.)).r - .5; }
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
          // Crossing two lengths and headings breaks up recurring patches.
          // Preserve the original blades and their tint at the concrete edge.
          mat2 rotateField = mat2(.6,.8,-.8,.6);
          vec3 plot = texture2D(uGrounds, p / 24.).rgb - .5;
          vec3 lawn = texture2D(uGrounds, rotateField * p / 6.3).rgb - .5;
          float broad = plot.r + .54 * noiseAt(p, 9.);
          float mottling = lawn.r + .36 * noiseAt(p,.67);
          float change = .82 * noiseAt(p,6.6) + .44 * noiseAt(p,.92) + .35 * noiseAt(p,.23);
          float dry = smoothstep(-.29,.37, .92 * plot.g + .54 * lawn.g + .4 * change);
          vec3 turf = mix(diffuseColor.rgb, grain, .37) * mix(vec3(.47,.60,.59),vec3(1.06,.864,1.02),dry);
          turf *= clamp(.968 + .4 * plot.r + .68 * lawn.r + .26 * change, .44, 1.68);
          float cut = dot(p,vec2(1.97,.17)) + .115 * sin(p.y*.53);
          turf *= .982 + .035 * smoothstep(-.1,.1,sin(cut));
          vec2 pathUv = p / 128. + .5 + .0005 * noiseAt(p, .12);
          vec3 walks = texture2D(uPaths, pathUv).rgb;
          float shoulder = length(texture2D(uPaths, pathUv, 4.).rg);
          turf = mix(turf, vec3(.19,.135,.069) * (1. + mottling), smoothstep(.015,.53,shoulder) * .75);
          walks *= 1. - smoothstep(59., 64., max(abs(p.x),abs(p.y)));
          float hard = clamp(walks.r + walks.g + walks.b, 0., 1.);
          vec3 paving = walks.r * vec3(.090,.090,.094) + walks.g * vec3(.42,.397,.35) + walks.b * vec3(.61,.59,.50);
          float aggregate = mix(.16 * mottling, .94 * plot.b + .28 * lawn.b, walks.r);
          float grit = clamp(.89 + .45 * grain.g + aggregate + .16 * broad + .21 * change, .42, 1.46);
          diffuseColor.rgb = turf * (1. - hard) + paving * grit;
          float coast = 49. - 1.8*sin(p.y * .17) + 1.3*cos(p.y*.06) + 7. * smoothstep(16.,40.,p.y);
          float lake = smoothstep(coast-.9,coast+.5,p.x+mottling) * smoothstep(-70.,-51.,p.y);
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
          outgoingLight *= 1. - .24 * smoothstep(22.,75.,length(p));
          outgoingLight = mix(outgoingLight, vec3(.24,.32,.43), .10 * smoothstep(15.,115.,d));
          #include <opaque_fragment>`);
    });
  }

  let placeholderGrounds = null;
  function finishAttach(land, turf, grounds) {
    if (!grounds) {
      grounds = placeholderGrounds = new T.DataTexture(new Uint8Array([128,128,128,255]), 1, 1);
      grounds.needsUpdate = true;
    }
    shared.uGrounds.value = grounds;
    const rtSize = cfg.rt;
    target = new T.WebGLRenderTarget(rtSize, rtSize, {
      depthBuffer: true, generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter,
    });
    shared.uShade.value = target.texture;
    updateSun();
    land.add(trees);
    grass(land.material);
    grass(turf.material);
  }
  // The trees, leaf texture and grass noise all draw from one seeded random stream, so they must be made
  // in this order (trees, then their leaf texture inside vegetation, then the field noise) for the park to
  // grow the same crowns, tints and turf as it always has.
  function attach(land, turf, ground, grounds) {
    trees = vegetation(ground);
    shared.uField.value = fieldNoise();
    shared.uPaths.value = pavement();
    finishAttach(land, turf, grounds);
  }
  async function attachAsync(land, turf, ground, grounds, yieldFn) {
    if (yieldFn) await yieldFn();
    trees = vegetation(ground);
    if (yieldFn) await yieldFn();
    shared.uField.value = fieldNoise();
    shared.uPaths.value = pavement();
    if (yieldFn) await yieldFn();
    finishAttach(land, turf, grounds);
  }
  function setGrounds(tex) {
    if (!tex) return;
    if (placeholderGrounds && shared.uGrounds.value === placeholderGrounds) {
      placeholderGrounds.dispose();
      placeholderGrounds = null;
    }
    shared.uGrounds.value = tex;
  }
  function setSkyTex(tex) {
    if (!tex) return;
    shared.uPhoto.value = tex;
    const detail = trees?.material?.uniforms?.textureDetail;
    if (detail) detail.value = tex;   // bark is sampled from the sky photo too
  }
  return { attach, attachAsync, updateSun, setGrounds, setSkyTex, get foliage() { return trees; } };
};
