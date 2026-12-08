// Orono's textured GLB, in metres (Y up). Each pin ends on the named riding surface.
// A spot represents a line you can skate, including when two lines share a mesh.
globalThis.OronoCrownSpots = [
  {
    id: 'manny-pad', name: 'Manny Pad', judged: true,
    detail: 'The low, steel-edged manual pad alongside the Black Ledge.',
    mesh: 'recessed_manual_pad', point: [-7.60, 0.277, 10.40]
  },
  {
    id: 'black-ledge', name: 'Black Ledge',
    detail: 'The long black grind ledge above the Manny Pad.',
    mesh: 'long_bank_ledge', point: [-3.85, 0.591, 8.62]
  },
  {
    id: 'china-wall', name: 'China Wall',
    detail: 'The tall sand-colored bank between the gray quarters on the east side.',
    mesh: 'east_sand_bank', point: [15.88, 1.093, 7.20]
  },
  {
    id: 'the-gap', name: 'The Gap',
    detail: 'The missing section between the two kickers on the south side of the A-Frame.',
    crown: { edition: 'challenge', goal: 'Clear both lips in a single trick and ride away.' },
    mesh: 'terracotta_a_frame_and_wave', point: [5.70, 0.142, 6.85]
  },
  {
    id: 'a-frame', name: 'A-Frame',
    detail: 'The continuous bank-to-bank line beside the kinked black ledge.',
    mesh: 'terracotta_a_frame_and_wave', point: [5.55, 0.428, 3.75]
  },
  {
    id: 'flat-bar', name: 'Flat Bar',
    detail: 'The low practice rail parallel to the entrance bench.',
    mesh: 'south_flat_rail', point: [4.05, 0.367, 10.09]
  },
  {
    id: 'grind-bench', name: 'Grind Bench',
    detail: 'The freestanding low bench on the picnic-table side of the Flat Bar.',
    mesh: 'south_flat_grind_bench', point: [6.95, 0.396, 12.11]
  },
  {
    id: 'bank-rail', name: 'Bank Rail',
    detail: 'The short double-bar handrail down the west transfer bank.',
    mesh: 'transfer_bank_handrail', point: [-3.87, 0.742, 2.45]
  },
  {
    id: 'concrete-ball', name: 'Concrete Ball',
    detail: 'The half-buried concrete ball beside the transfer bank.',
    mesh: 'inset_concrete_sphere', point: [-5.70, 0.854, -0.66]
  },
  {
    id: 'wave-ledge', name: 'Wave Ledge',
    detail: 'The curved grind edge that climbs to the peak of the sand-colored wave.',
    mesh: 'descending_wave_grind_edge', point: [7.40, 0.707, 1.31]
  },
  {
    id: 'diagonal-spine', name: 'Diagonal Spine',
    detail: 'The short coping-topped spine with a rounded rollover at one end.',
    mesh: 'diagonal_spine_and_rollover', point: [9.70, 1.097, -6.85]
  },
  {
    id: 'bowl-pocket', name: 'Bowl Pocket',
    detail: 'The rounded end of the open bowl behind the triangular deck.',
    mesh: 'open_bowl_and_rounded_pocket', point: [-2.00, 0.725, -18.00]
  },
  {
    id: 'west-quarter', name: 'West Quarter',
    detail: 'The long return wall that carries the bowl coping down the west side.',
    mesh: 'west_return_quarter_and_peninsula_walls', point: [-15.70, 0.548, 5.30]
  },
  {
    id: 'east-hip', name: 'East Hip',
    detail: 'The diagonal gray transition where the east quarter changes direction.',
    mesh: 'east_hip_and_quarter_pipe', point: [16.52, 0.828, 0.30]
  }
];
