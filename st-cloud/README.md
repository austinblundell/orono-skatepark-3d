# Heritage Park Skate Plaza

The [public map](../st-cloud.html) uses the site finishes from the completed St. Cloud survey model. The Park menu on the main site opens the same URL used by the earlier map.

## Crown review

The map has **28 active crowns**. Positions in `spots.js` are in model metres, with Y up. Each pin sits on a surface hit from the finished mesh. The short leader ends at that point when a label moves aside to fit the screen. In the park crown directory, **Find on map** frames the obstacle.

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

## Model assets

From the public repository root, run `python3 tools/pack-heritage.py /path/to/heritage-park-web.zip` to regenerate the `scene` directory from the approved field-map export. The packer selects each primitive’s original site material, drops alternate finish images and preserves the compressed geometry, cameras and animation. The map fetches reference photos when selected. [Asset credits and licenses](scene/CREDITS.txt)
