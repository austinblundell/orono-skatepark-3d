# Heritage Park Skate Plaza

The [public map](../st-cloud.html) uses the site finishes from the completed St. Cloud survey model. The Park menu on the main site opens the same URL used by the earlier map.

## Crown review

The map has **28 active crowns**. Positions in `spots.js` are in model metres, with Y up. Every floating crown uses the same one-metre mesh, turn rate and ground tether as Orono. Its centre sits 1.05 metres above the surveyed surface point. The Imperial Coping crown marks the best reviewed St. Cloud score. The other spots use Wheel Points. An equal score leaves the first spot in catalogue order holding the record. In the park crown directory, **Find on map** frames the obstacle.

The crown lighting uses Orono’s southwest sun and its sky reflections, including the light bounced up from pale concrete. The 512 × 256 reflection image is a downsample of Orono’s processed sky before roughness filtering. The crown pass uses Orono’s white balance, ACES filmic tone mapping and highlight tint at a fixed exposure of 1.1. It reads the depth of the surveyed park for occlusion. [Autumn Park by Sergej Majboroda, Poly Haven (CC0)](https://polyhaven.com/a/autumn_park)

| Earlier marker | Public crown | Evidence and placement |
| --- | --- | --- |
| 6-Stair + Rail | Seven-Stair & Handrail | Seven measured rises. The pin lands on the top handrail above the middle of the flight. |
| Flat Bar 1, Flat Bar 2, Rail | West Flat Bar, A-Frame Rail, East Bank Rail | The square flat rail is on the west deck. The A-frame rail peaks over the ridge. The kinked east rail crosses the bank north of the planter. |
| Ledges 1–4 | Entrance Seat Ledge, West Flat Ledge, Bankside Flat Ledge, A-Frame Ledge | Each pin sits on its own cap. The two middle blocks are matching flat ledges on either side of the west rail. |
| Long Ledges 1–2, Box, Bench | Descending Ledge, Northeast Ledge, Pyramid Granite Pad, Bowl Seat Ledge | These names distinguish the descending profile, roadside ledge, granite pad and red seat beside the bowl. |
| Wave Bank, Bank 1, Bank 2, End Bank | West Plaza Bank, South Hip, East Plaza Bank, East End Quarter | The fitted surface planes resolve the two faces of the hip. The far east feature has a curved transition and steel coping. |
| Corner Quarter and Long Bank | Southeast Quarter | The south wall and curved return share continuous transition and coping. The [former Long Bank link](../st-cloud.html?spot=long-bank) opens this board. Scores and pending counts include both queue IDs. |
| Bowl and its raised rim | West Bowl and Pool Block Extension | The original bowl crown covers transition lines. The new crown sits on the middle block of the raised deep-end arc above the tile band. |
| Beside the Manual Pad | Two-Stairs & Kickers | The matching sets on either side share one crown. Both kickers and both sets of steps open that board. |
| Beside the seven-stair | Stair-Side Bank | This bank has its own riding plane between the plaza and the high landing. |
| Bank Ledge | Bank Ledge | The existing board stays on the five-sided black platform above the pyramid, with its original clip and queue ID. [Open the board](../st-cloud.html?spot=bank-ledge) |

Both `?spot=` and `?reviewSpot=` accept historical IDs. The Worker and both park pages share the same clip queue. New submissions to St. Cloud keep the `st-cloud:` prefix. Visitor moves and suggestions saved on the old drawing are registered to the survey aerial.

## Light and weather

Open [daylight](../st-cloud.html?view=skate&light=day), [late sun](../st-cloud.html?view=along&light=late), [overcast](../st-cloud.html?view=skate&light=soft) or [after rain](../st-cloud.html?view=ground&light=night). The last preset is an illustration of a wet, floodlit park. The sky, trees, surrounding buildings and surface wear are illustrative. Neither the new lighting nor the foliage changes the survey coordinates used by the measuring tool.

Camera positions 6527, 6573 and 6575 are 3D only. The packer omits those photos and removes stale copies so storefront and pylon signs stay out of the reference drawer. The other 15 stills, the aerial and the recorded track remain available.

The pages for both parks share the renderer in `scene/runtime.js` and [material and lighting assets](../lighting/CREDITS.txt). Keep the `.uv` files paired with their respective models. Changing geometry or the ordering of primitives requires regenerating the corresponding lighting maps.

## Model assets

From the public repository root, run `python3 tools/pack-heritage.py /path/to/heritage-park-web.zip` to regenerate the survey assets in `scene` from the approved field-map export. The packer selects each primitive’s original site material, drops alternate finish images and preserves the compressed geometry, cameras and animation. The map fetches reference photos when selected. [Asset credits and licenses](scene/CREDITS.txt)

The public renderer entry is `tools/heritage-runtime.js`. To rebuild it from the repository root, install the pinned dependencies in a temporary directory and run esbuild.

```sh
deps=$(mktemp -d)
npm install --prefix "$deps" esbuild@0.25.12 three@0.165.0 meshoptimizer@0.23.0
NODE_PATH="$deps/node_modules" "$deps/node_modules/.bin/esbuild" tools/heritage-runtime.js --bundle --minify --format=iife --global-name=ParkThree --outfile=st-cloud/scene/runtime.js
```
