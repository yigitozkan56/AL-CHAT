export const THEME_VAR_KEYS = [
  '--bg',
  '--rail-bg',
  '--sidebar-bg',
  '--panel-bg',
  '--surface',
  '--surface-hover',
  '--border',
  '--text',
  '--muted',
  '--brand-red',
  '--bubble-sent',
  '--bubble-received',
];

function createTheme([
  id,
  name,
  mode,
  bg,
  railBg,
  sidebarBg,
  panelBg,
  surface,
  surfaceHover,
  border,
  accent,
  bubbleSent,
  bubbleRecv,
  textOverride,
  mutedOverride,
]) {
  const isLight = mode === 'light';
  return {
    id,
    name,
    mode,
    swatches: [bg, accent, bubbleSent],
    vars: {
      '--bg': bg,
      '--rail-bg': railBg,
      '--sidebar-bg': sidebarBg,
      '--panel-bg': panelBg,
      '--surface': surface,
      '--surface-hover': surfaceHover,
      '--border': border,
      '--text': textOverride || (isLight ? '#111827' : '#f1f5f9'),
      '--muted': mutedOverride || (isLight ? '#4b5563' : '#94a3b8'),
      '--brand-red': accent,
      '--bubble-sent': bubbleSent,
      '--bubble-received': bubbleRecv,
    },
  };
}

// 54 curated themes (6 collections x 9 themes); first 10 are visible before expanding.
const THEME_SPECS = [
  // --- 1..9: AL-Chat Crimson & Rich Darks ---
  ['al-crimson', 'AL Crimson', 'dark', '#0c0b0e', '#08070a', '#131117', '#18151d', '#221d29', '#2e2738', '#382f44', '#e53935', '#7f1d1d', '#231e2a'],
  ['ruby-obsidian', 'Yakut Obsidyen', 'dark', '#070709', '#050507', '#100d12', '#141017', '#1e1722', '#291f2e', '#3a283d', '#f43f5e', '#881337', '#1d1721'],
  ['velvet-garnet', 'Kadife Lal', 'dark', '#110b0e', '#0c070a', '#191015', '#1f141a', '#291a23', '#36222e', '#472c3c', '#e11d48', '#9f1239', '#271a22'],
  ['ember-forge', 'Kor Ocağı', 'dark', '#120d0a', '#0c0907', '#1a120e', '#211711', '#2c1e16', '#3a271d', '#4b3326', '#f97316', '#9a3412', '#261b15'],
  ['cherry-noir', 'Vişne Gece', 'dark', '#0f090d', '#090508', '#170e14', '#1d1219', '#271822', '#33202d', '#442b3c', '#ec4899', '#831843', '#241720'],
  ['blood-orange', 'Kan Portakalı', 'dark', '#110c09', '#0b0705', '#1a110d', '#201510', '#2b1c15', '#38241b', '#4b3124', '#ef4444', '#b91c1c', '#281b15'],
  ['rosewood-ink', 'Gül Ağacı', 'dark', '#120e10', '#0b080a', '#1b1417', '#22191d', '#2d2127', '#3a2a32', '#4c3842', '#fb7185', '#9f1239', '#281e23'],
  ['copper-ash', 'Bakır Külü', 'dark', '#12100f', '#0b0a09', '#1b1715', '#211c1a', '#2c2522', '#39302c', '#4b403a', '#ea580c', '#9a3412', '#28221f'],
  ['magenta-pulse', 'Fuşya Nabız', 'dark', '#110a14', '#0b060d', '#190f1e', '#201327', '#2b1a34', '#392245', '#4c2e5c', '#d946ef', '#86198f', '#26182e'],

  // --- 10..18: Discord & Deep Slate / OLED ---
  ['blurple-night', 'Discord Blurple', 'dark', '#111218', '#0c0d12', '#1a1c26', '#212431', '#2a2d3d', '#35394d', '#434861', '#5865f2', '#4338ca', '#262938'],
  ['midnight-indigo', 'Gece Çiviti', 'dark', '#0b0e1a', '#070912', '#111629', '#161c34', '#1e2645', '#283259', '#344173', '#6366f1', '#3730a3', '#1d243f'],
  ['oled-void', 'Saf OLED', 'dark', '#000000', '#000000', '#08080b', '#0d0d12', '#15151d', '#1f1f2b', '#2b2b3b', '#38bdf8', '#0369a1', '#14141c'],
  ['graphite-pro', 'Grafit Pro', 'dark', '#141517', '#0e0f11', '#1c1d21', '#222429', '#2b2e35', '#363a42', '#454a54', '#3b82f6', '#1d4ed8', '#272a31'],
  ['cobalt-studio', 'Kobalt Stüdyo', 'dark', '#0a101d', '#060a14', '#10192d', '#142038', '#1c2b4a', '#24375e', '#30487a', '#2563eb', '#1e40af', '#192642'],
  ['storm-slate', 'Fırtına Kayrak', 'dark', '#0f172a', '#090e1a', '#162038', '#1c2945', '#253558', '#30446e', '#3f578a', '#0ea5e9', '#0369a1', '#202f4d'],
  ['cyber-navy', 'Siber Lacivert', 'dark', '#070f1a', '#040a12', '#0d192b', '#122136', '#192d47', '#213a5c', '#2c4d78', '#22d3ee', '#0e7490', '#16273e'],
  ['twilight-plum', 'Alacakaranlık', 'dark', '#130e1c', '#0c0813', '#1c1529', '#231b33', '#2e2442', '#3a2d54', '#4c3c6e', '#a855f7', '#6b21a8', '#2a203c'],
  ['steel-monolith', 'Çelik Monolit', 'dark', '#121417', '#0c0e10', '#1a1d22', '#20242a', '#292e36', '#353b45', '#454d59', '#64748b', '#334155', '#262b33'],

  // --- 19..27: Nature, Emerald & Ocean ---
  ['whatsapp-forest', 'Zümrüt Orman', 'dark', '#0b141a', '#081014', '#111b21', '#162229', '#1e2c34', '#263842', '#2f4552', '#00a884', '#005c4b', '#202c33'],
  ['deep-emerald', 'Derin Yeşim', 'dark', '#07130f', '#040c0a', '#0d1e18', '#11261f', '#17332a', '#1e4236', '#285647', '#10b981', '#047857', '#163027'],
  ['pine-shadow', 'Çam Gölgesi', 'dark', '#0a120d', '#060c08', '#101d15', '#15241b', '#1c3024', '#243e2f', '#2f503c', '#22c55e', '#15803d', '#192b20'],
  ['abyssal-teal', 'Abisal Turkuaz', 'dark', '#071316', '#040c0e', '#0d1f24', '#11272d', '#17343c', '#1f444e', '#295865', '#14b8a6', '#0f766e', '#163138'],
  ['arctic-fjord', 'Arktik Fiyort', 'dark', '#09131a', '#050c12', '#101f29', '#142733', '#1b3444', '#234257', '#2e556f', '#06b6d4', '#0e7490', '#19303f'],
  ['ocean-trench', 'Okyanus Çukuru', 'dark', '#060e18', '#040910', '#0c1829', '#102036', '#162b47', '#1d385c', '#264977', '#0284c7', '#0369a1', '#142740'],
  ['moss-velvet', 'Yosun Kadife', 'dark', '#0e130c', '#090c08', '#151d12', '#1b2517', '#24311e', '#2f4027', '#3d5333', '#84cc16', '#4d7c0f', '#212d1c'],
  ['mint-midnight', 'Nane Gece', 'dark', '#091412', '#050d0c', '#0f201d', '#142925', '#1b3732', '#234740', '#2e5c53', '#34d399', '#059669', '#18322d'],
  ['lagoon-breeze', 'Lagün Esintisi', 'dark', '#081318', '#050c10', '#0e1f26', '#122730', '#183440', '#204453', '#2a586b', '#2dd4bf', '#0f766e', '#16303b'],

  // --- 28..36: Neon, Cyberpunk & Synthwave ---
  ['cyberpunk-gold', 'Siberpunk 2077', 'dark', '#0e0c07', '#080704', '#17140c', '#1e190f', '#292214', '#362d1a', '#4c3f22', '#facc15', '#854d0e', '#241e12', '#fef9c3', '#ca8a04'],
  ['synthwave-84', 'Synthwave 84', 'dark', '#160b24', '#0f071a', '#201136', '#281542', '#351c57', '#442470', '#5a3094', '#f472b6', '#be185d', '#2f194d'],
  ['matrix-terminal', 'Matrix Terminali', 'dark', '#040a05', '#020603', '#071309', '#0a1a0d', '#0e2412', '#143219', '#1c4723', '#22c55e', '#166534', '#0c1f10', '#dcfce7', '#4ade80'],
  ['tokyo-neon', 'Tokyo Neon', 'dark', '#0c0b16', '#07060f', '#141326', '#1a1830', '#232040', '#2e2a54', '#3d386e', '#ff2a85', '#9d174d', '#201d3a'],
  ['laser-violet', 'Lazer Mor', 'dark', '#0f091a', '#090510', '#170f29', '#1e1336', '#281a47', '#34225c', '#452d78', '#8b5cf6', '#5b21b6', '#241740'],
  ['acid-lime', 'Asit Limon', 'dark', '#0c1008', '#070a05', '#131a0d', '#192211', '#212e16', '#2c3c1d', '#3a4f26', '#a3e635', '#4d7c0f', '#1e2914'],
  ['holo-cyan', 'Holo Camgöbeği', 'dark', '#071014', '#040a0d', '#0d1c24', '#11242e', '#17303d', '#1e3e4f', '#285166', '#00f5d4', '#0f766e', '#152b36'],
  ['plasma-pink', 'Plazma Pembe', 'dark', '#160914', '#0e050d', '#210e1e', '#2a1226', '#371732', '#471e41', '#5c2854', '#ec4899', '#9d174d', '#31142d'],
  ['arcade-amber', 'Atari Kehribar', 'dark', '#130e06', '#0c0904', '#1d1509', '#251b0c', '#322410', '#412f15', '#553d1b', '#f59e0b', '#b45309', '#2b1f0e'],

  // --- 37..45: Warm Dark, Coffee & Dev Classics ---
  ['espresso-roast', 'Espresso Kavrum', 'dark', '#120e0c', '#0b0807', '#1b1512', '#221a16', '#2d231e', '#3a2d26', '#4c3b32', '#d97706', '#92400e', '#281f1a'],
  ['nordic-dusk', 'Nordik Alaca', 'dark', '#242933', '#1c2028', '#2e3440', '#333a47', '#3b4252', '#434c5e', '#4c566a', '#88c0d0', '#4c566a', '#3b4252'],
  ['dracula-classic', 'Drakula Klasik', 'dark', '#1e1f29', '#171820', '#282a36', '#2d303e', '#373a4b', '#44475a', '#565a72', '#bd93f9', '#6d28d9', '#343746'],
  ['catppuccin-mocha', 'Catppuccin Mocha', 'dark', '#181825', '#11111b', '#1e1e2e', '#242437', '#313244', '#3e4057', '#45475a', '#cba6f7', '#585b70', '#313244', '#cdd6f4', '#a6adc8'],
  ['gruvbox-dark', 'Gruvbox Koyu', 'dark', '#1d2021', '#141617', '#282828', '#2e2c2a', '#3c3836', '#504945', '#665c54', '#fe8019', '#af3a03', '#3c3836', '#ebdbb2', '#a89984'],
  ['solarized-dark', 'Solarized Koyu', 'dark', '#00212b', '#001921', '#002b36', '#04323f', '#073642', '#0b4452', '#175766', '#2aa198', '#0d6b64', '#073642', '#eee8d5', '#93a1a1'],
  ['monokai-pro', 'Monokai Pro', 'dark', '#1e1d20', '#161518', '#27262a', '#2d2c31', '#38373d', '#45444c', '#57555f', '#ffd866', '#9d6b00', '#36353b'],
  ['volcanic-gold', 'Volkanik Altın', 'dark', '#110f0d', '#0a0908', '#1a1714', '#211d19', '#2c2621', '#38312a', '#4a4037', '#eab308', '#a16207', '#27221d'],
  ['terracotta-night', 'Terakota Gece', 'dark', '#150e0c', '#0e0908', '#201512', '#281a16', '#34221d', '#432c25', '#573a31', '#e07a5f', '#9b422b', '#2f1f1a'],

  // --- 46..54: Light, Pastel & Paper Themes ---
  ['nordic-frost', 'Kuzey Buzu', 'light', '#e5e9f0', '#dbe1ea', '#eceff4', '#f8fafc', '#ffffff', '#edf2f7', '#cbd5e1', '#3b82f6', '#dbeafe', '#ffffff', '#1e293b', '#475569'],
  ['matcha-latte', 'Matcha Latte', 'light', '#edf3eb', '#e2ecdf', '#f4f8f2', '#fafcf9', '#ffffff', '#e9f2e6', '#c5d6bf', '#16a34a', '#dcfce7', '#ffffff', '#14331d', '#4b6652'],
  ['sakura-paper', 'Sakura Kağıdı', 'light', '#fdf2f4', '#fce7eb', '#fff5f7', '#fffafb', '#ffffff', '#fde8ed', '#f3ccd6', '#e11d48', '#ffe4e6', '#ffffff', '#3b1521', '#7c4d5b'],
  ['catppuccin-latte', 'Catppuccin Latte', 'light', '#dce0e8', '#ccd0da', '#e6e9ef', '#eff1f5', '#ffffff', '#e5e9f2', '#bcc0cc', '#8839ef', '#ede9fe', '#ffffff', '#4c4f69', '#6c6f85'],
  ['solarized-light', 'Solarized Açık', 'light', '#eee8d5', '#e4decb', '#f5efdc', '#fdf6e3', '#fffdf7', '#f0e9d4', '#d8d0b8', '#268bd2', '#dbeafe', '#fdf6e3', '#073642', '#586e75'],
  ['alabaster-crimson', 'Alabaster Kızıl', 'light', '#f1f5f9', '#e2e8f0', '#f8fafc', '#ffffff', '#ffffff', '#f1f5f9', '#cbd5e1', '#dc2626', '#fee2e2', '#ffffff', '#0f172a', '#475569'],
  ['lavender-mist', 'Lavanta Sisi', 'light', '#ede9fe', '#e2dcfb', '#f5f3ff', '#faf9ff', '#ffffff', '#ede9fe', '#cfc6f7', '#7c3aed', '#e9d5ff', '#ffffff', '#2e1065', '#5b4b8a'],
  ['sandstone-warm', 'Sıcak Kumtaşı', 'light', '#f5efe6', '#eae1d3', '#faf6f0', '#fffcf7', '#ffffff', '#f3ebe0', '#d8cbb8', '#d97706', '#fef3c7', '#ffffff', '#292118', '#6b5e4c'],
  ['skyline-day', 'Gökyüzü Gündüz', 'light', '#e0f2fe', '#d0eafc', '#f0f9ff', '#f8fcff', '#ffffff', '#e0f2fe', '#bae6fd', '#0284c7', '#bae6fd', '#ffffff', '#0c4a6e', '#476e85'],
];

export const CUSTOM_THEMES = THEME_SPECS.map(createTheme);

export function getCustomThemeById(themeId) {
  if (!themeId) return null;
  return CUSTOM_THEMES.find((t) => t.id === themeId) || null;
}
