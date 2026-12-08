// Public crown IDs also identify stored uploads. Positions are surface hits in the park GLB (metres, Y up).
// A redirect keeps old board links and queue IDs resolvable after two markers have been combined.
globalThis.StCloudCrownSpots = [
  {
    id: 'six-stair', name: 'Seven-Stair & Handrail',
    point: [17.27762, 1.58151, 3.23613],
    detail: 'Seven rises down from the east landing, with a double round handrail down the middle.',
    crown: { edition: 'challenge', goal: 'Land a trick down the seven or on the rail and roll away clean.' }
  },
  {
    id: 'manual-pad', name: 'Manual Pad',
    point: [25.71075, 1.485, -2.05686],
    detail: 'The level black pad between the two-stairs, with a higher face toward the street deck.'
  },
  {
    id: 'pyramid', name: 'Brick Pyramid',
    point: [1.19603, 1.10529, 0.36566],
    detail: 'The three brick-patterned faces and offset peak in the central plaza.'
  },
  {
    id: 'bowl', name: 'West Bowl',
    point: [-34.89044, -0.39, 2.59012],
    detail: 'The connected shallow and deep pockets at the pavilion end, joined by a waterfall.'
  },
  {
    id: 'long-ledge-1', name: 'Descending Ledge',
    point: [-10.81756, 1.06439, -9.25587],
    detail: 'The long black ledge that runs off the west deck and down the bank into the plaza.'
  },
  {
    id: 'long-ledge-2', name: 'Northeast Ledge',
    point: [36.9473, 1.315, -10.58902],
    detail: 'The long black-capped ledge between the north wedge and the east end quarter.'
  },
  {
    id: 'wave-bank', name: 'West Plaza Bank',
    point: [-12.34116, 0.46054, -1.67596],
    detail: 'The offset bank between the west deck and the sunken plaza, beside the Bank Ledge and mini quarter.'
  },
  {
    id: 'corner-quarter', name: 'Southeast Quarter',
    point: [33.97628, 1.95569, 8.68452],
    detail: 'The continuous south wall, rounded corner and east return above the high landing.'
  },
  {
    id: 'planter', name: 'Planter Ledges',
    point: [17.36904, 1.4104, 0.95225],
    detail: 'The black-capped planter rims, including the sloping hubba beside the stair set.'
  },
  {
    id: 'ledge-2', name: 'West Flat Ledge',
    point: [-33.74774, 1.22, -11.46509],
    detail: 'The first of the two matching black-capped blocks, between the entrance seat and the flat bar.'
  },
  {
    id: 'flat-bar-2', name: 'A-Frame Rail',
    point: [1.13508, 1.20568, -9.29396],
    detail: 'The round rail over the two banks, with a kink above the A-frame ridge.'
  },
  {
    id: 'l-ledge', name: 'L-Ledge',
    point: [32.7574, 1.27, -5.02788],
    detail: 'The two-armed black ledge bordering the east landing and southeast quarter.'
  },
  {
    id: 'bank-1', name: 'South Hip',
    point: [0.83798, 1.10454, 8.98924],
    detail: 'Two bank faces meet at the triangular landing across from the brick pyramid.'
  },
  {
    id: 'ledge-3', name: 'Bankside Flat Ledge',
    point: [-20.5686, 1.28, -11.39653],
    detail: 'The second matching flat ledge, between the west flat bar and the descending ledge.'
  },
  {
    id: 'wedge', name: 'North Wedge & Inset Ledge',
    point: [26.00023, 1.9, -12.9506],
    detail: 'The steep north wedge with a level steel grind block set across its ridge.'
  },
  { id: 'long-bank', name: 'South Quarter Wall', redirectTo: 'corner-quarter' },
  {
    id: 'ledge-1', name: 'Entrance Seat Ledge',
    point: [-45.17474, 1.34, -14.37517],
    detail: 'The red-capped, angled seat wall at the west entrance.'
  },
  {
    id: 'end-bank', name: 'East End Quarter',
    point: [51.26914, 1.56797, -7.618],
    detail: 'The straight quarter pipe and coping across the far east end of the park.'
  },
  {
    id: 'ledge-4', name: 'A-Frame Ledge',
    point: [1.10461, 1.2, -6.55148],
    detail: 'The peaked black ledge and curved transition on the plaza side of the A-frame.'
  },
  {
    id: 'rail', name: 'East Bank Rail',
    point: [13.65907, 1.47049, -8.96639],
    detail: 'The kinked round rail from the street deck down the east bank into the plaza.'
  },
  {
    id: 'flat-bar-1', name: 'West Flat Bar',
    point: [-27.27244, 1.292, -8.85592],
    detail: 'The low square double rail on three posts, between the two west flat ledges.'
  },
  {
    id: 'bank-ledge', name: 'Bank Ledge',
    point: [-13.10296, 1.245, -5.25642],
    detail: 'The five-sided black platform overlooking the brick pyramid from the west bank.'
  },
  {
    id: 'bank-2', name: 'East Plaza Bank',
    point: [12.79824, 0.65803, -5.94204],
    detail: 'The bank between the street deck and central plaza, turning toward the planter.'
  },
  {
    id: 'mini-quarter', name: 'Mini Quarter',
    point: [-16.41679, 1.84, 1.82832],
    detail: 'The short curved ridge between the bowl deck and the lower plaza lane.'
  },
  {
    id: 'bench', name: 'Bowl Seat Ledge',
    point: [-29.10076, 1.38, 15.51025],
    detail: 'The angled red-capped seat wall just outside the deep bowl pocket.'
  },
  {
    id: 'box', name: 'Pyramid Granite Pad',
    point: [0.95225, 0.39, 3.14623],
    detail: 'The low rectangular granite pad set into the plaza side of the brick pyramid.'
  },
  {
    id: 'pool-blocks', name: 'Pool Block Extension',
    point: [-42.31799, 1.30003, 11.57936],
    detail: 'The raised arc of precast pool coping above the tile band at the deep end of the bowl.'
  },
  {
    id: 'two-stairs', name: 'Two-Stairs & Kickers',
    point: [23.59295, 1.10064, -1.00558],
    detail: 'The paired two-stairs and adjoining kickers on either side of the manual pad. Both sides share this crown.'
  },
  {
    id: 'stair-bank', name: 'Stair-Side Bank',
    point: [17.36904, 0.68047, 6.4753],
    detail: 'The bank directly beside the open side of the seven-stair, from the plaza up to the high landing.'
  }
];
