// Public crown IDs also identify stored uploads. Positions are surface hits in the park GLB (metres, Y up).
// A redirect keeps old board links and queue IDs resolvable after two markers have been combined.
// The runs below are the original fictional demo standings. Reviewed clips come from the shared queue.
globalThis.StCloudCrownSpots = [
  {
    id: 'six-stair', name: 'Seven-Stair & Handrail',
    point: [17.27762, 1.58151, 3.23613],
    detail: 'Seven rises down from the east landing, with a double round handrail down the middle.',
    crown: { edition: 'challenge', goal: 'Land a trick down the seven or on the rail and roll away clean.' },
    runs: [
      ['Granite Gus', 'Frontside boardslide down the rail', 3360],
      ['Little Static', 'Kickflip down the seven', 3110],
      ['Kettle Kai', 'Backside 50-50 down the rail', 2690],
      ['Nina Nine', 'Frontside 180 down the seven', 2280],
      ['Quarry Rae', 'Ollie down the seven', 1720]
    ]
  },
  {
    id: 'manual-pad', name: 'Manual Pad',
    point: [25.71075, 1.485, -2.05686],
    detail: 'The level black pad between the two-stairs, with a higher face toward the street deck.',
    crown: { edition: 'defended', defenses: 4 },
    runs: [
      ['Mississippi Mae', 'Nose manual · nollie flip out', 2980],
      ['June Bug', 'Manual · 180 out', 2620],
      ['Husky Hal', 'Kickflip nose manual', 2290],
      ['Pip Switch', 'Switch manual', 1850],
      ['Paver Pete', 'Manual', 1320]
    ]
  },
  {
    id: 'pyramid', name: 'Brick Pyramid',
    point: [1.19603, 1.10529, 0.36566],
    detail: 'The three brick-patterned faces and offset peak in the central plaza.',
    runs: [
      ['Granite Gus', 'Tre flip over the peak', 3240],
      ['Penny Arc', 'Frontside flip over the hip', 2880],
      ['Cassette Kid', 'Backside 180 over the corner', 2450],
      ['Quarry Rae', 'Kickflip over the hip', 2040],
      ['Tess Tape', 'Ollie over the peak', 1530]
    ]
  },
  {
    id: 'bowl', name: 'West Bowl',
    point: [-34.89044, -0.39, 2.59012],
    detail: 'The connected shallow and deep pockets at the pavilion end, joined by a waterfall.',
    runs: [
      ['Penny Arc', 'Backside air over the pocket', 3180],
      ['Cassette Kid', 'Frontside 50-50 through the pocket', 2830],
      ['Kettle Kai', 'Lien to tail', 2410],
      ['Granite Gus', 'Frontside carve grind', 1970],
      ['Mississippi Mae', 'Rock and roll', 1440]
    ]
  },
  {
    id: 'long-ledge-1', name: 'Descending Ledge',
    point: [-10.81756, 1.06439, -9.25587],
    detail: 'The long black ledge that runs off the west deck and down the bank into the plaza.',
    runs: [
      ['Little Static', 'Backside overcrook', 3050],
      ['Granite Gus', 'Frontside 5-0 to fakie', 2640],
      ['Penny Arc', 'Backside smith grind', 2280],
      ['Quarry Rae', 'Frontside noseslide', 1890],
      ['Cassette Kid', 'Backside 50-50', 1470]
    ]
  },
  {
    id: 'long-ledge-2', name: 'Northeast Ledge',
    point: [36.9473, 1.315, -10.58902],
    detail: 'The long black-capped ledge between the north wedge and the east end quarter.',
    runs: [
      ['Nina Nine', 'Frontside overcrook', 3020],
      ['Granite Gus', 'Backside smith grind', 2660],
      ['Husky Hal', 'Frontside 5-0', 2250],
      ['Tess Tape', 'Backside noseslide', 1830],
      ['Mississippi Mae', 'Frontside 50-50', 1410]
    ]
  },
  {
    id: 'wave-bank', name: 'West Plaza Bank',
    point: [-12.34116, 0.46054, -1.67596],
    detail: 'The offset bank between the west deck and the sunken plaza, beside the Bank Ledge and mini quarter.',
    runs: [
      ['Kettle Kai', 'Kickflip over the crest', 2950],
      ['Little Static', 'Frontside 180 up the wave', 2580],
      ['Quarry Rae', 'Backside wallie', 2230],
      ['Mo Bearings', 'Pumped line, no pushing', 1840],
      ['Granite Gus', 'Ollie over the crest', 1420]
    ]
  },
  {
    id: 'corner-quarter', name: 'Southeast Quarter',
    point: [33.97628, 1.95569, 8.68452],
    detail: 'The continuous south wall, rounded corner and east return above the high landing.',
    runs: [
      ['Cassette Kid', 'Backside air', 2920],
      ['Penny Arc', 'Frontside smith stall', 2540],
      ['Kettle Kai', 'Fakie 5-0 stall', 2170],
      ['Mo Bearings', 'Axle stall', 1720],
      ['Mississippi Mae', 'Rock to fakie', 1260]
    ]
  },
  {
    id: 'planter', name: 'Planter Ledges',
    point: [17.36904, 1.4104, 0.95225],
    detail: 'The black-capped planter rims, including the sloping hubba beside the stair set.',
    runs: [
      ['Northstar Nix', 'Frontside smith grind around the corner', 2910],
      ['Lou Two', 'Backside slappy crooked grind', 2520],
      ['Mississippi Mae', 'Frontside slappy', 2140],
      ['Pip Switch', 'Switch backside 50-50', 1780],
      ['Tess Tape', 'Backside 5-0', 1370]
    ]
  },
  {
    id: 'ledge-2', name: 'West Flat Ledge',
    point: [-33.74774, 1.22, -11.46509],
    detail: 'The first of the two matching black-capped blocks, between the entrance seat and the flat bar.',
    runs: [
      ['Quarry Rae', 'Switch frontside noseslide', 2880],
      ['Wax Receipt', 'Backside nosegrind', 2450],
      ['Husky Hal', 'Frontside feeble grind', 2060],
      ['Tess Tape', 'Backside 50-50', 1640],
      ['Mississippi Mae', 'Frontside boardslide', 1290]
    ]
  },
  {
    id: 'flat-bar-2', name: 'A-Frame Rail',
    point: [1.13508, 1.20568, -9.29396],
    detail: 'The round rail over the two banks, with a kink above the A-frame ridge.',
    runs: [
      ['Pip Switch', 'Switch backside feeble', 2870],
      ['Northstar Nix', 'Frontside lipslide', 2520],
      ['Lo-Fi Luis', 'Backside smith grind', 2170],
      ['Husky Hal', 'Frontside boardslide', 1730],
      ['Paver Pete', 'Backside 50-50', 1300]
    ]
  },
  {
    id: 'l-ledge', name: 'L-Ledge',
    point: [32.7574, 1.27, -5.02788],
    detail: 'The two-armed black ledge bordering the east landing and southeast quarter.',
    runs: [
      ['Quarry Rae', 'Frontside 5-0 around the corner', 2860],
      ['Little Static', 'Backside crooked grind', 2500],
      ['Lo-Fi Luis', 'Frontside noseslide', 2130],
      ['June Bug', 'Backside 50-50', 1700],
      ['Northstar Nix', 'Frontside boardslide', 1330]
    ]
  },
  {
    id: 'bank-1', name: 'South Hip',
    point: [0.83798, 1.10454, 8.98924],
    detail: 'Two bank faces meet at the triangular landing across from the brick pyramid.',
    runs: [
      ['Little Static', 'Kickflip up the bank', 2830],
      ['Kettle Kai', 'Backside 180 to fakie', 2480],
      ['Lo-Fi Luis', 'Frontside wallride', 2060],
      ['Paver Pete', 'Fakie ollie', 1600],
      ['June Bug', 'Backside carve', 1140]
    ]
  },
  {
    id: 'ledge-3', name: 'Bankside Flat Ledge',
    point: [-20.5686, 1.28, -11.39653],
    detail: 'The second matching flat ledge, between the west flat bar and the descending ledge.',
    runs: [
      ['Lo-Fi Luis', 'Kickflip backside 50-50', 2790],
      ['Kettle Kai', 'Frontside bluntslide', 2470],
      ['Mississippi Mae', 'Backside crooked grind', 2120],
      ['June Bug', 'Frontside nosegrind', 1780],
      ['Husky Hal', 'Backside 50-50', 1350]
    ]
  },
  {
    id: 'wedge', name: 'North Wedge & Inset Ledge',
    point: [26.00023, 1.9, -12.9506],
    detail: 'The steep north wedge with a level steel grind block set across its ridge.',
    runs: [
      ['Kettle Kai', 'Backside tailslide on the ledge', 2770],
      ['Penny Arc', 'Frontside nosegrind up the wedge', 2420],
      ['Granite Gus', 'Kickflip up the wedge', 2090],
      ['Cassette Kid', 'Backside 50-50', 1710],
      ['Lou Two', 'Ollie up the wedge', 1250]
    ]
  },
  { id: 'long-bank', name: 'South Quarter Wall', redirectTo: 'corner-quarter' },
  {
    id: 'ledge-1', name: 'Entrance Seat Ledge',
    point: [-45.17474, 1.34, -14.37517],
    detail: 'The red-capped, angled seat wall at the west entrance.',
    runs: [
      ['Granite Gus', 'Backside smith grind', 2740],
      ['Nina Nine', 'Frontside crooked grind', 2410],
      ['Kettle Kai', 'Backside tailslide', 2130],
      ['Lou Two', 'Frontside 50-50', 1720],
      ['Paver Pete', 'Backside 5-0', 1360]
    ]
  },
  {
    id: 'end-bank', name: 'East End Quarter',
    point: [51.26914, 1.56797, -7.618],
    detail: 'The straight quarter pipe and coping across the far east end of the park.',
    runs: [
      ['Granite Gus', 'Backside wallride', 2690],
      ['Wax Receipt', 'Fakie frontside 180', 2340],
      ['Kettle Kai', 'Kickflip up the quarter', 2000],
      ['Paver Pete', 'Backside kickturn', 1560],
      ['June Bug', 'Ollie up the quarter', 1150]
    ]
  },
  {
    id: 'ledge-4', name: 'A-Frame Ledge',
    point: [1.10461, 1.2, -6.55148],
    detail: 'The peaked black ledge and curved transition on the plaza side of the A-frame.',
    runs: [
      ['Mississippi Mae', 'Frontside crooked grind', 2690],
      ['Wax Receipt', 'Nollie backside tailslide', 2370],
      ['Kettle Kai', 'Backside 5-0', 2010],
      ['Lou Two', 'Frontside noseslide', 1690],
      ['Curb Fern', 'Backside 50-50', 1240]
    ]
  },
  {
    id: 'rail', name: 'East Bank Rail',
    point: [13.65907, 1.47049, -8.96639],
    detail: 'The kinked round rail from the street deck down the east bank into the plaza.',
    runs: [
      ['Pip Switch', 'Switch backside boardslide', 2640],
      ['Lo-Fi Luis', 'Frontside feeble', 2310],
      ['Northstar Nix', 'Backside smith grind', 2020],
      ['Mo Bearings', 'Frontside 50-50', 1590],
      ['Curb Fern', 'Backside boardslide', 1220]
    ]
  },
  {
    id: 'flat-bar-1', name: 'West Flat Bar',
    point: [-27.27244, 1.292, -8.85592],
    detail: 'The low square double rail on three posts, between the two west flat ledges.',
    runs: [
      ['Northstar Nix', 'Backside lipslide', 2610],
      ['Pip Switch', 'Switch frontside boardslide', 2330],
      ['Mo Bearings', 'Frontside 50-50', 1940],
      ['Paver Pete', 'Backside boardslide', 1560],
      ['Curb Fern', 'Frontside 5-0', 1210]
    ]
  },
  {
    id: 'bank-ledge', name: 'Bank Ledge',
    point: [-13.10296, 1.245, -5.25642],
    detail: 'The five-sided black platform overlooking the brick pyramid from the west bank.',
    runs: [
      ['Cassette Kid', 'Backside tailslide', 2560],
      ['Northstar Nix', 'Frontside nosegrind', 2240],
      ['Tess Tape', 'Crooked grind', 1970],
      ['Lou Two', 'Backside 50-50', 1610],
      ['Paver Pete', 'Frontside slappy', 1180]
    ]
  },
  {
    id: 'bank-2', name: 'East Plaza Bank',
    point: [12.79824, 0.65803, -5.94204],
    detail: 'The bank between the street deck and central plaza, turning toward the planter.',
    runs: [
      ['Quarry Rae', 'Frontside pop shove-it up the bank', 2540],
      ['Wax Receipt', 'Nollie backside 180', 2250],
      ['Husky Hal', 'Frontside 180 to fakie', 1930],
      ['Curb Fern', 'Ollie up the bank', 1480],
      ['Granite Gus', 'Backside wallie', 1190]
    ]
  },
  {
    id: 'mini-quarter', name: 'Mini Quarter',
    point: [-16.41679, 1.84, 1.82832],
    detail: 'The short curved ridge between the bowl deck and the lower plaza lane.',
    runs: [
      ['Penny Arc', 'Backside disaster', 2520],
      ['Husky Hal', 'Frontside rock and roll', 2190],
      ['June Bug', 'Fakie ollie', 1830],
      ['Mississippi Mae', 'Rock to fakie', 1520],
      ['Curb Fern', 'Frontside kickturn', 1090]
    ]
  },
  {
    id: 'bench', name: 'Bowl Seat Ledge',
    point: [-29.10076, 1.38, 15.51025],
    detail: 'The angled red-capped seat wall just outside the deep bowl pocket.',
    runs: [
      ['Lou Two', 'Slappy crooked grind', 2480],
      ['Husky Hal', 'Backside tailslide', 2190],
      ['Paver Pete', 'Frontside 50-50', 1820],
      ['Tess Tape', 'Backside boardslide', 1460],
      ['Quarry Rae', 'Wallie', 1130]
    ]
  },
  {
    id: 'box', name: 'Pyramid Granite Pad',
    point: [0.95225, 0.39, 3.14623],
    detail: 'The low rectangular granite pad set into the plaza side of the brick pyramid.',
    runs: [
      ['Husky Hal', 'Frontside crooked grind', 2380],
      ['June Bug', 'Backside noseblunt', 2210],
      ['Northstar Nix', 'Frontside 5-0', 1880],
      ['Mo Bearings', 'Backside 50-50', 1520],
      ['Mississippi Mae', 'Frontside boardslide', 1160]
    ]
  },
  {
    id: 'pool-blocks', name: 'Pool Block Extension',
    point: [-42.31799, 1.30003, 11.57936],
    detail: 'The raised arc of precast pool coping above the tile band at the deep end of the bowl.',
    runs: []
  },
  {
    id: 'two-stairs', name: 'Two-Stairs & Kickers',
    point: [23.59295, 1.10064, -1.00558],
    detail: 'The paired two-stairs and adjoining kickers on either side of the manual pad. Both sides share this crown.',
    runs: []
  },
  {
    id: 'stair-bank', name: 'Stair-Side Bank',
    point: [17.36904, 0.68047, 6.4753],
    detail: 'The bank directly beside the open side of the seven-stair, from the plaza up to the high landing.',
    runs: []
  }
];
