// Orono's textured GLB, in metres (Y up). Each pin ends on the named riding surface.
// A spot represents a line you can skate, including when two lines share a mesh.
window.OronoCrownSpots = [
  {
    id: 'manny-pad', name: 'Manny Pad', onMap: true, judged: true,
    detail: 'The low, steel-edged manual pad alongside the Black Ledge.',
    mesh: 'recessed_manual_pad', point: [-7.60, 0.277, 10.40],
    runs: [
      ['June Bug', 'Nose manual · nollie front shove out', 2480],
      ['Wax Receipt', 'Kickflip manual', 2150],
      ['Lou Two', 'Manual · 180 out', 1860],
      ['Pip Switch', 'Switch manual', 1520],
      ['Curb Fern', 'Nose manual', 1230]
    ]
  },
  {
    id: 'black-ledge', name: 'Black Ledge', onMap: true,
    detail: 'The long black grind ledge above the Manny Pad.',
    crown: { edition: 'defended', defenses: 5 },
    mesh: 'long_bank_ledge', point: [-3.85, 0.591, 8.62],
    runs: [
      ['Wax Receipt', 'Backside tailslide · fakie out', 3120],
      ['Lo-Fi Luis', 'Frontside nosegrind', 2760],
      ['Nina Nine', 'Crooked grind', 2410],
      ['June Bug', 'Backside 5-0', 2040],
      ['Little Static', 'Frontside 50-50', 1680]
    ]
  },
  {
    id: 'china-wall', name: 'China Wall', onMap: true,
    detail: 'The tall sand-colored bank between the gray quarters on the east side.',
    mesh: 'east_sand_bank', point: [15.88, 1.093, 7.20],
    runs: [
      ['Penny Arc', 'Frontside flip to fakie', 2860],
      ['Cassette Kid', 'Backside bigspin', 2520],
      ['Curb Fern', 'Switch frontside 180', 2190],
      ['Tess Tape', 'Fakie ollie', 1740],
      ['Lou Two', 'Backside kickturn', 1310]
    ]
  },
  {
    id: 'the-gap', name: 'The Gap', onMap: true,
    detail: 'The missing section between the two kickers on the south side of the A-Frame.',
    crown: { edition: 'challenge', goal: 'Clear both lips in a single trick and ride away.' },
    mesh: 'terracotta_a_frame_and_wave', point: [5.70, 0.142, 6.85],
    runs: [
      ['Little Static', 'Tre flip across', 3280],
      ['Pip Switch', 'Switch kickflip', 3010],
      ['June Bug', 'Heelflip across', 2590],
      ['Penny Arc', 'Frontside 180', 1980],
      ['Mo Bearings', 'Ollie across', 1410]
    ]
  },
  {
    id: 'a-frame', name: 'A-Frame', onMap: true,
    detail: 'The continuous bank-to-bank line beside the kinked black ledge.',
    mesh: 'terracotta_a_frame_and_wave', point: [5.55, 0.428, 3.75],
    runs: [
      ['Nina Nine', 'Hardflip over the crest', 2940],
      ['Mo Bearings', 'Frontside flip', 2680],
      ['Lo-Fi Luis', 'Nollie heelflip', 2360],
      ['Tess Tape', 'Kickflip', 1870],
      ['Curb Fern', 'Switch ollie', 1490]
    ]
  },
  {
    id: 'flat-bar', name: 'Flat Bar',
    detail: 'The low practice rail parallel to the entrance bench.',
    mesh: 'south_flat_rail', point: [4.05, 0.367, 10.09],
    runs: [
      ['Tess Tape', 'Frontside feeble', 2460],
      ['Nina Nine', 'Backside smith', 2130],
      ['Mo Bearings', 'Frontside lipslide', 1890],
      ['Wax Receipt', 'Backside boardslide', 1510],
      ['Little Static', 'Frontside 50-50', 1270]
    ]
  },
  {
    id: 'grind-bench', name: 'Grind Bench',
    detail: 'The freestanding low bench on the picnic-table side of the Flat Bar.',
    mesh: 'south_flat_grind_bench', point: [6.95, 0.396, 12.11],
    runs: [
      ['Lo-Fi Luis', 'Kickflip backside 50-50', 2570],
      ['Curb Fern', 'Frontside crooked grind', 2230],
      ['June Bug', 'Backside noseslide', 1970],
      ['Cassette Kid', 'Frontside 5-0', 1630],
      ['Lou Two', 'Slappy 50-50', 1150]
    ]
  },
  {
    id: 'bank-rail', name: 'Bank Rail',
    detail: 'The short double-bar handrail down the west transfer bank.',
    mesh: 'transfer_bank_handrail', point: [-3.87, 0.742, 2.45],
    runs: [
      ['Pip Switch', 'Switch boardslide', 2790],
      ['Mo Bearings', 'Backside feeble', 2510],
      ['Little Static', 'Frontside smith', 2240],
      ['Nina Nine', 'Frontside 50-50', 1790],
      ['Wax Receipt', 'Backside boardslide', 1480]
    ]
  },
  {
    id: 'concrete-ball', name: 'Concrete Ball',
    detail: 'The half-buried concrete ball beside the transfer bank.',
    mesh: 'inset_concrete_sphere', point: [-5.70, 0.854, -0.66],
    runs: [
      ['Curb Fern', 'No-comply wallie', 2140],
      ['Tess Tape', 'Backside 180 bonk', 1910],
      ['Penny Arc', 'Street plant', 1680],
      ['Lou Two', 'Wallie', 1390],
      ['June Bug', 'Tail tap', 1020]
    ]
  },
  {
    id: 'wave-ledge', name: 'Wave Ledge',
    detail: 'The curved grind edge that climbs to the peak of the sand-colored wave.',
    mesh: 'descending_wave_grind_edge', point: [7.40, 0.707, 1.31],
    runs: [
      ['Lou Two', 'Frontside 5-0 down the wave', 2840],
      ['Penny Arc', 'Backside tailslide', 2480],
      ['Wax Receipt', 'Crooked grind', 2190],
      ['Pip Switch', 'Backside noseslide', 1810],
      ['Cassette Kid', 'Frontside 50-50', 1460]
    ]
  },
  {
    id: 'diagonal-spine', name: 'Diagonal Spine',
    detail: 'The short coping-topped spine with a rounded rollover at one end.',
    mesh: 'diagonal_spine_and_rollover', point: [9.70, 1.097, -6.85],
    runs: [
      ['Mo Bearings', 'Backside disaster transfer', 2740],
      ['Tess Tape', 'Frontside air', 2490],
      ['Penny Arc', 'Pivot to fakie', 2010],
      ['Curb Fern', 'Boneless transfer', 1770],
      ['Lo-Fi Luis', 'Rock over', 1340]
    ]
  },
  {
    id: 'bowl-pocket', name: 'Bowl Pocket',
    detail: 'The rounded end of the open bowl behind the triangular deck.',
    mesh: 'open_bowl_and_rounded_pocket', point: [-2.00, 0.725, -18.00],
    runs: [
      ['Cassette Kid', 'Backside air', 3070],
      ['Penny Arc', 'Frontside smith', 2650],
      ['June Bug', 'Lien to tail', 2310],
      ['Lou Two', 'Slash grind', 1850],
      ['Little Static', 'Frontside carve', 1320]
    ]
  },
  {
    id: 'west-quarter', name: 'West Quarter',
    detail: 'The long return wall that carries the bowl coping down the west side.',
    mesh: 'west_return_quarter_and_peninsula_walls', point: [-15.70, 0.548, 5.30],
    runs: [
      ['Little Static', 'Frontside bluntslide', 2670],
      ['Lo-Fi Luis', 'Backside disaster', 2340],
      ['Tess Tape', 'Fakie smith stall', 2050],
      ['Mo Bearings', 'Axle stall', 1570],
      ['Nina Nine', 'Rock to fakie', 1210]
    ]
  },
  {
    id: 'east-hip', name: 'East Hip',
    detail: 'The diagonal gray transition where the east quarter changes direction.',
    mesh: 'east_hip_and_quarter_pipe', point: [16.52, 0.828, 0.30],
    runs: [
      ['Penny Arc', 'Backside flip over the hip', 2910],
      ['Pip Switch', 'Switch frontside 180', 2530],
      ['Cassette Kid', 'Indy grab', 2160],
      ['Nina Nine', 'Heelflip', 1870],
      ['Curb Fern', 'Ollie over the hip', 1380]
    ]
  }
];
