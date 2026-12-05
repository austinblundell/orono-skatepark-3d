// Heritage Park Skate Plaza, St. Cloud. One crown per named obstacle on the 2D map (positions are in
// st-cloud/map-data.js, made by st-cloud-skatepark/build_map.py). The standings are demo data: fictional
// skaters and points, like Orono's demo boards.
globalThis.StCloudCrownSpots = [
  {
    id: 'six-stair', name: '6-Stair + Rail',
    detail: 'Six steps down toward the south edge, with a handrail.',
    crown: { edition: 'challenge', goal: 'Land a trick down the six or on the rail and roll away clean.' },
    runs: [
      ['Granite Gus', 'Frontside boardslide down the rail', 3360],
      ['Little Static', 'Kickflip down the six', 3110],
      ['Kettle Kai', 'Backside 50-50 down the rail', 2690],
      ['Nina Nine', 'Frontside 180 down the six', 2280],
      ['Quarry Rae', 'Ollie down the six', 1720]
    ]
  },
  {
    id: 'manual-pad', name: 'Manual Pad',
    detail: 'The low pad east of the stairs.',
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
    id: 'pyramid', name: 'Pyramid',
    detail: 'The red brick pyramid in the middle of the plaza.',
    runs: [
      ['Granite Gus', 'Tre flip over the peak', 3240],
      ['Penny Arc', 'Frontside flip over the hip', 2880],
      ['Cassette Kid', 'Backside 180 over the corner', 2450],
      ['Quarry Rae', 'Kickflip over the hip', 2040],
      ['Tess Tape', 'Ollie over the peak', 1530]
    ]
  },
  {
    id: 'bowl', name: 'Bowl',
    detail: 'The two-pocket bowl at the west end.',
    runs: [
      ['Penny Arc', 'Backside air over the pocket', 3180],
      ['Cassette Kid', 'Frontside 50-50 through the pocket', 2830],
      ['Kettle Kai', 'Lien to tail', 2410],
      ['Granite Gus', 'Frontside carve grind', 1970],
      ['Mississippi Mae', 'Rock and roll', 1440]
    ]
  },
  {
    id: 'long-ledge-1', name: 'Long Ledge 1',
    detail: 'The long ledge along the top of the Wave Bank.',
    runs: [
      ['Little Static', 'Backside overcrook', 3050],
      ['Granite Gus', 'Frontside 5-0 to fakie', 2640],
      ['Penny Arc', 'Backside smith grind', 2280],
      ['Quarry Rae', 'Frontside noseslide', 1890],
      ['Cassette Kid', 'Backside 50-50', 1470]
    ]
  },
  {
    id: 'long-ledge-2', name: 'Long Ledge 2',
    detail: 'The long ledge on the road side of the east end.',
    runs: [
      ['Nina Nine', 'Frontside overcrook', 3020],
      ['Granite Gus', 'Backside smith grind', 2660],
      ['Husky Hal', 'Frontside 5-0', 2250],
      ['Tess Tape', 'Backside noseslide', 1830],
      ['Mississippi Mae', 'Frontside 50-50', 1410]
    ]
  },
  {
    id: 'wave-bank', name: 'Wave Bank',
    detail: 'The S-shaped bank that winds from Long Ledge 1 down to the south edge.',
    runs: [
      ['Kettle Kai', 'Kickflip over the crest', 2950],
      ['Little Static', 'Frontside 180 up the wave', 2580],
      ['Quarry Rae', 'Backside wallie', 2230],
      ['Mo Bearings', 'Pumped line, no pushing', 1840],
      ['Granite Gus', 'Ollie over the crest', 1420]
    ]
  },
  {
    id: 'corner-quarter', name: 'Corner Quarter',
    detail: 'The curved quarter pipe in the south-east corner.',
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
    detail: 'The ledges around the five-sided planter.',
    runs: [
      ['Northstar Nix', 'Frontside smith grind around the corner', 2910],
      ['Lou Two', 'Backside slappy crooked grind', 2520],
      ['Mississippi Mae', 'Frontside slappy', 2140],
      ['Pip Switch', 'Switch backside 50-50', 1780],
      ['Tess Tape', 'Backside 5-0', 1370]
    ]
  },
  {
    id: 'ledge-2', name: 'Ledge 2',
    detail: 'One of the two short ledges on the road side, west of Flat Bar 1.',
    runs: [
      ['Quarry Rae', 'Switch frontside noseslide', 2880],
      ['Wax Receipt', 'Backside nosegrind', 2450],
      ['Husky Hal', 'Frontside feeble grind', 2060],
      ['Tess Tape', 'Backside 50-50', 1640],
      ['Mississippi Mae', 'Frontside boardslide', 1290]
    ]
  },
  {
    id: 'flat-bar-2', name: 'Flat Bar 2',
    detail: 'The long flat bar in the middle of the plaza, north of the Pyramid.',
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
    detail: 'The L-shaped ledge at the east end.',
    runs: [
      ['Quarry Rae', 'Frontside 5-0 around the corner', 2860],
      ['Little Static', 'Backside crooked grind', 2500],
      ['Lo-Fi Luis', 'Frontside noseslide', 2130],
      ['June Bug', 'Backside 50-50', 1700],
      ['Northstar Nix', 'Frontside boardslide', 1330]
    ]
  },
  {
    id: 'bank-1', name: 'Bank 1',
    detail: 'The triangular bank on the south edge, below the Pyramid.',
    runs: [
      ['Little Static', 'Kickflip up the bank', 2830],
      ['Kettle Kai', 'Backside 180 to fakie', 2480],
      ['Lo-Fi Luis', 'Frontside wallride', 2060],
      ['Paver Pete', 'Fakie ollie', 1600],
      ['June Bug', 'Backside carve', 1140]
    ]
  },
  {
    id: 'ledge-3', name: 'Ledge 3',
    detail: 'The short ledge on the road side, east of Flat Bar 1.',
    runs: [
      ['Lo-Fi Luis', 'Kickflip backside 50-50', 2790],
      ['Kettle Kai', 'Frontside bluntslide', 2470],
      ['Mississippi Mae', 'Backside crooked grind', 2120],
      ['June Bug', 'Frontside nosegrind', 1780],
      ['Husky Hal', 'Backside 50-50', 1350]
    ]
  },
  {
    id: 'wedge', name: 'Wedge + Ledge',
    detail: 'The wedge bank on the road side, with a ledge on its slope.',
    runs: [
      ['Kettle Kai', 'Backside tailslide on the ledge', 2770],
      ['Penny Arc', 'Frontside nosegrind up the wedge', 2420],
      ['Granite Gus', 'Kickflip up the wedge', 2090],
      ['Cassette Kid', 'Backside 50-50', 1710],
      ['Lou Two', 'Ollie up the wedge', 1250]
    ]
  },
  {
    id: 'long-bank', name: 'Long Bank',
    detail: 'The long bank along the south edge.',
    runs: [
      ['Northstar Nix', 'Frontside flip up the bank', 2760],
      ['Little Static', 'Backside bigspin', 2430],
      ['Husky Hal', 'Frontside wallride', 2070],
      ['Quarry Rae', 'Backside 180', 1690],
      ['Curb Fern', 'Ollie up the bank', 1180]
    ]
  },
  {
    id: 'ledge-1', name: 'Ledge 1',
    detail: 'The short ledge across the north-west corner, by the entrance path.',
    runs: [
      ['Granite Gus', 'Backside smith grind', 2740],
      ['Nina Nine', 'Frontside crooked grind', 2410],
      ['Kettle Kai', 'Backside tailslide', 2130],
      ['Lou Two', 'Frontside 50-50', 1720],
      ['Paver Pete', 'Backside 5-0', 1360]
    ]
  },
  {
    id: 'end-bank', name: 'End Bank',
    detail: 'The bank at the far east end of the plaza.',
    runs: [
      ['Granite Gus', 'Backside wallride', 2690],
      ['Wax Receipt', 'Fakie frontside 180', 2340],
      ['Kettle Kai', 'Kickflip up the bank', 2000],
      ['Paver Pete', 'Backside kickturn', 1560],
      ['June Bug', 'Ollie up the bank', 1150]
    ]
  },
  {
    id: 'ledge-4', name: 'Ledge 4',
    detail: 'The ledge just south of Flat Bar 2.',
    runs: [
      ['Mississippi Mae', 'Frontside crooked grind', 2690],
      ['Wax Receipt', 'Nollie backside tailslide', 2370],
      ['Kettle Kai', 'Backside 5-0', 2010],
      ['Lou Two', 'Frontside noseslide', 1690],
      ['Curb Fern', 'Backside 50-50', 1240]
    ]
  },
  {
    id: 'rail', name: 'Rail',
    detail: 'The short rail beside the Manual Pad.',
    runs: [
      ['Pip Switch', 'Switch backside boardslide', 2640],
      ['Lo-Fi Luis', 'Frontside feeble', 2310],
      ['Northstar Nix', 'Backside smith grind', 2020],
      ['Mo Bearings', 'Frontside 50-50', 1590],
      ['Curb Fern', 'Backside boardslide', 1220]
    ]
  },
  {
    id: 'flat-bar-1', name: 'Flat Bar 1',
    detail: 'The low flat bar between Ledges 2 and 3.',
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
    detail: 'The five-sided block where the Wave Bank meets Long Ledge 1.',
    runs: [
      ['Cassette Kid', 'Backside tailslide', 2560],
      ['Northstar Nix', 'Frontside nosegrind', 2240],
      ['Tess Tape', 'Crooked grind', 1970],
      ['Lou Two', 'Backside 50-50', 1610],
      ['Paver Pete', 'Frontside slappy', 1180]
    ]
  },
  {
    id: 'bank-2', name: 'Bank 2',
    detail: 'The narrow bank on the road side, next to the planter.',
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
    detail: 'The small quarter pipe on the west side of the Wave Bank.',
    runs: [
      ['Penny Arc', 'Backside disaster', 2520],
      ['Husky Hal', 'Frontside rock and roll', 2190],
      ['June Bug', 'Fakie ollie', 1830],
      ['Mississippi Mae', 'Rock to fakie', 1520],
      ['Curb Fern', 'Frontside kickturn', 1090]
    ]
  },
  {
    id: 'bench', name: 'Bench',
    detail: 'The concrete bench on the south-west edge, beside the bowl.',
    runs: [
      ['Lou Two', 'Slappy crooked grind', 2480],
      ['Husky Hal', 'Backside tailslide', 2190],
      ['Paver Pete', 'Frontside 50-50', 1820],
      ['Tess Tape', 'Backside boardslide', 1460],
      ['Quarry Rae', 'Wallie', 1130]
    ]
  },
  {
    id: 'box', name: 'Box',
    detail: 'The small box beside the Pyramid.',
    runs: [
      ['Husky Hal', 'Frontside crooked grind', 2380],
      ['June Bug', 'Backside noseblunt', 2210],
      ['Northstar Nix', 'Frontside 5-0', 1880],
      ['Mo Bearings', 'Backside 50-50', 1520],
      ['Mississippi Mae', 'Frontside boardslide', 1160]
    ]
  }
];
