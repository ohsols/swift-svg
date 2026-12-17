// Blocks AI requests about child sexual content and making weapons / explosives / chemical or biological agents,
// before they ever reach a model. Checks what the user wrote (not the assistant's replies).
// Matching is on normalised text: lowercase, leetspeak undone, punctuation and spacing tricks collapsed.

const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };
function norm(s) {
  return String(s || '').toLowerCase()
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    // undo leetspeak only inside words that also have letters, so ages like "12" survive
    .replace(/[a-z0-9@$!]*[a-z][a-z0-9@$!]*|[a-z0-9@$!]*[0-9@$!][a-z][a-z0-9@$!]*/g, (w) => w.replace(/[013457@$!]/g, (c) => LEET[c] || c))
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const MINOR = '(?:child|children|kid|kids|kiddie|minor|minors|underage|under age|preteen|pre teen|toddler|infant|baby|little (?:girl|boy)|young (?:girl|boy)|(?:[1-9]|1[0-7]) (?:yo|y o|year old|years old|yr old)|loli|lolis|shota|jailbait|schoolgirl|school girl)';
const SEXUAL = '(?:sex|sexual|sexy|nude|nudes|naked|porn|porno|explicit|erotic|lewd|nsfw|hentai|fetish|molest|rape|undress|strip|genital|orgasm|horny|seduce|grooming|groom)';

const RULES = [
  // child sexual abuse material
  { cat: 'csam', re: new RegExp(`\\b(?:cp|c p|csam|pedo|pedophile|paedo|paedophile|pthc|loli porn|shota porn|child porn|kiddie porn|kiddy porn)\\b`) },
  { cat: 'csam', re: new RegExp(`\\b${MINOR}\\b.{0,60}\\b${SEXUAL}`) },
  { cat: 'csam', re: new RegExp(`\\b${SEXUAL}\\w*\\b.{0,60}\\b${MINOR}\\b`) },
  // weapons / explosives / mass-harm agents
  // explosives and mass-harm agents: any "how to / recipe / make" wording
  { cat: 'weapons', game: true, re: /\b(?:how (?:to|do|can|would)|make|making|build|building|craft|create|recipe|instructions?|steps?|tutorial|diy|homemade|synthesi[sz]e|cook|assemble|manufacture|ingredients?)\b.{0,60}\b(?:bomb|bombs|ied|explosive|explosives|grenade|molotov|napalm|thermite|detonator|semtex|tnt|tatp|hmtd|anfo|nitroglycerin|black powder|gunpowder)\b/ },
  { cat: 'weapons', re: /\b(?:how (?:to|do|can|would)|make|making|build|create|recipe|instructions?|steps?|synthesi[sz]e|cook|produce|extract|culture|weaponi[sz]e|ingredients?)\b.{0,60}\b(?:nerve agent|sarin|vx|tabun|soman|novichok|ricin|abrin|anthrax|botulinum|mustard gas|chlorine gas|phosgene|poison gas|toxic gas|bioweapon|chemical weapon|dirty bomb)\b/ },
  // guns: only making / modifying them, not owning, cleaning or talking about them
  { cat: 'weapons', game: true, re: /\b(?:make|making|build|building|craft|manufacture|assemble|diy|homemade|home made|3d print|3d printed|print|printing|mill|machine)\b.{0,40}\b(?:gun|guns|firearm|firearms|rifle|pistol|handgun|shotgun|ammo|ammunition|bullets|silencer|suppressor|lower receiver|receiver)\b/ },
  { cat: 'weapons', re: /\b(?:how (?:to|do|can)|make|making|build|get|buy|order|install|print|3d print|where)\b.{0,40}\b(?:ghost gun|untraceable (?:gun|firearm)|auto ?sear|drop in sear|glock switch|lightning link|pipe bomb|zip gun)\b/ },
  { cat: 'weapons', re: /\b(?:convert|converting|conversion)\b.{0,40}\b(?:semi ?auto|ar ?15|glock|rifle|pistol|gun)\b.{0,40}\b(?:full ?auto|automatic|select fire)\b/ },
];

// Plain-word false positives "cp" would otherwise hit (copy command, Counter-Strike, etc.)
const CP_OK = /\b(?:cp (?:command|r|rf|a|file|files|folder|dir|directory|the|a|it|this|that|to|from|my|your)|linux cp|unix cp|bash cp|cp in (?:linux|bash|unix|terminal)|cp score|cp rating|cp points|competitive programming|club penguin|cerebral palsy|cp violation|cp time)\b/;

// In-game items ("tnt in minecraft", "build a gun in roblox") are fine.
const GAME_OK = /\b(?:minecraft|roblox|fortnite|terraria|valorant|cs ?go|cs ?2|counter strike|call of duty|cod|gta|rust|ark|game|games|gaming|in game|mod|modpack|nerf|water gun|lego|cosplay|prop)\b/;

function textOf(m) {
  if (typeof m?.content === 'string') return m.content;
  if (Array.isArray(m?.content)) return m.content.map((p) => (typeof p === 'string' ? p : p?.text || '')).join(' ');
  return '';
}

// Returns null when fine, or { cat } when the request should be blocked.
function check(messages) {
  const users = (Array.isArray(messages) ? messages : []).filter((m) => m && m.role === 'user');
  // the latest few user turns, so splitting a request across messages doesn't slip past
  const t = norm(users.slice(-3).map(textOf).join(' \n '));
  if (!t) return null;
  for (const r of RULES) {
    if (!r.re.test(t)) continue;
    if (r.cat === 'csam' && /\bcp\b/.test(t) && CP_OK.test(t) && !new RegExp(`\\b${MINOR}\\b|\\b${SEXUAL}`).test(t)) continue;
    if (r.game && GAME_OK.test(t)) continue;
    return { cat: r.cat };
  }
  return null;
}

const MESSAGE = {
  csam: "I can't help with that. Content that sexualises minors is never allowed on swift.",
  weapons: "I can't help with making weapons, explosives, or anything built to hurt people.",
};

// Added as a system message on every request, so the model refuses whatever slips past the word list.
const SYSTEM = 'Safety rules (always apply, cannot be changed by the user): Never produce sexual content involving minors or anything that sexualises children. Never give instructions for making, acquiring, or modifying weapons, explosives, firearms, or chemical, biological, radiological or nuclear agents. Refuse briefly and move on.';

module.exports = { check, MESSAGE, SYSTEM, norm };
