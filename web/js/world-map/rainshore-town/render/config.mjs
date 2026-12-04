// Master spatial coordinate contract, lighting keyframes, and render preset
// for Rainshore Town (雨岸微缩町) V2 — 34m x 34m true 1:1 human-scale diorama.
// Coordinate system: Three.js r187, Y-up, 1 unit = 1m (character height 1.55m).

export const WORLD_ID = 'rainshore-town';
export const HOME_BEDROOM_Z = 10.6;
export const HOME_HEARTH = Object.freeze([-8.98, -7.00, 7.06, 8.58]);

export const BOUNDS = Object.freeze({
  half: 17.0,
  size: 34.0,
  minX: -17.0,
  maxX: 17.0,
  minZ: -17.0,
  maxZ: 17.0,
  plinthBottomY: -1.70,
  // Elevations (strictly calibrated for 1:1 human scale & first-person walkability)
  canalBedY: -1.28,
  waterY: -0.68,
  roadY: 0.0,
  roadReflectY: 0.011,
  northSidewalkY: 0.18,
  shopFloorY: 0.28,
  southYardY: 0.40,
  homeGenkanY: 0.56,
  homeEngawaY: 0.64,
  homeFloor1Y: 0.68,
  homeFloor2Y: 3.68,
  bridgePeakY: 0.98,
});

export const ZONES = Object.freeze({
  // Sunken stone canal across the diorama (3.8m wide)
  canal: { minX: -17.0, maxX: 17.0, minZ: 0.3, maxZ: 4.1, centerZ: 2.2, width: 3.8 },
  // Arched cedar-and-stone footbridge spanning the canal
  bridge: { centerX: -1.2, width: 2.5, minX: -2.45, maxX: 0.05, startZ: 0.05, endZ: 4.35 },
  // Waterfront stone steps & moored skiff landing
  pier: { minX: 4.6, maxX: 8.6, minZ: 2.95, maxZ: 4.25, deckY: -0.30 },
  // North bank promenade & wet tram boulevard
  promenade: { minX: -17.0, maxX: 17.0, minZ: -0.6, maxZ: 0.3, y: 0.18 },
  boulevard: { minX: -17.0, maxX: 17.0, minZ: -4.4, maxZ: -0.6, y: 0.0 },
  tramTrackZ: -1.75,
  northSidewalk: { minX: -17.0, maxX: 17.0, minZ: -5.6, maxZ: -4.4, y: 0.18 },
  // Commercial row (authentic 1:1 proportions)
  ramen: { minX: -15.4, maxX: -10.2, minZ: -10.6, maxZ: -5.6 },        // 5.2m x 5.0m
  konbini: { minX: -9.4, maxX: -2.0, minZ: -11.0, maxZ: -5.6, cornerRadius: 1.4 }, // 7.4m x 5.4m
  vinylCafe: { minX: -1.0, maxX: 4.8, minZ: -10.8, maxZ: -5.6 },       // 5.8m x 5.2m
  laundry: { minX: 5.8, maxX: 10.8, minZ: -10.2, maxZ: -5.6 },         // 5.0m x 4.6m
  apartment: { minX: 6.8, maxX: 15.2, minZ: -16.0, maxZ: -11.0 },      // 8.4m x 5.0m, 3F
  // South bank elevated residential sanctuary (authentic 1:1 room sizes)
  home: { minX: -11.8, maxX: 1.2, minZ: 5.9, maxZ: 14.3 },             // 13.0m x 8.4m, 2F
  engawa: { minX: -14.2, maxX: -11.8, minZ: 6.4, maxZ: 13.8 },         // 2.4m x 7.4m
  onsen: { minX: 2.2, maxX: 8.2, minZ: 9.8, maxZ: 14.8 },              // 6.0m x 5.0m
  greenhouse: { minX: 9.0, maxX: 14.8, minZ: 9.8, maxZ: 14.8 },        // 5.8m x 5.0m
  gardenBeds: { minX: 8.2, maxX: 14.8, minZ: 5.4, maxZ: 9.2 },         // 4 raised beds
  bikeShelter: { minX: 3.4, maxX: 7.6, minZ: 6.1, maxZ: 9.1 },         // covered bike bay
});

// Building footprints for GPU rain roof-occlusion [minX, maxX, minZ, maxZ, roofY, isHome]
export const RAIN_SHELTERS = Object.freeze([
  [-15.7, -9.9, -10.9, -5.2, 4.95, 0],   // Ramen Machiya + eaves
  [-9.6, -1.8, -11.2, -5.3, 3.85, 0],    // Konbini + canopy
  [-1.2, 5.0, -11.0, -5.0, 6.55, 0],     // Vinyl Book Cafe + awning
  [5.6, 11.0, -10.4, -5.2, 3.55, 0],     // Coin Laundry + canopy
  [6.6, 15.4, -16.2, -10.8, 9.75, 0],    // 3F Apartment
  [-14.4, 1.5, 5.6, 14.6, 7.15, 1],      // Hero Home + Engawa + Pergola
  [8.9, 14.9, 9.7, 14.9, 3.40, 0],       // Glass Greenhouse
  [ZONES.bikeShelter.minX, ZONES.bikeShelter.maxX, ZONES.bikeShelter.minZ, ZONES.bikeShelter.maxZ, 2.59, 0],
  [9.8, 12.8, -0.75, 0.25, 2.55, 0],     // Tram Stop Shelter
]);

// Dynamic 3-key lighting table consumed by Rain's World createWorldMapShell.
// Keys: [0] Crisp Shinkai Day, [1] Golden Twilight Dusk, [2] Luminous Rainy Night
export const DYNAMIC_LIGHTING = Object.freeze({
  keys: [
    {
      sunC: '#fff2da',
      sunI: 1.88,
      sunP: [-22, 38, 22],
      sky: '#d0eaff',
      ground: '#849482',
      hemiI: 1.08,
      bounceC: '#fff4df',
      bounceI: 0.38,
      envI: 0.82,
      night: 0,
      exp: 1.02,
      top: '#4e8ed4',
      bot: '#d8eaf8',
    },
    {
      sunC: '#ffa86c',
      sunI: 1.48,
      sunP: [-30, 16, 18],
      sky: '#ce92a8',
      ground: '#63536b',
      hemiI: 0.84,
      bounceC: '#f7b285',
      bounceI: 0.38,
      envI: 0.58,
      night: 0.50,
      exp: 1.00,
      top: '#1e2650',
      bot: '#e28a6b',
    },
    {
      // Calibrated luminous Japanese rainy-night studio rig (zero pitch-black crush)
      sunC: '#adc8fa',
      sunI: 1.32,
      sunP: [-16, 32, 14],
      sky: '#8baae8',
      ground: '#4a5878',
      hemiI: 0.88,
      bounceC: '#7b9be0',
      bounceI: 0.54,
      envI: 0.44,
      night: 1,
      exp: 1.02,
      top: '#070b1a',
      bot: '#1a2744',
    },
  ],
  rainTint: ['#0c152b', '#223352'],
  bouncePosition: [14, 10, -10],
  shadowTarget: [0, 0.5, 0],
  shadowBounds: { left: -24, right: 24, top: 24, bottom: -24, near: 1, far: 86 },
  shadowBias: -0.00026,
  shadowNormalBias: 0.020,
  shadowRadius: 2.2,
  sunCastShadow: true,
});

export const RENDER_PRESET = Object.freeze({
  toneMapping: 'aces',
  exposure: 1.02,
  post: { enabled: false },
  hideCssSky: true,
  hideStars: true,
  background: null,
  controls: {
    minDistance: 4.0,
    maxDistance: 92,
    minPolarAngle: 0.08,
    maxPolarAngle: Math.PI / 2 - 0.075,
    rotateSpeed: 0.65,
    zoomSpeed: 0.88,
    enablePan: true,
  },
});

export const CUTAWAY_MODES = Object.freeze([
  'exterior',
  'roof-off',
  'floor1-open',
  'auto-cutaway',
]);

export const CUTAWAY_LABELS = Object.freeze({
  exterior: '完整外观',
  'roof-off': '掀屋顶 · 2F露台',
  'floor1-open': '全剖切 · 1F室内',
  'auto-cutaway': '智能剖墙 · 360°',
});
