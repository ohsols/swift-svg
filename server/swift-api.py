#!/usr/bin/env python3
"""swift API: swift accounts, chat, friends, DMs, voice signalling, coins, shop, streaks, roles, admin
and the swift+ check. Python standard library + SQLite only (the server has 412 MB of RAM).

Routes live under /api. Sessions: the client sends its token in X-Swift-Session; sign in / sign up
return it in the same response header.

Admin from the shell:  python3 swift-api.py role <username> <Owner|Admin|Moderator|swift+> [remove]
"""
import base64, hashlib, hmac, ipaddress, json, os, re, secrets, sqlite3, sys, threading, time
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

DB = os.environ.get('DB', '/var/lib/swift-api/swift.db')
CONF = os.environ.get('CONF', '/etc/swift-api/config.json')
PORT = int(os.environ.get('PORT', '8790'))
ONLINE_S = 120
MAX_MSG = 2000

# permission bits (the client reads the same ones)
P_MSG, P_ROLES, P_ANNOUNCE, P_BANS, P_CHANNELS, P_MODERATE = 1, 2, 4, 8, 16, 32
EVERYONE_PER_DAY = max(1, int(os.environ.get('SWIFT_EVERYONE_PER_DAY', '1') or 1))   # @everyone/@here pings a day for staff below Above All
ROLES = [  # id, name, colour, position, permissions
    (1, 'Owner', '#ffcf7a', 100, 63),
    (2, 'Admin', '#8fa8ff', 50, P_MSG | P_ROLES | P_ANNOUNCE | P_BANS | P_CHANNELS | P_MODERATE),
    (3, 'Moderator', '#6fd39a', 30, P_MSG | P_MODERATE),
    (4, 'swift+', '#d9a8ff', 10, 0),
    (5, 'Member', None, 0, 0),
]
CATS = [(1, 'Info', 0), (2, 'Text', 1), (3, 'Voice', 2)]
CHANNELS = [  # name, kind, category, position, topic, post_role_position
    ('announcements', 'text', 1, 0, 'News about swift.', 50),
    ('rules', 'text', 1, 1, 'Be kind. No spam, no raids, no NSFW.', 50),
    ('general', 'text', 2, 0, 'Talk about anything.', 0),
    ('games', 'text', 2, 1, 'Games, scores and recommendations.', 0),
    ('music', 'text', 2, 2, 'Share what you are listening to.', 0),
    ('memes', 'text', 2, 3, '', 0),
    ('help', 'text', 2, 4, 'Questions about swift.', 0),
    ('lounge', 'voice', 3, 0, '', 0),
    ('gaming', 'voice', 3, 1, '', 0),
]
SHOP = [  # id, name, category, price, value, description
    ('color-sky', 'Sky', 'name colour', 300, '#8fa8ff', 'Your name in sky blue.'),
    ('color-mint', 'Mint', 'name colour', 300, '#6fd39a', 'Your name in mint green.'),
    ('color-rose', 'Rose', 'name colour', 300, '#ff8fb1', 'Your name in rose pink.'),
    ('color-sun', 'Sunset', 'name colour', 500, '#ffb45c', 'Your name in warm orange.'),
    ('color-lilac', 'Lilac', 'name colour', 500, '#c7a8ff', 'Your name in lilac.'),
    ('color-gold', 'Gold', 'name colour', 1500, '#ffd65c', 'Your name in gold.'),
    ('title-gamer', 'Gamer', 'title', 400, 'Gamer', 'A title next to your name.'),
    ('title-night', 'Night owl', 'title', 400, 'Night owl', 'A title next to your name.'),
    ('title-legend', 'Legend', 'title', 2500, 'Legend', 'A title next to your name.'),
    ('freeze', 'Streak freeze', 'streak', 250, '', 'Keeps your streak alive for one missed day.'),
    # avatar decorations: a frame drawn around your photo (the value is the CSS name the client draws)
    ('deco-halo', 'Halo', 'decoration', 800, 'halo', 'A soft glowing ring.'),
    ('deco-orbit', 'Orbit', 'decoration', 1200, 'orbit', 'Two dots circling your photo.'),
    ('deco-neon', 'Neon', 'decoration', 1200, 'neon', 'A ring that shifts colour.'),
    ('deco-flame', 'Flame', 'decoration', 2000, 'flame', 'A flickering ring of fire.'),
    ('deco-frost', 'Frost', 'decoration', 2000, 'frost', 'An icy, glinting ring.'),
    ('deco-gold', 'Gold crown', 'decoration', 5000, 'gold', 'A gold ring with a crown on top.'),
    # profile effects: an animated layer over your profile card
    ('fx-stars', 'Starfield', 'effect', 1000, 'stars', 'Twinkling stars across your card.'),
    ('fx-aurora', 'Aurora', 'effect', 1500, 'aurora', 'Slow northern lights.'),
    ('fx-rain', 'Rain', 'effect', 1500, 'rain', 'Falling rain streaks.'),
    ('fx-embers', 'Embers', 'effect', 2500, 'embers', 'Sparks drifting upwards.'),
    ('fx-prism', 'Prism', 'effect', 4000, 'prism', 'A rainbow sheen that sweeps across.'),
]
WEAR = {'name colour': 'name_color', 'title': 'title', 'decoration': 'decoration', 'effect': 'effect'}
# Avatar decorations and profile effects are Discord's own now (picked in Customization, see /me/cosmetics),
# so swift's homemade ones are out of the shop. Anyone who bought one gets the coins back (done once at startup).
RETIRED = {s[0]: s[3] for s in SHOP if s[2] in ('decoration', 'effect')}
SHOP = [s for s in SHOP if s[2] not in ('decoration', 'effect')]
SHOP_BY = {s[0]: s for s in SHOP}
MSG_COINS = MSG_CAP = 19            # chatting pays 19 coins once a day (the first message), silently
DAILY_BASE, DAILY_STEP, DAILY_MAX = 10, 5, 60
MILESTONES = {3: 50, 7: 150, 14: 300, 30: 750, 100: 3000}

lock = threading.RLock()
db = sqlite3.connect(DB, check_same_thread=False, isolation_level=None)
db.row_factory = sqlite3.Row
db.execute('pragma journal_mode=wal')
db.executescript('''
create table if not exists users(id integer primary key, username text not null, username_lc text unique not null,
  pass text not null, display_name text, bio text, status text default 'online', status_text text,
  created_at integer not null, coins integer not null default 100, streak integer default 0, streak_day text,
  streak_best integer default 0, freezes integer default 0, name_color text, title text,
  timeout_until integer default 0, join_ip text, last_ip text, last_seen integer default 0,
  msg_count integer default 0, earned_day text, earned integer default 0);
create table if not exists sessions(token text primary key, user_id integer not null, created_at integer);
create table if not exists roles(id integer primary key, name text, color text, position integer, permissions integer);
create table if not exists user_roles(user_id integer, role_id integer, primary key(user_id, role_id));
create table if not exists categories(id integer primary key, name text, position integer);
create table if not exists channels(name text primary key, kind text, category_id integer, position integer, topic text, post_position integer default 0);
create table if not exists messages(id integer primary key, channel text, user_id integer, body text, reply_to integer,
  created_at integer, edited_at integer, deleted integer default 0);
create index if not exists msg_ch on messages(channel, id);
create table if not exists friends(lo integer, hi integer, status text, requested_by integer, at integer, primary key(lo, hi));
create table if not exists reads(user_id integer, channel text, last_id integer, primary key(user_id, channel));
create table if not exists owned(user_id integer, item_id text, qty integer, primary key(user_id, item_id));
create table if not exists coin_log(id integer primary key, user_id integer, delta integer, note text, at integer);
create table if not exists audit(id integer primary key, at integer, action text, actor text, target text, details text, ip text);
create table if not exists bans(ip text primary key, user_id integer, reason text, at integer);
create table if not exists account_bans(user_id integer primary key, reason text, at integer, by_name text);
create table if not exists ban_stash(user_id integer primary key, coins integer, name_color text, title text, decoration text, effect text, at integer);
create table if not exists reactions(message_id integer, user_id integer, emoji text, at integer, primary key(message_id, user_id, emoji));
create table if not exists polls(message_id integer primary key, options text, multi integer default 0);
create table if not exists poll_votes(message_id integer, user_id integer, option integer, primary key(message_id, user_id, option));
create table if not exists giveaways(message_id integer primary key, prize text, coins integer, ends_at integer, winners integer,
  host_id integer, drawn integer default 0, winner_ids text);
create table if not exists giveaway_entries(message_id integer, user_id integer, primary key(message_id, user_id));
create table if not exists trades(id integer primary key, from_id integer, to_id integer, give_items text, give_coins integer,
  get_items text, get_coins integer, status text default 'open', at integer, done_at integer);
create table if not exists notifications(id integer primary key, user_id integer, kind text, title text, body text,
  link text, actor_id integer, at integer, read integer default 0);
create index if not exists notif_user on notifications(user_id, id);
create table if not exists warnings(id integer primary key, user_id integer, by_id integer, reason text, at integer);
create table if not exists plus_grants(user_id integer primary key, until integer, source text, at integer);
''')
try: db.execute('alter table messages add column updated_at integer default 0')   # reactions, edits, votes, deletes
except sqlite3.OperationalError: pass
db.execute('create index if not exists msg_upd on messages(channel, updated_at)')
for sql in ('alter table roles add column color2 text', 'alter table users add column recovery text', 'alter table users add column avatar text', 'alter table users add column banner text', 'alter table users add column banner_color text',
            'alter table users add column show_activity integer default 1',
            'alter table users add column join_ua text', 'alter table users add column last_ua text',
            'alter table channels add column slowmode integer default 0', 'alter table channels add column read_position integer default 0',
            'alter table messages add column pinned integer default 0', 'alter table users add column card_color text',
            "alter table messages add column kind text default ''", 'alter table messages add column meta text'):
    try: db.execute(sql)
    except sqlite3.OperationalError: pass
db.executescript('''
create table if not exists reports(id integer primary key, by_id integer, user_id integer, message_id integer, reason text, status text default 'open', at integer, handled_by integer, handled_at integer);
create table if not exists events(id integer primary key, at integer, kind text, user_id integer, username text, ip text, ua text, details text);
create index if not exists events_at on events(at);
create table if not exists settings(key text primary key, value text);
create table if not exists connections(user_id integer, kind text, handle text, verified integer default 0, ext_id text, at integer, primary key(user_id, kind));
create table if not exists blocks(user_id integer, blocked_id integer, at integer, primary key(user_id, blocked_id));
create table if not exists posters(key text primary key, image text, at integer);
''')
for col in ('decoration', 'effect'):
    try: db.execute(f'alter table users add column {col} text')
    except sqlite3.OperationalError: pass
for r in ROLES: db.execute('insert or ignore into roles(id,name,color,position,permissions) values(?,?,?,?,?)', r)
# Extra cosmetic roles (names and colours as on Achroma). Added once by name, so renaming or deleting one sticks.
# They sit between Moderator and swift+ and carry no permissions, so they never outrank staff.
EXTRA_ROLES = [('Superior', '#c4161c', 28), ('Co Founder', '#f3d98b', 27), ('Pay to Win', '#3b3b3b', 26), ('Investor', '#7fc4a4', 25),
               ('Contributors', '#f5a97f', 24), ('Everest', '#6a3fd0', 23), ('Director', '#c17bd9', 22), ('Executive', '#5bbcae', 21), ("Halloween '26", '#e8791f', 20)]
db.execute('create table if not exists seeded(key text primary key)')
if not db.execute("select 1 from seeded where key='achroma-roles'").fetchone():
    for name, color, pos in EXTRA_ROLES:
        if not db.execute('select 1 from roles where lower(name)=lower(?)', (name,)).fetchone():
            db.execute('insert into roles(name,color,position,permissions) values(?,?,?,0)', (name, color, pos))
    db.execute("insert into seeded values('achroma-roles')")
# Achroma's role list, top to bottom: name, colour, gradient colour, rank, permissions for a new role, old names.
# Applied once. Existing roles keep their permissions; only order and colours change. Renaming or deleting later sticks.
ALL = P_MSG | P_ROLES | P_ANNOUNCE | P_BANS | P_CHANNELS | P_MODERATE
ROLE_ORDER = [
    ('Above All', '#ffffff', '#000000', 100, ALL, ('Founder', 'Owner')),
    ('Overseer', '#4ade80', '#000000', 99, ALL, ('Superior',)),
    ('Co Owner', '#f2cb77', '#fae3a9', 97, 0, ('Co Founder',)),
    ('Rich', '#2e2e2e', '#121212', 96, 0, ('Pay to Win',)),
    ('Investor', '#70af83', '#9dd0a8', 95, 0, ()),
    ('Contributors', '#f38ea0', '#f5a96a', 94, 0, ()),
    ('Everest', '#4a0890', '#26004d', 93, 0, ()),
    ('Board', '#cb87ca', '#dfa67a', 88, 0, ()),
    ('Director', '#af4776', '#b967c7', 87, ALL, ()),
    ('Executive', '#bd848e', '#6ac4ab', 86, ALL, ()),
    ('Manager', '#44f7a6', '#27ffdd', 85, 0, ()),
    ('Head Admin', '#54a3db', '#47ccd0', 84, ALL, ()),
    ('Sr Admin', '#e60828', '#e04d5f', 82, ALL, ()),
    ('Admin', '#61c8cf', '#9c92e8', 50, ALL, ()),
    ('Sr Mod', '#f78360', '#f22e38', 40, P_MSG | P_MODERATE | P_BANS, ()),
    ('Mod', '#f4d5c0', '#cb8a4e', 30, P_MSG | P_MODERATE, ('Moderator',)),
    ('Trial Mod', '#53ff99', '#c5ffe0', 25, P_MODERATE, ()),
    ('swift Partner', '#c18ef2', '#d3bff2', 20, 0, ()),
    ('Media Manager', '#cb51b6', '#e402c7', 15, P_ANNOUNCE, ()),
    ('Link Dispenser', '#838383', '#d5d5d5', 13, 0, ()),
    ('swift Helper', '#f4af4a', '#f59645', 12, 0, ()),
    ("Halloween '26", '#e2780e', '#be5608', 11, 0, ()),
    ('swift+', '#eaacfd', '#f1e0f6', 10, 0, ()),
]
if not db.execute("select 1 from seeded where key='achroma-order'").fetchone():
    for name, c1, c2, pos, bits, old in ROLE_ORDER:
        r = None
        for n in (name,) + old:
            r = db.execute('select id from roles where lower(name)=lower(?)', (n,)).fetchone()
            if r: break
        if r: db.execute('update roles set name=?, color=?, color2=?, position=? where id=?', (name, c1, c2, pos, r[0]))
        else: db.execute('insert into roles(name,color,color2,position,permissions) values(?,?,?,?,?)', (name, c1, c2, pos, bits))
    db.execute("update roles set name='Members' where id=5 and name='Member'")
    db.execute("insert into seeded values('achroma-order')")
db.execute("delete from audit where action in ('pin','unpin')")   # pins aren't logged any more; clear the old entries
# Founder became "Above All", black and white. Once, for servers that already ran the order above.
if not db.execute("select 1 from seeded where key='above-all'").fetchone():
    db.execute("update roles set name='Above All', color='#ffffff', color2='#000000' where position=100 and lower(name) in ('founder','owner')")
    db.execute("insert into seeded values('above-all')")
# The person-named roles from Achroma's list are gone. Once; members who had them just lose them.
CUSTOM_ROLES = ('Rebunni 🤍', 'Kawaii Kitten Supremacy', 'Sols slave :3', 'Eggchan', 'Twilight', 'Blu')
if not db.execute("select 1 from seeded where key='drop-custom-roles'").fetchone():
    for n in CUSTOM_ROLES:
        r = db.execute('select id from roles where name=? and id>5', (n,)).fetchone()
        if r: db.execute('delete from user_roles where role_id=?', (r[0],)); db.execute('delete from roles where id=?', (r[0],))
    db.execute("insert into seeded values('drop-custom-roles')")
for c in CATS: db.execute('insert or ignore into categories values(?,?,?)', c)
for c in CHANNELS: db.execute('insert or ignore into channels(name,kind,category_id,position,topic,post_position) values(?,?,?,?,?,?)', c)

now_ms = lambda: int(time.time() * 1000)
today = lambda: time.strftime('%Y-%m-%d', time.gmtime())
def q(sql, *a): return db.execute(sql, a)
def one(sql, *a): return db.execute(sql, a).fetchone()

def conf():
    try: return json.load(open(CONF))
    except Exception: return {}

def hash_pw(pw, salt=None):
    salt = salt or secrets.token_hex(16)
    return salt + '$' + hashlib.scrypt(pw.encode(), salt=salt.encode(), n=2**14, r=8, p=1, dklen=32).hex()
def check_pw(pw, stored):
    salt, _ = stored.split('$', 1)
    return hmac.compare_digest(hash_pw(pw, salt), stored)

def roles_of(uid):
    return [dict(r) for r in q('select r.* from roles r join user_roles u on u.role_id=r.id where u.user_id=? order by r.position desc', uid)]
def top_role(uid):
    rs = roles_of(uid)
    return rs[0] if rs else dict(zip(('id', 'name', 'color', 'position', 'permissions'), ROLES[-1]))
def perms(uid): return _or(r['permissions'] for r in roles_of(uid))
def _or(xs):
    v = 0
    for x in xs: v |= x or 0
    return v
# Staff rank: the highest role that carries permissions. Perk roles (Co Founder, Investor, ...) sit high in the
# list like on Achroma, but carry no permissions, so they never give staff powers or outrank staff.
def position(uid): return max([r['position'] for r in roles_of(uid) if r['permissions']] or [0])
# Any rank, perk roles included: used only for who can read a role-gated channel.
def any_position(uid): return max([r['position'] for r in roles_of(uid)] or [0])
def unlimited(uid): return position(uid) >= 50
def online(u): return time.time() - (u['last_seen'] or 0) < ONLINE_S and u['status'] != 'invisible'

def public(u, me=None):
    r = top_role(u['id'])
    return {
        'id': u['id'], 'username': u['username'], 'display_name': u['display_name'], 'bio': u['bio'],
        'status': u['status'] if u['status'] in ('away', 'dnd') else ('away' if u['status'] == 'online' and is_idle(u['id']) else None), 'status_text': u['status_text'] if u['status'] != 'invisible' else None,
        'created_at': u['created_at'], 'message_count': u['msg_count'], 'streak': current_streak(u),
        'name_color': u['name_color'], 'title': u['title'], 'avatar_image': media_url(u['avatar']), 'decoration': u['decoration'], 'effect': u['effect'],
        'banner_image': media_url(u['banner']), 'banner_color': u['banner_color'], 'card_color': u['card_color'],
        'roles': roles_of(u['id']), 'role': r if r['position'] > 0 else None, 'online': online(u),
        'activity': activity_of(u), 'activities': activities_of(u), 'connections': connections_of(u['id']),
    }

def current_streak(u):
    if not u['streak_day']: return 0
    days = (time.mktime(time.strptime(today(), '%Y-%m-%d')) - time.mktime(time.strptime(u['streak_day'], '%Y-%m-%d'))) // 86400
    return u['streak'] if days <= 1 else (u['streak'] if days == 2 and u['freezes'] > 0 else 0)

def change_coins(uid, delta, note):
    if delta < 0 and unlimited(uid): return one('select coins from users where id=?', uid)['coins']
    u = one('select coins from users where id=?', uid)
    if u['coins'] + delta < 0: return None
    q('update users set coins=coins+? where id=?', delta, uid)
    q('insert into coin_log(user_id,delta,note,at) values(?,?,?,?)', uid, delta, note, now_ms())
    return u['coins'] + delta

def touch_streak(uid):
    """The first message of a UTC day pays the daily reward and moves the streak on."""
    u = one('select * from users where id=?', uid)
    t = today()
    if u['streak_day'] == t: return
    days = 99 if not u['streak_day'] else int((time.mktime(time.strptime(t, '%Y-%m-%d')) - time.mktime(time.strptime(u['streak_day'], '%Y-%m-%d'))) // 86400)
    count = u['streak'] + 1 if days == 1 else (u['streak'] + 1 if days == 2 and u['freezes'] > 0 else 1)
    if days == 2 and u['freezes'] > 0: q('update users set freezes=freezes-1 where id=?', uid)
    q('update users set streak=?, streak_day=?, streak_best=max(streak_best, ?) where id=?', count, t, count, uid)
    change_coins(uid, min(DAILY_MAX, DAILY_BASE + DAILY_STEP * (count - 1)), f'Daily reward, day {count}')
    if count in MILESTONES: change_coins(uid, MILESTONES[count], f'{count}-day streak bonus')

def audit(action, actor, target='', details='', ip=''):
    q('insert into audit(at,action,actor,target,details,ip) values(?,?,?,?,?,?)', now_ms(), action, actor, target, details, ip)

def notify(uid, kind, title, body='', link=None, actor=None):
    """Something happened that this person should hear about. The client shows it as a pop-up card."""
    if not uid or (actor and uid == actor): return
    q('insert into notifications(user_id,kind,title,body,link,actor_id,at) values(?,?,?,?,?,?,?)',
      uid, kind, title[:120], (body or '')[:200], json.dumps(link) if link else None, actor, now_ms())
    q('delete from notifications where user_id=? and id < (select min(id) from (select id from notifications where user_id=? order by id desc limit 200))', uid, uid)

def who(u): return u['display_name'] or u['username']

# ---------- media (profile pictures + banners), activity, connections ----------
MEDIA = os.path.join(os.path.dirname(DB) or '.', 'media')
os.makedirs(MEDIA, exist_ok=True)
MAGIC = [(b'\x89PNG\r\n\x1a\n', 'png', 'image/png'), (b'\xff\xd8\xff', 'jpg', 'image/jpeg'), (b'GIF87a', 'gif', 'image/gif'), (b'GIF89a', 'gif', 'image/gif')]
MIME = {'png': 'image/png', 'jpg': 'image/jpeg', 'gif': 'image/gif', 'webp': 'image/webp'}
def media_url(name): return f'/api/media/{name}' if name else None
def save_image(data_url, max_bytes):
    m = re.fullmatch(r'data:image/[a-z+]+;base64,([A-Za-z0-9+/=\s]+)', str(data_url or ''))
    if not m: raise Err(400, 'Send a PNG, JPG, GIF or WebP image.')
    try: raw = base64.b64decode(m[1], validate=False)
    except Exception: raise Err(400, "That image couldn't be read.")
    if len(raw) > max_bytes: raise Err(413, f'Images can be {max_bytes // 1048576} MB at most.')
    ext = next((e for sig, e, _ in MAGIC if raw.startswith(sig)), 'webp' if raw[:4] == b'RIFF' and raw[8:12] == b'WEBP' else None)
    if not ext: raise Err(400, 'Send a PNG, JPG, GIF or WebP image.')
    name = hashlib.sha256(raw).hexdigest()[:32] + '.' + ext
    path = os.path.join(MEDIA, name)
    if not os.path.exists(path):
        with open(path, 'wb') as f: f.write(raw)
    return name

ACT = {}   # user_id -> {kind: {"kind","name","details","at",...}}; the client sends a heartbeat while it lasts
ACT_KINDS = ('listening', 'playing', 'watching')
IDLE = {}  # user_id -> time the client said it went idle; cleared when it says it's back
def is_idle(uid): return uid in IDLE
ACT_ORDER = ('playing', 'watching', 'listening')  # the first one is "the" activity (older pages show only that)
def activities_of(u):
    """Everything they're doing right now (ACT[uid] is {kind: entry}), e.g. playing a game and listening to a song."""
    acts = ACT.get(u['id']) or {}
    if not acts or not u['show_activity'] or u['status'] == 'invisible': return []
    out = []
    for kind in ACT_ORDER:
        a = acts.get(kind)
        if not a or time.time() - a['at'] > 40: continue
        o = {k: a.get(k) for k in ('kind', 'name', 'details', 'since', 'image', 'paused', 'position', 'duration', 'track_id')}
        o['at'] = int(a['at'] * 1000)
        out.append(o)
    return out
def activity_of(u):
    acts = activities_of(u)
    return acts[0] if acts else None

CONN_KINDS = {'roblox': 'Roblox', 'discord': 'Discord', 'youtube': 'YouTube', 'twitch': 'Twitch', 'tiktok': 'TikTok', 'instagram': 'Instagram', 'x': 'X', 'github': 'GitHub', 'spotify': 'Spotify', 'steam': 'Steam'}
def connections_of(uid):
    return [{'kind': r['kind'], 'handle': r['handle'], 'verified': bool(r['verified']), 'ext_id': r['ext_id']} for r in q('select * from connections where user_id=? order by at', uid)]

def ua_short(ua):
    ua = ua or ''
    m = re.search(r'(Edg|OPR|Chrome|Firefox|Version)/(\d+)', ua)
    br = {'Edg': 'Edge', 'OPR': 'Opera', 'Version': 'Safari'}.get(m[1], m[1]) + ' ' + m[2] if m else 'Unknown browser'
    os_ = 'ChromeOS' if 'CrOS' in ua else 'Android' if 'Android' in ua else 'iOS' if re.search('iPhone|iPad', ua) else 'Windows' if 'Windows' in ua else 'macOS' if 'Mac OS' in ua else 'Linux' if 'Linux' in ua else 'Unknown OS'
    return f'{br} · {os_}'
def event(kind, user=None, ip='', ua='', details='', username=None):
    q('insert into events(at,kind,user_id,username,ip,ua,details) values(?,?,?,?,?,?,?)', now_ms(), kind, user['id'] if user else None, username or (user['username'] if user else None), ip, ua_short(ua) if ua else '', details)
# ---- word filter: swearing is masked like f**k (first and last letter kept); a message with a slur is refused.
# Runs on every message and edit before it's saved. @mentions and links are left alone.
_LEET = {'a': 'a@4', 'e': 'e3', 'i': 'i1!l|', 'o': 'o0', 's': 's$5z', 'u': 'uv', 'g': 'g9q', 't': 't7', 'c': 'ck(', 'k': 'kc', 'b': 'b8', 'h': 'h#', 'r': 'r'}
def _w(word):   # each letter may repeat or be swapped for a look-alike (fuuuck, sh1t, b!tch); a * also counts (f*ck)
    return ''.join('[' + re.escape(_LEET.get(ch, ch)) + (r'*]+' if i else ']+') for i, ch in enumerate(word))   # never starts on a *
_CUSS_IN = ['fuck', 'shit', 'bitch', 'cunt']   # caught inside longer words, only that part masked (f**king, bulls**t)
_CUSS_WORD = ['ass', 'asses', 'asshole', 'assholes', 'dumbass', 'jackass', 'dick', 'dicks', 'dickhead', 'pussy', 'pussies',
              'bastard', 'bastards', 'cock', 'cocks', 'whore', 'whores', 'slut', 'sluts', 'wtf', 'stfu', 'fk', 'fck', 'fuk', 'sht']
_SLURS_IN = [r'n[i1!l|]+[g9q]+(?:[a@4]+h?|[uv]+h|[a@4]+z|let)', r'n[i1!l|]+[g9q]{2,}']   # (one g + "er" is Niger, left alone)   # the n-word, any spelling
_SLURS_WORD = [r'n[g9q]+[a@4]+[sz]?', r'nigg?', r'f[a@4]+[g9q]+(?:[o0]+t+[s$z]?|[s$z])?', r'r[e3]+t[a@4]+r+d+(?:[s$z]|[e3]+d)?',
               r'ch[i1]+nk[s$z]?', r'sp[i1]+c[s$z]?', r'k[i1]+k[e3][s$z]?', r'tr[a@4]+nn(?:y|[i1]+[e3]+[s$z])', r'c[o0]{2,}n[s$z]?']
_CUSS_IN_RE = [(re.compile(_w(x) + '[a-z]*', re.I), x) for x in _CUSS_IN]   # the swear and its ending become f**k (fucking -> f**k)
_CUSS_RE = re.compile(r'\b(?:' + '|'.join(_w(x) for x in _CUSS_WORD) + r')\b', re.I)
_SLUR_RE = re.compile(r'[a-z]*(?:' + '|'.join(_SLURS_IN) + r')[a-z]*|\b(?:' + '|'.join(_SLURS_WORD) + r')\b', re.I)
_KEEP_RE = re.compile(r'(@[A-Za-z0-9_]+|<[^>\s]+>|https?://\S+)')
def _mask(m):
    w = m.group(0)
    return w if len(w) < 3 else w[0] + '*' * (len(w) - 2) + w[-1]
def _root_mask(w, x):   # 'fucking' -> 'f**k', 'FUCKING' -> 'F**K', 'sh1tty' -> 's**t'
    last = x[-1].upper() if w[:2].isupper() else x[-1]
    return w[0] + '*' * (len(x) - 2) + last
def has_slur(text):
    t = str(text or '').replace('_', ' ')
    return bool(_SLUR_RE.search(t))
# No links in messages: anything that looks like a web address is refused, except GIFs and images from the hosts
# chat shows inline (same list as MEDIA_HOSTS in chat.js). Staff (announce / moderate) can still post links.
_LINK_RE = re.compile(r'(?i)\b(?:https?://|www\.)\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|gg|xyz|top|me|co|tv|ly|app|dev|site|online|info|ru|uk|us|ca|de|fr|link|sh|to|cc|club|live|store|fun|pro|biz|lol|dpdns|pages|vercel|onion)(?:/\S*)?\b')
_MEDIA_OK = re.compile(r'(?i)^(?:https?://)?(?:media\d*\.giphy\.com|i\.giphy\.com|giphy\.com|media\.tenor\.com|c\.tenor\.com|tenor\.com|i\.imgur\.com|cdn\.discordapp\.com|media\.discordapp\.net)(?:/|$)')
# Only swift's own links get through (swift://... in-app links never look like web links, and swift's sites below),
# for staff too. Above All (position 100) can post anything. SWIFT_LINK_HOSTS lists swift's sites, comma separated.
SWIFT_LINK_HOSTS = [h.strip().lower() for h in os.environ.get('SWIFT_LINK_HOSTS', 'swifton.top,nicherealty.org').split(',') if h.strip()]
def _swift_link(link):
    host = re.sub(r'(?i)^(?:https?://)?(?:www\.)?', '', link).split('/')[0].split('?')[0].split('#')[0].split(':')[0].lower()
    return any(host == h or host.endswith('.' + h) for h in SWIFT_LINK_HOSTS)
def check_links(u, text):
    if setting('block_links', '1') == '0' or position(u['id']) >= 100: return
    for m in _LINK_RE.finditer(text):
        if not _MEDIA_OK.match(m.group(0)) and not _swift_link(m.group(0)):
            raise Err(400, "Only swift links can be sent in chat. GIFs from Giphy or Tenor are fine.")

def clean_text(text):
    parts = _KEEP_RE.split(text)
    # slurs are never posted, filter switch or not: the message is refused
    if any(_SLUR_RE.search(parts[i]) for i in range(0, len(parts), 2)):
        raise Err(400, "That message has a slur in it, so it wasn't sent. Swearing is fine; racist and hateful words aren't.")
    if setting('word_filter', '1') == '0': return text
    for i in range(0, len(parts), 2):   # odd parts are mentions and links
        t = _CUSS_RE.sub(_mask, parts[i])
        for rx, x in _CUSS_IN_RE: t = rx.sub(lambda m, x=x: _root_mask(m.group(0), x), t)
        parts[i] = t
    return ''.join(parts)

def setting(key, default='0'):
    r = one('select value from settings where key=?', key); return r['value'] if r else default

# ---------- rate limits (anti-raid) ----------
hits = {}
def too_many(key, window, limit):
    t = time.time(); arr = [x for x in hits.get(key, []) if t - x < window]
    arr.append(t); hits[key] = arr
    if len(hits) > 50000: hits.clear()
    return len(arr) > limit

# ---------- voice (signalling only; audio goes browser to browser) ----------
calls = {}      # channel -> {uid: {client, muted, deafened}}
streams = {}    # uid -> list of handler objects (open event streams)
call_meta = {}  # dm channel -> {started, caller, declined: set, answered}
def dm_pair(ch):
    m = re.fullmatch(r'dm-(\d+)-(\d+)', ch or '')
    return (int(m[1]), int(m[2])) if m and int(m[1]) < int(m[2]) else None
def voice_state(uid=None):
    """What one person may see: every voice channel, but only DM calls they are part of."""
    out = []
    for ch, people in calls.items():
        if not people: continue
        pair = dm_pair(ch)
        if pair and uid not in pair: continue
        c = {'channel': ch, 'people': [{'user': public(one('select * from users where id=?', i)), 'muted': p['muted'], 'deafened': p['deafened']} for i, p in people.items()]}
        if pair:
            meta = call_meta.get(ch) or {}
            c.update(dm=True, started=meta.get('started'), caller=meta.get('caller'), answered=bool(meta.get('answered')), answered_at=meta.get('answered_at'),
                     declined=sorted(meta.get('declined', ())),
                     ringing=[] if meta.get('answered') else [x for x in pair if x not in people and x not in meta.get('declined', ())])
        out.append(c)
    return {'calls': out, 'now': now_ms()}
def push(uid, event, data):
    for h in list(streams.get(uid, [])):
        try: h.wfile.write(f'event: {event}\ndata: {json.dumps(data)}\n\n'.encode()); h.wfile.flush()
        except Exception: streams[uid].remove(h)
def broadcast_voice():
    for uid in list(streams): push(uid, 'state', voice_state(uid))
# A DM call leaves a note in the DM, like Discord: "<name> started a call that lasted 38 minutes."
# It's written when the call starts and updated when someone answers and when it ends.
def call_note(ch, meta, final=False):
    info = {'state': 'ended' if final else ('live' if meta.get('answered') else 'ringing'), 'answered': bool(meta.get('answered')),
            'started': meta.get('started'), 'answered_at': meta.get('answered_at'), 'declined': bool(meta.get('declined'))}
    if final: info['ended'] = now_ms(); info['duration'] = (info['ended'] - meta['answered_at']) if meta.get('answered') and meta.get('answered_at') else 0
    t = now_ms()
    if meta.get('msg'):
        q('update messages set meta=?, updated_at=? where id=?', json.dumps(info), t, meta['msg'])
    else:
        meta['msg'] = q("insert into messages(channel,user_id,body,created_at,kind,meta,updated_at) values(?,?,?,?,'call',?,?)",
                        ch, meta['caller'], 'started a call', meta['started'], json.dumps(info), t).lastrowid
    db.commit()
def leave_voice(uid):
    for ch in list(calls):
        if uid not in calls[ch]: continue
        del calls[ch][uid]
        if calls[ch]: continue
        del calls[ch]
        meta = call_meta.pop(ch, None); pair = dm_pair(ch)
        if meta and pair: call_note(ch, meta, final=True)
        if meta and pair and not meta['answered'] and meta['caller'] == uid:
            other = pair[1] if pair[0] == uid else pair[0]
            if other not in meta['declined']:
                caller = one('select * from users where id=?', uid)
                if caller: notify(other, 'call', 'Missed call', f'{who(caller)} tried to call you', {'channel': ch}, uid)

# ---------- HTTP ----------
class Err(Exception):
    def __init__(self, code, msg): self.code, self.msg = code, msg

class H(BaseHTTPRequestHandler):
    server_version = 'swift'
    protocol_version = 'HTTP/1.1'
    def log_message(self, *a): pass

    def ip(self): return (self.headers.get('CF-Connecting-IP') or self.headers.get('X-Forwarded-For', '').split(',')[0].strip() or self.client_address[0])
    def cors(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', 'content-type, x-swift-session, x-swift-auth, authorization')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS')
        self.send_header('Access-Control-Expose-Headers', 'X-Swift-Session')
    def send(self, code, obj, token=None):
        b = json.dumps(obj).encode()
        self.send_response(code); self.cors()
        self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(b))); self.send_header('Cache-Control', 'no-store')
        if token is not None: self.send_header('X-Swift-Session', token)
        self.end_headers(); self.wfile.write(b)
    def ai_proxy(self, method, path, query):
        """The AI lives in the site's node server on this machine. Static copies of the site (Cloudflare Pages
        links) have no server of their own, so every link reaches the AI through here; replies stream through."""
        import urllib.request, urllib.error
        url = AI_UPSTREAM + '/api' + path + ('?' + query if query else '')
        n = int(self.headers.get('Content-Length') or 0)
        if n > 2 << 20: self.send(413, {'error': {'message': 'That message is too long.'}}); self.close_connection = True; return
        data = self.rfile.read(n) if n else None
        self._body = {}   # read: nothing left for drain()
        hdrs = {k: self.headers[k] for k in ('Content-Type', 'X-Swift-Auth', 'Authorization', 'Accept') if self.headers.get(k)}
        hdrs['X-Swift-Client-IP'] = self.ip()
        req = urllib.request.Request(url, data=data, method=method, headers=hdrs)
        try: resp = urllib.request.urlopen(req, timeout=60)
        except urllib.error.HTTPError as e: resp = e
        except Exception:
            return self.send(502, {'error': {'message': 'Could not reach the AI server.'}})
        try:
            self.send_response(resp.status if hasattr(resp, 'status') else resp.code)
            self.send_header('Content-Type', resp.headers.get('Content-Type', 'application/json'))
            self.send_header('Cache-Control', 'no-store'); self.send_header('X-Accel-Buffering', 'no'); self.send_header('Connection', 'close')
            self.close_connection = True; self.end_headers()
            while True:
                chunk = resp.read1(8192) if hasattr(resp, 'read1') else resp.read(8192)
                if not chunk: break
                self.wfile.write(chunk); self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError): pass   # they pressed Stop or left
        finally:
            try: resp.close()
            except Exception: pass
    def do_OPTIONS(self):
        self.send_response(204); self.cors(); self.send_header('Content-Length', '0'); self.end_headers()
    def end_headers(self):
        # Low-level errors from http.server (send_error) skip self.send, so add CORS there too.
        if b'Access-Control-Allow-Origin' not in b''.join(getattr(self, '_headers_buffer', [])): self.cors()
        super().end_headers()
    def drain(self):
        # Read any request body the handler didn't, so it can't spill into the next
        # request on this keep-alive connection (which came back as a bare 400, no CORS).
        if hasattr(self, '_body'): return
        try: n = int(self.headers.get('Content-Length') or 0)
        except ValueError: n = -1
        if n == 0: return
        if n < 0 or n > 8 << 20: self.close_connection = True; return
        try: self.rfile.read(n)
        except Exception: self.close_connection = True
    def body(self, limit=65536):
        if hasattr(self, '_body'): return self._body
        n = int(self.headers.get('Content-Length') or 0)
        if n > limit: raise Err(413, 'That is too big.')
        raw = self.rfile.read(n)
        try: self._body = json.loads(raw or b'{}')
        except Exception: self._body = {}
        return self._body
    def user(self, required=True):
        t = self.headers.get('X-Swift-Session', '')
        row = one('select u.* from sessions s join users u on u.id=s.user_id where s.token=?', t) if len(t) == 64 else None
        if row:
            if time.time() - (row['last_seen'] or 0) > 30: q('update users set last_seen=?, last_ip=? where id=?', int(time.time()), self.ip(), row['id'])
            return row
        if required: raise Err(401, 'Sign in to your swift account first.')
        return None

    def do_GET(self): self.route('GET')
    def do_POST(self): self.route('POST')
    def do_PATCH(self): self.route('PATCH')
    def do_DELETE(self): self.route('DELETE')

    def route(self, method):
        self.__dict__.pop('_body', None)   # one handler serves every request on a keep-alive connection
        u = urlparse(self.path); path = u.path.rstrip('/') or '/'; self.qs = {k: v[0] for k, v in parse_qs(u.query).items()}
        if path.startswith('/api'): path = path[4:] or '/'
        if path == '/ai' or path.startswith('/ai/'): return self.ai_proxy(method, path, u.query)
        try:
            for m, pat, fn in ROUTES:
                if m != method: continue
                mt = re.fullmatch(pat, path)
                if mt:
                    with lock if fn.__name__ != 'voice_events' else _nolock: return fn(self, *mt.groups())
            raise Err(404, 'Not found.')
        except Err as e: self.send(e.code, {'error': e.msg})
        except BrokenPipeError: pass
        except Exception as e:
            print('error', method, self.path, repr(e), file=sys.stderr)
            try: self.send(500, {'error': 'Something went wrong on the swift server.'})
            except Exception: pass
        finally:
            if method != 'GET': self.drain()

class _NoLock:
    def __enter__(self): pass
    def __exit__(self, *a): pass
_nolock = _NoLock()

ROUTES = []
AI_UPSTREAM = os.environ.get('SWIFT_AI_UPSTREAM', 'http://127.0.0.1:3000').rstrip('/')   # the node server that runs /api/ai
def route(method, pat):
    def deco(fn): ROUTES.append((method, pat, fn)); return fn
    return deco

USER_RE = re.compile(r'^[A-Za-z0-9_]{3,20}$')

def new_session(uid):
    t = secrets.token_hex(32)
    q('insert into sessions values(?,?,?)', t, uid, now_ms())
    return t

@route('GET', '/health')
def health(h): h.send(200, {'ok': True})

@route('GET', '/config')
def get_config(h): h.send(200, conf())

@route('POST', '/signup')
def signup(h):
    b = h.body(); ip = h.ip()
    if one('select 1 from bans where ip=?', ip): raise Err(403, 'This network is banned from swift.')
    if too_many('signup:' + ip, 3600, 3): raise Err(429, 'Too many new accounts from here. Try again later.')
    name, pw = str(b.get('username', '')).strip(), str(b.get('password', ''))
    if not USER_RE.match(name): raise Err(400, 'Usernames are 3-20 letters, numbers or underscores.')
    if has_slur(name): raise Err(400, 'Pick a different username.')
    if len(pw) < 8: raise Err(400, 'Passwords need at least 8 characters.')
    if one('select 1 from users where username_lc=?', name.lower()): raise Err(409, 'That username is taken.')
    ua = h.headers.get('User-Agent', '')[:300]
    cur = q('insert into users(username,username_lc,pass,created_at,join_ip,last_ip,last_seen,join_ua,last_ua) values(?,?,?,?,?,?,?,?,?)', name, name.lower(), hash_pw(pw), now_ms(), ip, ip, int(time.time()), ua, ua)
    uid = cur.lastrowid
    event('signup', one('select * from users where id=?', uid), ip, ua)
    q('insert into coin_log(user_id,delta,note,at) values(?,?,?,?)', uid, 100, 'Welcome to swift', now_ms())
    audit('signup', name, ip=ip)
    h.send(200, {'user': public(one('select * from users where id=?', uid))}, token=new_session(uid))

@route('POST', '/signin')
def signin(h):
    b = h.body(); ip = h.ip()
    if too_many('signin:' + ip, 600, 10): raise Err(429, 'Too many attempts. Wait a few minutes.')
    u = one('select * from users where username_lc=?', str(b.get('username', '')).strip().lower())
    ua = h.headers.get('User-Agent', '')[:300]
    if not u or not check_pw(str(b.get('password', '')), u['pass']):
        event('signin_failed', u, ip, ua, f'Tried "{str(b.get("username", ""))[:30]}"' + ('' if u else ' (no such account)'), username=None if u else '')
        raise Err(401, 'Wrong username or password.')
    if is_banned(u['id'], ip):
        event('banned_signin', u, ip, ua, 'Blocked: banned'); raise Err(403, 'This account is banned from swift.')
    q('update users set last_ua=?, last_ip=? where id=?', ua, ip, u['id']); event('signin', u, ip, ua)
    audit('signin', u['username'], ip=ip)
    h.send(200, {'user': public(u)}, token=new_session(u['id']))

# ---- recovery codes: a one-time code that resets a forgotten password ----
RECOVERY_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'   # no 0/O or 1/I mix-ups
def norm_code(c): return re.sub(r'[^A-Z0-9]', '', str(c).upper())

@route('POST', '/me/recovery')
def make_recovery(h):
    u = h.user()
    if too_many('recovery-new:' + str(u['id']), 3600, 10): raise Err(429, 'Too many new codes. Try again later.')
    raw = ''.join(secrets.choice(RECOVERY_ABC) for _ in range(16))
    q('update users set recovery=? where id=?', hash_pw(raw), u['id'])   # only the hash is kept, like a password
    audit('recovery_new', u['username'], ip=h.ip())
    h.send(200, {'code': '-'.join(raw[i:i + 4] for i in range(0, 16, 4))})

@route('POST', '/recover')
def recover(h):
    b = h.body(); ip = h.ip()
    if too_many('recover:' + ip, 3600, 8): raise Err(429, 'Too many tries. Wait an hour and try again.')
    u = one('select * from users where username_lc=?', str(b.get('username', '')).strip().lower())
    code, pw = norm_code(b.get('code', '')), str(b.get('password', ''))
    ua = h.headers.get('User-Agent', '')[:300]
    if not u or not u['recovery'] or len(code) != 16 or not check_pw(code, u['recovery']):
        event('recover_failed', u, ip, ua, 'Wrong recovery code'); raise Err(401, "That username and recovery code don't match.")
    if len(pw) < 8: raise Err(400, 'Passwords need at least 8 characters.')
    if is_banned(u['id'], ip): raise Err(403, 'This account is banned from swift.')
    # the code is used up; every old session is signed out
    q('update users set pass=?, recovery=null, last_ua=?, last_ip=? where id=?', hash_pw(pw), ua, ip, u['id'])
    q('delete from sessions where user_id=?', u['id'])
    event('recovered', u, ip, ua, 'Password reset with recovery code'); audit('recover', u['username'], ip=ip)
    h.send(200, {'user': public(one('select * from users where id=?', u['id']))}, token=new_session(u['id']))

@route('POST', '/signout')
def signout(h):
    s_ = one('select u.* from sessions s join users u on u.id=s.user_id where s.token=?', h.headers.get('X-Swift-Session', ''))
    if s_: event('signout', s_, h.ip(), h.headers.get('User-Agent', ''))
    q('delete from sessions where token=?', h.headers.get('X-Swift-Session', '')); h.send(200, {'ok': True})

@route('GET', '/me')
def me(h):
    u = h.user(); p = public(u); p['presence'] = u['status']; p['show_activity'] = bool(u['show_activity']); p['has_recovery'] = bool(u['recovery'])
    h.send(200, {'user': p, 'timeout': u['timeout_until'] if u['timeout_until'] > now_ms() else None})

@route('PATCH', '/me')
def patch_me(h):
    u = h.user(); b = h.body()
    dn = str(b.get('display_name', u['display_name'] or '')).strip()[:32] or None
    bio = str(b.get('bio', u['bio'] or '')).strip()[:200] or None
    st = b.get('status', u['status']); st = st if st in ('online', 'away', 'dnd', 'invisible') else u['status']
    stt = str(b.get('status_text', u['status_text'] or '')).strip()[:80] or None
    if has_slur(dn) or has_slur(bio) or has_slur(stt): raise Err(400, "That has a slur in it, so it wasn't saved.")
    q('update users set display_name=?, bio=?, status=?, status_text=? where id=?', dn, bio, st, stt, u['id'])
    h.send(200, {'user': public(one('select * from users where id=?', u['id']))})

# ---- channels + messages ----
def can_read(uid, ch):
    m = re.fullmatch(r'dm-(\d+)-(\d+)', ch)
    if m: return uid in (int(m[1]), int(m[2])) and int(m[1]) < int(m[2])
    c = one('select read_position from channels where name=?', ch)
    return bool(c) and any_position(uid) >= (c['read_position'] or 0)

@route('GET', '/channels')
def channels(h):
    u = h.user()
    reads = {r['channel']: r['last_id'] for r in q('select channel, last_id from reads where user_id=?', u['id'])}
    chans = []
    pos = any_position(u['id']); rank = position(u['id'])
    for r in q('select * from channels order by category_id, position'):
        c = dict(r)
        if pos < (c['read_position'] or 0): continue
        # who can post: the lowest staff role at or above the channel's post rank, so the client can say it
        if c['post_position']:
            c['can_post'] = rank >= c['post_position']
            lowest = one('select name from roles where permissions!=0 and position>=? order by position limit 1', c['post_position'])
            c['post_role'] = lowest['name'] if lowest else None
        c['unread'] = min(99, one('select count(*) c from messages where channel=? and id>? and user_id!=? and deleted=0', c['name'], reads[c['name']], u['id'])['c']) if c['kind'] != 'voice' and c['name'] in reads else 0
        # pings: unread messages there that mention or reply to you (the only thing that gets a red number)
        c['pings'] = min(99, one("select count(*) c from notifications where user_id=? and kind in ('mention','reply') and json_extract(link,'$.channel')=? and json_extract(link,'$.message')>?",
                                 u['id'], c['name'], reads.get(c['name'], 0))['c']) if c['kind'] != 'voice' else 0
        chans.append(c)
    h.send(200, {'categories': [dict(r) for r in q('select * from categories order by position')], 'channels': chans})

def reactions_of(mid, viewer):
    out = {}
    for r in q('select r.emoji, r.user_id, u.username, u.display_name from reactions r join users u on u.id=r.user_id where r.message_id=? order by r.at', mid):
        e = out.setdefault(r['emoji'], {'emoji': r['emoji'], 'count': 0, 'mine': False, 'users': []}); e['count'] += 1; e['mine'] = e['mine'] or r['user_id'] == viewer
        if len(e['users']) < 3: e['users'].append({'id': r['user_id'], 'username': r['username'], 'display_name': r['display_name'], 'avatar_image': None})
    return list(out.values())

def poll_of(mid, viewer):
    p = one('select * from polls where message_id=?', mid)
    if not p: return None
    opts = json.loads(p['options']); counts = [0] * len(opts); mine = []; voters = set()
    for v in q('select user_id, option from poll_votes where message_id=?', mid):
        if 0 <= v['option'] < len(opts): counts[v['option']] += 1; voters.add(v['user_id'])
        if v['user_id'] == viewer: mine.append(v['option'])
    return {'options': [{'text': t, 'votes': c} for t, c in zip(opts, counts)], 'mine': mine, 'voters': len(voters), 'multi': bool(p['multi'])}

def shape(m, viewer=0):
    u = one('select * from users where id=?', m['user_id']); r = top_role(u['id'])
    out = {'id': m['id'], 'channel': m['channel'], 'user_id': u['id'], 'username': u['username'], 'display_name': u['display_name'],
           'avatar_image': media_url(u['avatar']), 'role': r if r['position'] > 0 else None, 'name_color': u['name_color'], 'title': u['title'], 'decoration': u['decoration'], 'streak': current_streak(u),
           'body': m['body'], 'created_at': m['created_at'], 'edited_at': m['edited_at'], 'reply': None, 'attachment': None, 'pinned': bool(m['pinned'])}
    if m['reply_to']:
        rp = one('select m.*, u.username, u.display_name from messages m join users u on u.id=m.user_id where m.id=?', m['reply_to'])
        out['reply'] = {'id': rp['id'], 'username': rp['username'], 'display_name': rp['display_name'], 'body': rp['body'][:140]} if rp and not rp['deleted'] else {'id': m['reply_to'], 'deleted': True}
    if (m['kind'] if 'kind' in m.keys() else '') == 'call':
        out['kind'] = 'call'
        try: out['call'] = json.loads(m['meta'] or '{}')
        except ValueError: out['call'] = {}
    out['reactions'] = reactions_of(m['id'], viewer)
    out['poll'] = poll_of(m['id'], viewer)
    out['giveaway'] = giveaway_of(m['id'], viewer)
    return out

def giveaway_of(mid, viewer):
    g = one('select * from giveaways where message_id=?', mid)
    if not g: return None
    if not g['drawn'] and g['ends_at'] <= now_ms():
        with lock:   # draw once: whoever reads it first after the end picks the winners
            if q('update giveaways set drawn=1 where message_id=? and drawn=0', mid).rowcount:
                ids = [r['user_id'] for r in q('select user_id from giveaway_entries where message_id=?', mid)]
                won = secrets.SystemRandom().sample(ids, min(g['winners'], len(ids)))
                q('update giveaways set winner_ids=? where message_id=?', json.dumps(won), mid)
                for w in won:
                    if g['coins']: change_coins(w, g['coins'], f"Won giveaway: {g['prize']}")
                    gm = one('select channel from messages where id=?', mid)
                    notify(w, 'giveaway', 'You won a giveaway!', g['prize'] + (f" · {g['coins']} coins" if g['coins'] else ''), {'channel': gm['channel'], 'message': mid} if gm else None)
                touch_msg(mid)
        g = one('select * from giveaways where message_id=?', mid)
    winners = [public(x) for x in (one('select * from users where id=?', i) for i in json.loads(g['winner_ids'] or '[]')) if x]
    return {'prize': g['prize'], 'coins': g['coins'], 'ends_at': g['ends_at'], 'winners': g['winners'], 'ended': bool(g['drawn']),
            'entries': one('select count(*) c from giveaway_entries where message_id=?', mid)['c'],
            'entered': bool(one('select 1 from giveaway_entries where message_id=? and user_id=?', mid, viewer)),
            'winner_list': [{'id': w['id'], 'username': w['username'], 'display_name': w['display_name']} for w in winners]}

def touch_msg(mid): q('update messages set updated_at=? where id=?', now_ms(), mid)

def own_channel_msg(h, u, mid):
    m = one('select * from messages where id=?', int(mid))
    if not m or m['deleted']: raise Err(404, 'That message is gone.')
    if not can_read(u['id'], m['channel']): raise Err(403, "You can't see that message.")
    return m

@route('GET', '/messages')
def get_messages(h):
    u = h.user(); ch = h.qs.get('channel', 'general').lower()
    if not can_read(u['id'], ch): raise Err(403, "You can't read that conversation.")
    since = int(h.qs.get('since') or 0)
    if since: rows = q('select * from messages where channel=? and id>? and deleted=0 order by id limit 100', ch, since).fetchall()
    else: rows = list(reversed(q('select * from messages where channel=? and deleted=0 order by id desc limit 80', ch).fetchall()))
    out = {'messages': [shape(m, u['id']) for m in rows], 'now': now_ms()}
    t = typing.get(ch, {}); cut = time.time() - 6
    out['typing'] = [{'id': x['id'], 'username': x['username'], 'display_name': x['display_name']} for x in (one('select * from users where id=?', i) for i, at in list(t.items()) if at > cut and i != u['id']) if x][:5]
    cc = one('select slowmode from channels where name=?', ch); out['slowmode'] = cc['slowmode'] if cc else 0
    after = int(h.qs.get('changed') or 0)   # messages already shown that changed since then: edits, reactions, votes, deletes
    if since and after:
        ch_rows = q('select * from messages where channel=? and id<=? and updated_at>? order by id limit 100', ch, since, after).fetchall()
        out['changed'] = [shape(m, u['id']) for m in ch_rows if not m['deleted']]
        out['removed'] = [m['id'] for m in ch_rows if m['deleted']]
    h.send(200, out)

@route('POST', '/messages')
def post_message(h):
    u = h.user(); b = h.body(); ch = str(b.get('channel', 'general')).lower()
    if not can_read(u['id'], ch): raise Err(403, "You can't post there.")
    if u['timeout_until'] > now_ms(): raise Err(403, 'You are timed out for now.')
    m = re.fullmatch(r'dm-(\d+)-(\d+)', ch)
    if m:
        lo, hi = int(m[1]), int(m[2])
        f = one('select status from friends where lo=? and hi=?', lo, hi)
        if not f or f['status'] != 'accepted': raise Err(403, 'You can only message friends.')
    else:
        c = one('select * from channels where name=?', ch)
        if c['kind'] == 'voice': raise Err(400, 'Voice channels have no messages.')
        if position(u['id']) < (c['post_position'] or 0):
            lowest = one('select name from roles where permissions!=0 and position>=? order by position limit 1', c['post_position'])
            raise Err(403, f"Only {lowest['name'] if lowest else 'staff'} and above can post in this channel.")
        if c['slowmode'] and not perms(u['id']) & (P_MODERATE | P_MSG):
            last = one('select created_at from messages where channel=? and user_id=? and deleted=0 order by id desc limit 1', ch, u['id'])
            if last and now_ms() - last['created_at'] < c['slowmode'] * 1000:
                raise Err(429, f"Slowmode is on: wait {int((c['slowmode'] * 1000 - (now_ms() - last['created_at'])) / 1000) + 1}s.")
    if m and one('select 1 from blocks where (user_id=? and blocked_id=?) or (user_id=? and blocked_id=?)', lo, hi, hi, lo): raise Err(403, "You can't message this person.")
    typing.get(ch, {}).pop(u['id'], None)
    poll = b.get('poll') if isinstance(b.get('poll'), dict) else None
    if poll:
        opts = [str(o).strip()[:80] for o in (poll.get('options') or []) if str(o).strip()]
        if not 2 <= len(opts) <= 10: raise Err(400, 'Polls need 2 to 10 options.')
        b['text'] = str(poll.get('question', '')).strip()
    give = b.get('giveaway') if isinstance(b.get('giveaway'), dict) else None
    if give:
        if not perms(u['id']) & (P_ANNOUNCE | P_MODERATE): raise Err(403, 'Only staff can host giveaways.')
        prize = str(give.get('prize', '')).strip()[:120]; g_coins = int(give.get('coins') or 0); mins = int(give.get('minutes') or 0); g_win = int(give.get('winners') or 1)
        if not prize: raise Err(400, 'Say what the prize is.')
        if not 0 <= g_coins <= 100000 or not 1 <= mins <= 7 * 1440 or not 1 <= g_win <= 20: raise Err(400, 'Coins 0-100000, 1 minute to 7 days, 1-20 winners.')
        b['text'] = prize
    text = str(b.get('text', '')).strip()
    if not text: raise Err(400, 'Write something first.')
    if len(text) > MAX_MSG: raise Err(400, f'Messages are at most {MAX_MSG} characters.')
    text = clean_text(text)
    check_links(u, text)
    if not m and position(u['id']) == 0:
        if setting('raid_mode') == '1' and now_ms() - u['created_at'] < 86400000:
            event('automod_block', u, h.ip(), h.headers.get('User-Agent', ''), f'Raid mode: new account posting in #{ch}')
            raise Err(403, 'Raid mode is on: new accounts can\'t post for now. Try again later.')
        if setting('gifs_members', '1') == '0' and re.search(r'(giphy\.com|tenor\.com)', text, re.I):
            raise Err(403, 'GIFs are turned off for Members right now.')
    if too_many(f'post:{u["id"]}', 5, 5): raise Err(429, 'Slow down a moment.')
    # @everyone / @here: staff only, checked before the message is saved; staff get EVERYONE_PER_DAY a day (counted
    # from their messages of the last 24 hours, so a restart doesn't reset it). Above All (position 100) has no limit.
    if re.search(r'@(everyone|here)\b', text):
        if not perms(u['id']) & (P_ANNOUNCE | P_MODERATE): raise Err(403, 'Only staff can ping @everyone or @here.')
        if position(u['id']) < 100:
            day_ago = now_ms() - 86400000
            sent = q("select created_at from messages where user_id=? and created_at>? and (body like '%@everyone%' or body like '%@here%') order by created_at", u['id'], day_ago).fetchall()
            if len(sent) >= EVERYONE_PER_DAY:
                hours = int((sent[0]['created_at'] + 86400000 - now_ms()) / 3600000) + 1
                raise Err(429, f"Staff can ping @everyone or @here {EVERYONE_PER_DAY} time{'s' if EVERYONE_PER_DAY != 1 else ''} a day. Try again in {hours} hour{'s' if hours != 1 else ''}.")
    if now_ms() - u['created_at'] < 10 * 60 * 1000 and too_many(f'new:{u["id"]}', 30, 4): raise Err(429, 'New accounts can send a few messages every 30 seconds.')
    reply = b.get('reply_to') if isinstance(b.get('reply_to'), int) else None
    cur = q('insert into messages(channel,user_id,body,reply_to,created_at) values(?,?,?,?,?)', ch, u['id'], text, reply, now_ms())
    mid = cur.lastrowid; link = {'channel': ch, 'message': mid}; told = set()
    if m:   # a DM: tell the other person
        other = hi if lo == u['id'] else lo
        ou = one('select username_lc from users where id=?', other)
        pinged = ou and ou['username_lc'] in set(x.lower() for x in re.findall(r'@([A-Za-z0-9_]{3,20})', text))
        if pinged: notify(other, 'mention', f'@{u["username"]} mentioned you in DMs', text[:200], link, u['id'])
        else: notify(other, 'dm', who(u), text[:200], link, u['id'])
        told.add(other)
    if reply:
        rp = one('select user_id from messages where id=?', reply)
        if rp and rp['user_id'] not in told: notify(rp['user_id'], 'reply', f'@{u["username"]} replied to you', text[:200], link, u['id']); told.add(rp['user_id'])
    staff = perms(u['id']) & (P_ANNOUNCE | P_MODERATE)
    if re.search(r'@(everyone|here)\b', text):
        if not staff: raise Err(403, 'Only staff can ping @everyone or @here.')
        here = 'here' in re.findall(r'@(everyone|here)\b', text) and 'everyone' not in re.findall(r'@(everyone|here)\b', text)
        since = time.time() - 600
        for t in q('select id, last_seen from users where id!=?', u['id']):
            if t['id'] in told or (here and (t['last_seen'] or 0) < since) or not can_read(t['id'], ch): continue
            notify(t['id'], 'mention', f'@{u["username"]} pinged @' + ('here' if here else 'everyone') + f' in #{ch}', text[:200], link, u['id']); told.add(t['id'])
    if not m:
        rmap = {r['name'].lower().replace(' ', ''): r for r in q('select * from roles where position>0')}
        for name in set(x.lower() for x in re.findall(r'@([A-Za-z0-9_]{2,32})', text)[:10]):
            r = rmap.get(name)
            if not r: continue
            if not staff: raise Err(403, 'Only staff can ping roles.')
            for t in q('select user_id from user_roles where role_id=?', r['id']):
                if t['user_id'] in told or t['user_id'] == u['id'] or not can_read(t['user_id'], ch): continue
                notify(t['user_id'], 'mention', f'@{u["username"]} pinged @{r["name"]} in #{ch}', text[:200], link, u['id']); told.add(t['user_id'])
    for name in set(re.findall(r'@([A-Za-z0-9_]{3,20})', text)[:10]):
        t = one('select id from users where username_lc=?', name.lower())
        if t and t['id'] not in told and can_read(t['id'], ch): notify(t['id'], 'mention', f'@{u["username"]} mentioned you in ' + ('DMs' if m else f'#{ch}'), text[:200], link, u['id']); told.add(t['id'])
    if poll: q('insert into polls values(?,?,?)', cur.lastrowid, json.dumps(opts), 1 if poll.get('multi') else 0)
    if give:
        q('insert into giveaways(message_id,prize,coins,ends_at,winners,host_id) values(?,?,?,?,?,?)', cur.lastrowid, prize, g_coins, now_ms() + mins * 60000, g_win, u['id'])
        audit('giveaway', u['username'], prize, f'{g_coins} coins, {g_win} winners, {mins} min', h.ip())
    q('update users set msg_count=msg_count+1 where id=?', u['id'])
    touch_streak(u['id'])
    fresh = one('select * from users where id=?', u['id'])
    earned = fresh['earned'] if fresh['earned_day'] == today() else 0
    if earned < MSG_CAP:
        q('update users set earned=?, earned_day=? where id=?', MSG_CAP, today(), u['id']); change_coins(u['id'], MSG_CAP - earned, 'Chatting')
    h.send(200, {'message': shape(one('select * from messages where id=?', cur.lastrowid), u['id'])})

@route('DELETE', r'/messages/(\d+)')
def delete_message(h, mid):
    u = h.user(); m = one('select * from messages where id=?', int(mid))
    if not m: raise Err(404, 'That message is gone.')
    if m['user_id'] != u['id'] and not perms(u['id']) & P_MSG: raise Err(403, "You can't delete that.")
    q('update messages set deleted=1, updated_at=? where id=?', now_ms(), m['id'])
    if m['user_id'] != u['id']: audit('message_delete', u['username'], str(m['user_id']), m['body'][:200], h.ip())
    h.send(200, {'ok': True})

@route('PATCH', r'/messages/(\d+)')
def edit_message(h, mid):
    u = h.user(); m = own_channel_msg(h, u, mid)
    if m['user_id'] != u['id']: raise Err(403, 'You can only edit your own messages.')
    if m['kind'] == 'call': raise Err(400, "Call notes can't be edited.")
    if one('select 1 from polls where message_id=?', m['id']) or one('select 1 from giveaways where message_id=?', m['id']): raise Err(400, "Polls and giveaways can't be edited.")
    text = str(h.body().get('text', '')).strip()
    if not text: raise Err(400, 'Write something first.')
    if len(text) > MAX_MSG: raise Err(400, f'Messages are at most {MAX_MSG} characters.')
    text = clean_text(text)
    check_links(u, text)
    # an edit can't add @everyone / @here (that would skip the staff check and the hourly limit)
    if re.search(r'@(everyone|here)\b', text) and not re.search(r'@(everyone|here)\b', m['body'] or '') and position(u['id']) < 100:
        raise Err(403, 'Ping @everyone or @here in a new message, not an edit.')
    q('update messages set body=?, edited_at=?, updated_at=? where id=?', text, now_ms(), now_ms(), m['id'])
    h.send(200, {'message': shape(one('select * from messages where id=?', m['id']), u['id'])})

@route('POST', r'/messages/(\d+)/react')
def react(h, mid):
    u = h.user(); m = own_channel_msg(h, u, mid); e = str(h.body().get('emoji', '')).strip()
    if not e or len(e) > 16 or re.search(r'[\w<>&"\'\s]', e): raise Err(400, 'Pick an emoji.')
    if too_many(f'react:{u["id"]}', 10, 20): raise Err(429, 'Slow down a moment.')
    if one('select 1 from reactions where message_id=? and user_id=? and emoji=?', m['id'], u['id'], e):
        q('delete from reactions where message_id=? and user_id=? and emoji=?', m['id'], u['id'], e)
    else:
        if one('select count(distinct emoji) c from reactions where message_id=?', m['id'])['c'] >= 20: raise Err(400, 'That message has enough reactions.')
        q('insert into reactions values(?,?,?,?)', m['id'], u['id'], e, now_ms())
    touch_msg(m['id']); h.send(200, {'reactions': reactions_of(m['id'], u['id'])})

@route('POST', r'/messages/(\d+)/vote')
def vote(h, mid):
    u = h.user(); m = own_channel_msg(h, u, mid); p = one('select * from polls where message_id=?', m['id'])
    if not p: raise Err(404, "That isn't a poll.")
    opt = int(h.body().get('option', -1))
    if not 0 <= opt < len(json.loads(p['options'])): raise Err(400, 'Pick an option.')
    if one('select 1 from poll_votes where message_id=? and user_id=? and option=?', m['id'], u['id'], opt):
        q('delete from poll_votes where message_id=? and user_id=? and option=?', m['id'], u['id'], opt)
    else:
        if not p['multi']: q('delete from poll_votes where message_id=? and user_id=?', m['id'], u['id'])
        q('insert into poll_votes values(?,?,?)', m['id'], u['id'], opt)
    touch_msg(m['id']); h.send(200, {'poll': poll_of(m['id'], u['id'])})

@route('POST', r'/messages/(\d+)/enter')
def giveaway_enter(h, mid):
    u = h.user(); m = own_channel_msg(h, u, mid); g = one('select * from giveaways where message_id=?', m['id'])
    if not g: raise Err(404, "That isn't a giveaway.")
    if g['drawn'] or g['ends_at'] <= now_ms(): raise Err(409, 'That giveaway has ended.')
    if g['host_id'] == u['id']: raise Err(400, "You can't enter your own giveaway.")
    if one('select 1 from giveaway_entries where message_id=? and user_id=?', m['id'], u['id']): q('delete from giveaway_entries where message_id=? and user_id=?', m['id'], u['id'])
    else: q('insert into giveaway_entries values(?,?)', m['id'], u['id'])
    touch_msg(m['id']); h.send(200, {'giveaway': giveaway_of(m['id'], u['id'])})

@route('POST', '/read')
def mark_read(h):
    u = h.user(); b = h.body()
    q('insert into reads values(?,?,?) on conflict(user_id,channel) do update set last_id=excluded.last_id', u['id'], str(b.get('channel', '')), int(b.get('last_id') or 0))
    h.send(200, {'ok': True})

# ---- people ----
@route('GET', '/roles')
def roles_public(h):
    h.user(); h.send(200, {'roles': [{'id': r['id'], 'name': r['name'], 'color': r['color'], 'color2': r['color2'], 'position': r['position']} for r in q('select * from roles where position>0 order by position desc')]})

@route('GET', '/members')
def members(h):
    h.user(); h.send(200, {'members': [public(u) for u in q('select * from users order by id')]})

def pair(a, b): return (min(a, b), max(a, b))

@route('GET', r'/users/(\d+)')
def user_profile(h, tid):
    u = h.user(); t = one('select * from users where id=?', int(tid))
    if not t: raise Err(404, 'No one with that account.')
    p = public(t)
    if t['id'] == u['id']: p['friend'] = 'self'
    else:
        lo, hi = pair(u['id'], t['id']); f = one('select * from friends where lo=? and hi=?', lo, hi)
        p['friend'] = 'none' if not f else 'friends' if f['status'] == 'accepted' else 'outgoing' if f['requested_by'] == u['id'] else 'incoming'
    h.send(200, p)

@route('GET', '/friends')
def friends(h):
    u = h.user(); me = u['id']; out = {'friends': [], 'incoming': [], 'outgoing': [], 'conversations': []}
    for f in q('select * from friends where lo=? or hi=?', me, me):
        other = one('select * from users where id=?', f['hi'] if f['lo'] == me else f['lo'])
        if not other: continue
        p = public(other)
        if f['status'] == 'accepted': out['friends'].append(p)
        elif f['requested_by'] == me: out['outgoing'].append(p)
        else: out['incoming'].append(p)
    for row in q("select channel, max(id) last_id from messages where channel like 'dm-%' and deleted=0 group by channel order by last_id desc"):
        m = re.fullmatch(r'dm-(\d+)-(\d+)', row['channel'])
        if not m or me not in (int(m[1]), int(m[2])): continue
        other = one('select * from users where id=?', int(m[2]) if int(m[1]) == me else int(m[1]))
        last = one('select * from messages where id=?', row['last_id'])
        if not other or not last: continue   # deleted account: skip it rather than fail the whole list
        rd = one('select last_id from reads where user_id=? and channel=?', me, row['channel'])
        unread = one('select count(*) c from messages where channel=? and id>? and user_id!=? and deleted=0', row['channel'], rd['last_id'] if rd else 0, me)['c']
        out['conversations'].append({'channel': row['channel'], 'user': public(other), 'last': {'body': (last['body'] or '')[:80], 'user_id': last['user_id'], 'created_at': last['created_at']}, 'unread': min(99, unread)})
    h.send(200, out)

@route('POST', r'/users/(\d+)/friend-request')
def friend_request(h, tid):
    u = h.user(); t = int(tid)
    if t == u['id']: raise Err(400, "You can't add yourself.")
    if not one('select 1 from users where id=?', t): raise Err(404, 'No one with that account.')
    if one('select 1 from blocks where (user_id=? and blocked_id=?) or (user_id=? and blocked_id=?)', u['id'], t, t, u['id']): raise Err(403, "You can't add this person.")
    lo, hi = pair(u['id'], t); f = one('select * from friends where lo=? and hi=?', lo, hi)
    if not f:
        if too_many(f'freq:{u["id"]}', 3600, 30): raise Err(429, 'Too many friend requests. Try later.')
        q('insert into friends values(?,?,?,?,?)', lo, hi, 'pending', u['id'], now_ms()); st = 'outgoing'
        notify(t, 'friend', f'{who(u)} sent you a friend request', '', {'page': 'friends'}, u['id'])
    elif f['status'] == 'pending' and f['requested_by'] != u['id']:
        q("update friends set status='accepted', at=? where lo=? and hi=?", now_ms(), lo, hi); st = 'friends'
        notify(t, 'friend', f'{who(u)} accepted your friend request', '', {'user': u['id']}, u['id'])
    else: st = 'friends' if f['status'] == 'accepted' else 'outgoing'
    h.send(200, {'status': st})

@route('DELETE', r'/users/(\d+)/friend-request')
def friend_decline(h, tid):
    u = h.user(); lo, hi = pair(u['id'], int(tid)); q("delete from friends where lo=? and hi=? and status='pending'", lo, hi); h.send(200, {'status': 'none'})

@route('POST', r'/users/(\d+)/gift')
def gift(h, tid):
    u = h.user(); b = h.body(); t = one('select * from users where id=?', int(tid))
    if not t: raise Err(404, 'No one with that account.')
    if t['id'] == u['id']: raise Err(400, "You can't gift yourself.")
    if too_many(f'gift:{u["id"]}', 3600, 20): raise Err(429, 'Too many gifts for now. Try later.')
    note = str(b.get('note', '')).strip()[:100]
    coins, iid = int(b.get('coins') or 0), b.get('item_id')
    if coins:
        if unlimited(u['id']): raise Err(400, 'Staff with unlimited coins give coins from the Admin panel.')
        if not 1 <= coins <= 100000: raise Err(400, 'Gift between 1 and 100000 coins.')
        if change_coins(u['id'], -coins, f'Gift to @{t["username"]}') is None: raise Err(402, 'Not enough coins.')
        change_coins(t['id'], coins, f'Gift from @{u["username"]}' + (f': {note}' if note else ''))
        what = f'{coins} coins'
    elif iid:
        s = SHOP_BY.get(str(iid))
        if not s or s[0] == 'freeze': raise Err(400, "That can't be gifted.")
        if one('select 1 from owned where user_id=? and item_id=?', t['id'], s[0]): raise Err(409, f'{t["username"]} already has that.')
        if change_coins(u['id'], -s[3], f'Gift for @{t["username"]}: {s[1]}') is None: raise Err(402, 'Not enough coins.')
        q('insert into owned values(?,?,1)', t['id'], s[0]); what = s[1]
    else: raise Err(400, 'Pick coins or an item to give.')
    audit('gift', u['username'], t['username'], what, h.ip())
    notify(t['id'], 'gift', f'{who(u)} sent you {what}', note, {'page': 'wallet' if coins else 'shop'}, u['id'])
    h.send(200, {'ok': True, 'gave': what, 'balance': one('select coins from users where id=?', u['id'])['coins']})

# ---- notifications ----
def notif_view(n):
    a = one('select * from users where id=?', n['actor_id']) if n['actor_id'] else None
    return {'id': n['id'], 'kind': n['kind'], 'title': n['title'], 'body': n['body'], 'link': json.loads(n['link']) if n['link'] else None,
            'at': n['at'], 'read': bool(n['read']), 'actor': public(a) if a else None}

@route('GET', '/notifications')
def notifications(h):
    u = h.user(); since = int(h.qs.get('since') or 0)
    rows = q('select * from notifications where user_id=? and id>? order by id desc limit 50', u['id'], since)
    h.send(200, {'notifications': [notif_view(n) for n in rows],
                 'unread': one('select count(*) c from notifications where user_id=? and read=0', u['id'])['c']})

@route('POST', '/notifications/read')
def notifications_read(h):
    u = h.user(); b = h.body(); ids = [int(i) for i in (b.get('ids') or [])][:200]
    if ids: q(f"update notifications set read=1 where user_id=? and id in ({','.join('?' * len(ids))})", u['id'], *ids)
    else: q('update notifications set read=1 where user_id=?', u['id'])
    h.send(200, {'unread': one('select count(*) c from notifications where user_id=? and read=0', u['id'])['c']})

@route('DELETE', '/notifications')
def notifications_clear(h):
    u = h.user(); q('delete from notifications where user_id=?', u['id']); h.send(200, {'ok': True})

# ---- trades: shop items and coins, both sides agree ----
def tradeable(uid): return [r['item_id'] for r in q('select item_id from owned where user_id=?', uid) if r['item_id'] in SHOP_BY]

@route('GET', r'/users/(\d+)/items')
def user_items(h, tid):
    h.user(); t = one('select * from users where id=?', int(tid))
    if not t: raise Err(404, 'No one with that account.')
    h.send(200, {'items': [{'id': i, 'name': SHOP_BY[i][1], 'category': SHOP_BY[i][2], 'price': SHOP_BY[i][3]} for i in tradeable(t['id'])]})

def trade_view(t, me):
    side = lambda ids: [{'id': i, 'name': SHOP_BY[i][1], 'category': SHOP_BY[i][2]} for i in json.loads(ids) if i in SHOP_BY]
    a, b = one('select * from users where id=?', t['from_id']), one('select * from users where id=?', t['to_id'])
    return {'id': t['id'], 'status': t['status'], 'at': t['at'], 'mine': t['from_id'] == me,
            'from': public(a) if a else None, 'to': public(b) if b else None,
            'give_items': side(t['give_items']), 'give_coins': t['give_coins'], 'get_items': side(t['get_items']), 'get_coins': t['get_coins']}

def check_side(uid, items, coins, who):
    have = set(tradeable(uid))
    for i in items:
        if i not in have: raise Err(409, f"{who} {'do' if who == 'You' else 'does'}n't own {SHOP_BY[i][1] if i in SHOP_BY else 'that'}.")
    if coins and unlimited(uid): raise Err(400, 'Accounts with unlimited coins trade items only.')
    if coins and one('select coins from users where id=?', uid)['coins'] < coins: raise Err(402, f'{who} no longer has {coins} coins.')

@route('GET', '/trades')
def trades_list(h):
    u = h.user()
    rows = q("select * from trades where (from_id=? or to_id=?) and (status='open' or done_at>?) order by id desc limit 50", u['id'], u['id'], now_ms() - 7 * 86400000)
    h.send(200, {'trades': [trade_view(t, u['id']) for t in rows]})

@route('POST', '/trades')
def trade_create(h):
    u = h.user(); b = h.body(); t = one('select * from users where id=?', int(b.get('to') or 0))
    if not t or t['id'] == u['id']: raise Err(400, 'Pick someone else to trade with.')
    if too_many(f'trade:{u["id"]}', 3600, 30): raise Err(429, 'Too many trade offers. Try later.')
    gi = sorted({str(i) for i in (b.get('give_items') or [])}); ge = sorted({str(i) for i in (b.get('get_items') or [])})
    gc, rc = int(b.get('give_coins') or 0), int(b.get('get_coins') or 0)
    if min(gc, rc) < 0 or max(gc, rc) > 100000 or len(gi) > 20 or len(ge) > 20: raise Err(400, 'That trade is too big.')
    if not (gi or ge or gc or rc): raise Err(400, 'Put something in the trade.')
    check_side(u['id'], gi, gc, 'You'); check_side(t['id'], ge, rc, t['username'])
    if q("select count(*) c from trades where from_id=? and status='open'", u['id']).fetchone()['c'] >= 10: raise Err(409, 'You have 10 open offers. Cancel some first.')
    cur = q('insert into trades(from_id,to_id,give_items,give_coins,get_items,get_coins,at) values(?,?,?,?,?,?,?)', u['id'], t['id'], json.dumps(gi), gc, json.dumps(ge), rc, now_ms())
    notify(t['id'], 'trade', f'{who(u)} sent you a trade offer', '', {'page': 'trades'}, u['id'])
    h.send(200, {'trade': trade_view(one('select * from trades where id=?', cur.lastrowid), u['id'])})

@route('POST', r'/trades/(\d+)/(accept|decline|cancel)')
def trade_act(h, tid, action):
    u = h.user()
    with lock:
        t = one('select * from trades where id=?', int(tid))
        if not t or t['status'] != 'open': raise Err(404, 'That offer is no longer open.')
        if action == 'cancel':
            if t['from_id'] != u['id']: raise Err(403, "That isn't your offer.")
            q("update trades set status='cancelled', done_at=? where id=?", now_ms(), t['id'])
        elif action == 'decline':
            if t['to_id'] != u['id']: raise Err(403, "That offer isn't for you.")
            q("update trades set status='declined', done_at=? where id=?", now_ms(), t['id'])
        else:
            if t['to_id'] != u['id']: raise Err(403, "That offer isn't for you.")
            a, b = one('select * from users where id=?', t['from_id']), one('select * from users where id=?', t['to_id'])
            gi, ge = json.loads(t['give_items']), json.loads(t['get_items'])
            check_side(a['id'], gi, t['give_coins'], a['username']); check_side(b['id'], ge, t['get_coins'], 'You')
            for i in ge:
                if one('select 1 from owned where user_id=? and item_id=?', a['id'], i): raise Err(409, f"{a['username']} already owns {SHOP_BY[i][1]}.")
            for i in gi:
                if one('select 1 from owned where user_id=? and item_id=?', b['id'], i): raise Err(409, f'You already own {SHOP_BY[i][1]}.')
            def move(src, dst, items):
                for i in items:
                    q('update owned set user_id=? where user_id=? and item_id=?', dst, src, i)
                    col = WEAR.get(SHOP_BY[i][2])   # take it off if the giver was wearing it
                    if col: q(f'update users set {col}=null where id=? and {col}=?', src, SHOP_BY[i][4])
            move(a['id'], b['id'], gi); move(b['id'], a['id'], ge)
            if t['give_coins']: change_coins(a['id'], -t['give_coins'], f"Trade with @{b['username']}"); change_coins(b['id'], t['give_coins'], f"Trade with @{a['username']}")
            if t['get_coins']: change_coins(b['id'], -t['get_coins'], f"Trade with @{a['username']}"); change_coins(a['id'], t['get_coins'], f"Trade with @{b['username']}")
            q("update trades set status='done', done_at=? where id=?", now_ms(), t['id'])
            audit('trade', a['username'], b['username'], f"{gi}+{t['give_coins']} for {ge}+{t['get_coins']}", h.ip())
        if action in ('accept', 'decline'):
            notify(t['from_id'], 'trade', f"{who(u)} {'accepted' if action == 'accept' else 'declined'} your trade", '', {'page': 'trades'}, u['id'])
    h.send(200, {'trade': trade_view(one('select * from trades where id=?', int(tid)), u['id'])})

@route('DELETE', r'/users/(\d+)/friend')
def unfriend(h, tid):
    u = h.user(); lo, hi = pair(u['id'], int(tid)); q('delete from friends where lo=? and hi=?', lo, hi); h.send(200, {'status': 'none'})

# ---- coins, streaks, shop ----
def history(uid): return [dict(r) for r in q('select delta, note, at from coin_log where user_id=? order by id desc limit 20', uid)]

@route('GET', '/economy/me')
def economy(h):
    u = h.user(); earned = u['earned'] if u['earned_day'] == today() else 0
    h.send(200, {'balance': u['coins'], 'unlimited': unlimited(u['id']), 'history': history(u['id']),
                 'today': {'message': {'earned': earned, 'cap': MSG_CAP}}})

@route('GET', '/streak/me')
def streak(h):
    u = h.user(); c = current_streak(u); nxt = next((d for d in sorted(MILESTONES) if d > c), None)
    h.send(200, {'streak': c, 'best': u['streak_best'], 'today_done': u['streak_day'] == today(), 'freezes': u['freezes'],
                 'next_milestone': {'days': nxt, 'bonus': MILESTONES[nxt]} if nxt else None, 'daily_next': min(DAILY_MAX, DAILY_BASE + DAILY_STEP * c)})

def shop_items(uid):
    owned = {r['item_id']: r['qty'] for r in q('select * from owned where user_id=?', uid)}
    u = one('select freezes from users where id=?', uid)
    return [{'id': s[0], 'name': s[1], 'category': s[2], 'price': s[3], 'description': s[5], 'preview_color': s[4] if s[2] == 'name colour' else None, 'style': s[4] if s[2] in ('decoration', 'effect') else None,
             'type': 'consumable' if s[2] == 'streak' else 'unlock', 'owned': u['freezes'] if s[0] == 'freeze' else owned.get(s[0], 0)} for s in SHOP]

@route('GET', '/shop')
def shop(h):
    u = h.user(); h.send(200, {'balance': u['coins'], 'unlimited': unlimited(u['id']), 'items': shop_items(u['id']), 'equipped': {'name_color': u['name_color'], 'title': u['title'], 'decoration': u['decoration'], 'effect': u['effect']}})

@route('POST', '/shop/buy')
def buy(h):
    u = h.user(); s = SHOP_BY.get(str(h.body().get('item_id', '')))
    if not s: raise Err(404, "That isn't in the shop.")
    if s[0] == 'freeze':
        if u['freezes'] >= 3: raise Err(409, 'You can hold at most 3 streak freezes.')
    elif one('select 1 from owned where user_id=? and item_id=?', u['id'], s[0]): raise Err(409, 'You already own that.')
    if change_coins(u['id'], -s[3], f'Bought {s[1]}') is None: raise Err(402, 'Not enough coins.')
    if s[0] == 'freeze': q('update users set freezes=freezes+1 where id=?', u['id'])
    else: q('insert into owned values(?,?,1)', u['id'], s[0])
    fresh = one('select * from users where id=?', u['id'])
    h.send(200, {'balance': fresh['coins'], 'unlimited': unlimited(u['id']), 'items': shop_items(u['id'])})

@route('POST', '/shop/equip')
def equip(h):
    u = h.user(); b = h.body(); iid = b.get('item_id')
    if iid is None:
        slot = b.get('slot'); col = WEAR.get(slot)
        if not col: raise Err(400, 'Nothing to take off there.')
        q(f'update users set {col}=null where id=?', u['id']); return h.send(200, {'ok': True})
    s = SHOP_BY.get(iid)
    if not s or s[2] not in WEAR: raise Err(400, "That isn't something you can wear.")
    if not one('select 1 from owned where user_id=? and item_id=?', u['id'], iid) and not unlimited(u['id']): raise Err(403, 'Buy it first.')
    q(f'update users set {WEAR[s[2]]}=? where id=?', s[4], u['id'])
    h.send(200, {'ok': True})

# ---- swift+ ----
def plus_state(u):
    rs = roles_of(u['id']); pos = max([r['position'] for r in rs] or [0])
    if pos >= 50: return {'plus': True, 'reason': 'staff', 'staff': True}
    if any(r['name'] == 'swift+' for r in rs): return {'plus': True, 'reason': 'role', 'staff': False}
    g = one('select until from plus_grants where user_id=?', u['id'])
    if g and (g['until'] is None or g['until'] > time.time()): return {'plus': True, 'reason': 'grant', 'staff': False, 'until': g['until']}
    return {'plus': False, 'reason': None, 'staff': False}

@route('GET', '/plus/me')
def plus_me(h): h.send(200, plus_state(h.user()))

# ---- staff ----
def staff(h, bit=P_BANS):
    u = h.user()
    if not perms(u['id']) & bit: raise Err(403, 'Staff only.')
    return u
def role_target(h, me, tid):
    """Roles can be changed on yourself too (only roles below your own rank, which add_role/remove_role check)."""
    return me if int(tid) == me['id'] else target(h, me, tid)

def target(h, me, tid):
    t = one('select * from users where id=?', int(tid))
    if not t: raise Err(404, 'No one with that account.')
    if position(t['id']) >= position(me['id']): raise Err(403, "You can't manage someone ranked at or above you.")
    return t

# ---- Hidden IPs: owners list exact IPs, ranges (73.12.0.0/16) or starts-with (73.12.*); matches are hidden like owner IPs ----
def hidden_patterns():
    out = []
    for line in setting('hidden_ips', '').splitlines():
        t = line.split('#')[0].strip().lower()
        if not t: continue
        if t.endswith('*') or (t.endswith('.') or t.endswith(':')) and '/' not in t: out.append(('prefix', t.rstrip('*')))
        else:
            try: out.append(('net', ipaddress.ip_network(t, strict=False)))
            except ValueError: pass
    return out
def ip_matches(ip, pats):
    if not ip: return False
    for kind, v in pats:
        if kind == 'prefix':
            if ip.lower().startswith(v): return True
        else:
            try:
                if ipaddress.ip_address(ip) in v: return True
            except ValueError: pass
    return False
def hidden_ips():
    """Every IP swift has seen that matches the owners' Hidden IPs list."""
    pats = hidden_patterns()
    if not pats: return set()
    seen = set()
    for x in q('select join_ip, last_ip from users'): seen |= {x['join_ip'], x['last_ip']}
    seen |= {r['ip'] for r in q('select distinct ip from events')} | {r['ip'] for r in q('select distinct ip from audit')} | {r['ip'] for r in q('select ip from bans')}
    return {ip for ip in seen if ip_matches(ip, pats)}
def is_owner(uid): return bool(one('select 1 from user_roles ur join roles r on r.id=ur.role_id where ur.user_id=? and r.position>=100', uid))

@route('GET', '/admin/hidden-ips')
def get_hidden_ips(h):
    u = h.user()
    if not is_owner(u['id']): raise Err(403, 'Only owners can see this.')
    h.send(200, {'list': setting('hidden_ips', ''), 'matches': len(hidden_ips())})

@route('POST', '/admin/hidden-ips')
def set_hidden_ips(h):
    u = h.user()
    if not is_owner(u['id']): raise Err(403, 'Only owners can change this.')
    text = str(h.body().get('list', ''))[:4000]
    lines = [l.strip() for l in text.splitlines() if l.strip()][:200]
    q('insert into settings values(?,?) on conflict(key) do update set value=excluded.value', 'hidden_ips', '\n'.join(lines))
    audit('hidden_ips', u['username'], '', f'{len(lines)} entries', '')   # the list itself is never logged
    h.send(200, {'list': setting('hidden_ips', ''), 'matches': len(hidden_ips())})

def owner_ips():
    """Every IP an owner (an Above All role) has used: on their account, in the activity log and in the audit log.
    The admin panel never shows these to anyone, never lists them as shared or alt IPs, and a ban never covers them."""
    own = [r['user_id'] for r in q('select distinct ur.user_id from user_roles ur join roles r on r.id=ur.role_id where r.position>=100')]
    if not own: return set()
    m = ','.join('?' * len(own))
    ips = set()
    for x in q(f'select join_ip, last_ip from users where id in ({m})', *own): ips |= {x['join_ip'], x['last_ip']}
    ips |= {r['ip'] for r in q(f'select distinct ip from events where user_id in ({m})', *own)}
    ips |= {r['ip'] for r in q(f'select distinct ip from audit where actor in (select username from users where id in ({m}))', *own)}
    return (ips | hidden_ips()) - {None, ''}
def sees_ips(uid):
    """Only Above All (100) and Overseer (99) see IP addresses. Other staff get the panel without them."""
    return any_position(uid) >= 99
REDACTED = '[redacted]'  # the panel draws this as scrambling symbols
def ip_shower(see_ip):
    hide = owner_ips()
    return lambda ip: None if not see_ip or not ip else REDACTED if ip in hide else ip

@route('GET', '/admin/users')
def admin_users(h):
    me = h.user()
    if not perms(me['id']) & (P_BANS | P_MODERATE | P_ROLES): raise Err(403, 'Staff only.')
    see_ip = sees_ips(me['id']); ips = {}; hide = owner_ips(); show = ip_shower(see_ip)
    rows = q('select * from users order by id desc').fetchall()
    for r in rows: ips[r['last_ip']] = ips.get(r['last_ip'], 0) + 1
    banned = {r['ip'] for r in q('select ip from bans')}
    banned_ids = {r['user_id'] for r in q('select user_id from account_bans')} | {r['user_id'] for r in q('select user_id from bans')}
    out = []
    for r in rows:
        p = public(r); p.update({'last_ip': show(r['last_ip']), 'join_ip': show(r['join_ip']), 'ip_share': 0 if r['last_ip'] in hide else ips.get(r['last_ip'], 0), 'coins': r['coins'],
                                 'banned_ip': r['last_ip'] in banned, 'banned': r['id'] in banned_ids or r['last_ip'] in banned, 'manageable': r['id'] != me['id'] and position(r['id']) < position(me['id']),
                                 'join_device': ua_short(r['join_ua']) if r['join_ua'] else '', 'last_device': ua_short(r['last_ua']) if r['last_ua'] else '',
                                 'last_seen': r['last_seen'], 'timeout_until': r['timeout_until'], 'warnings': one('select count(*) c from warnings where user_id=?', r['id'])['c']})
        out.append(p)
    h.send(200, {'users': out, 'stats': {'total': len(rows)}})

@route('GET', r'/admin/users/(\d+)/mod')
def mod_view(h, tid):
    """What staff see on someone's profile card: timeout, warnings, coins, roles and other accounts on the same IP."""
    me = h.user(); bits = perms(me['id'])
    if not bits & (P_BANS | P_MODERATE | P_ROLES): raise Err(403, 'Staff only.')
    t = one('select * from users where id=?', int(tid))
    if not t: raise Err(404, 'No one with that account.')
    ips = {t['last_ip'], t['join_ip']} - {None} - owner_ips()
    alts = []
    if ips and bits & P_BANS:
        marks = ','.join('?' * len(ips))
        banned = {r['ip'] for r in q(f'select ip from bans where ip in ({marks})', *ips)}
        for r in q(f'select * from users where id!=? and (last_ip in ({marks}) or join_ip in ({marks})) order by last_seen desc limit 20', t['id'], *ips, *ips):
            alts.append({'id': r['id'], 'username': r['username'], 'display_name': r['display_name'], 'avatar_image': None,
                         'same_last': r['last_ip'] == t['last_ip'], 'banned': account_banned(r['id']) or bool({r['last_ip'], r['join_ip']} & banned),
                         'created_at': r['created_at'], 'online': online(r)})
    h.send(200, {
        'manageable': t['id'] != me['id'] and position(t['id']) < position(me['id']),
        'can': {'roles': bool(bits & P_ROLES), 'moderate': bool(bits & P_MODERATE), 'bans': bool(bits & P_BANS)},
        'timeout_until': t['timeout_until'] if t['timeout_until'] > now_ms() else None,
        'warnings': [dict(r) for r in q('select w.id, w.reason, w.at, b.username by_name from warnings w left join users b on b.id=w.by_id where w.user_id=? order by w.id desc limit 5', t['id'])],
        'warning_count': one('select count(*) c from warnings where user_id=?', t['id'])['c'],
        'coins': t['coins'] if bits & P_BANS else None,
        'banned': account_banned(t['id']) or (bool(one(f"select 1 from bans where ip in ({','.join('?' * len(ips))})", *ips)) if ips else False),
        'network_banned': bool(one(f"select 1 from bans where ip in ({','.join('?' * len(ips))})", *ips)) if ips else False,
        'roles': roles_of(t['id']),
        'all_roles': [dict(r) for r in q('select * from roles where position>0 and position<? order by position desc', position(me['id']))] if bits & P_ROLES else [],
        'alts': alts,
    })

@route('GET', '/admin/roles')
def admin_roles(h):
    staff(h, P_ROLES | P_BANS)
    out = []
    for r in q('select * from roles order by position desc'):
        d = dict(r); d['members'] = one('select count(*) c from users') ['c'] if r['position'] == 0 else one('select count(*) c from user_roles where role_id=?', r['id'])['c']
        out.append(d)
    h.send(200, {'roles': out})

@route('GET', '/search')
def chat_search(h):
    u = h.user(); ch = h.qs.get('channel', '').lower(); text = h.qs.get('q', '').strip()
    if not can_read(u['id'], ch): raise Err(403, "You can't read that conversation.")
    who_ = None
    m = re.match(r'from:@?([A-Za-z0-9_]{3,20})\s*(.*)', text)
    if m: who_ = one('select id from users where username_lc=?', m[1].lower()); text = m[2].strip()
    if m and not who_: h.send(200, {'messages': []}); return
    if len(text) < 2 and not who_: raise Err(400, 'Type at least 2 letters.')
    sql = 'select * from messages where channel=? and deleted=0'; args = [ch]
    if text: sql += " and body like ? escape '\\'"; args.append('%' + text.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_') + '%')
    if who_: sql += ' and user_id=?'; args.append(who_['id'])
    h.send(200, {'messages': [shape(r, u['id']) for r in q(sql + ' order by id desc limit 40', *args)]})

@route('GET', '/admin/log')
def admin_log(h):
    me = staff(h); show = ip_shower(sees_ips(me['id']))
    h.send(200, {'entries': [dict(r) | {'username': r['actor'], 'ip': show(r['ip'])} for r in q("select * from audit where action not in ('pin','unpin') order by id desc limit ?", min(200, int(h.qs.get('limit') or 60)))]})

@route('POST', '/admin/coins')
def admin_coins(h):
    me = staff(h); b = h.body(); t = target(h, me, b.get('user_id', 0)) if int(b.get('user_id', 0)) != me['id'] else me
    d = int(b.get('delta') or 0)
    if not d or abs(d) > 100000: raise Err(400, 'Give an amount between -100000 and 100000.')
    after = change_coins(t['id'], d, 'From staff: ' + str(b.get('note', ''))[:100])
    if after is None: raise Err(400, "That would take them below zero.")
    audit('coins', me['username'], t['username'], str(d), h.ip()); h.send(200, {'balance': after})

@route('POST', r'/users/(\d+)/roles')
def add_role(h, tid):
    me = staff(h, P_ROLES); t = role_target(h, me, tid); r = one('select * from roles where id=?', int(h.body().get('role_id') or 0))
    if not r or r['position'] >= position(me['id']): raise Err(403, "You can't give that role.")
    q('insert or ignore into user_roles values(?,?)', t['id'], r['id']); audit('role_add', me['username'], t['username'], r['name'], h.ip()); h.send(200, {'ok': True})

@route('DELETE', r'/users/(\d+)/roles/(\d+)')
def remove_role(h, tid, rid):
    me = staff(h, P_ROLES); t = role_target(h, me, tid); r = one('select * from roles where id=?', int(rid))
    if not r or r['position'] >= position(me['id']): raise Err(403, "You can't take that role.")
    q('delete from user_roles where user_id=? and role_id=?', t['id'], r['id']); audit('role_remove', me['username'], t['username'], r['name'], h.ip()); h.send(200, {'ok': True})

@route('POST', r'/users/(\d+)/timeout')
def timeout(h, tid):
    me = staff(h, P_MODERATE); t = target(h, me, tid); b = h.body(); secs = int(b.get('duration') or 0)
    until = now_ms() + (secs * 1000 if secs else 365 * 86400 * 1000)
    q('update users set timeout_until=? where id=?', until, t['id']); audit('timeout', me['username'], t['username'], f"{secs}s {b.get('reason', '')}", h.ip())
    h.send(200, {'timeout': until})

# A ban is on the account. Staff pick which other accounts on the same network go with it (none by default),
# and only ban the network itself (every account on that IP, new ones too) if they tick that box.
def is_banned(uid, ip=None):
    return bool(one('select 1 from account_bans where user_id=?', uid) or one('select 1 from bans where user_id=?', uid)
                or (ip and one('select 1 from bans where ip=?', ip)))
def account_banned(uid):
    return bool(one('select 1 from account_bans where user_id=?', uid) or one('select 1 from bans where user_id=?', uid))

@route('POST', r'/users/(\d+)/ban')
def ban(h, tid):
    me = staff(h); t = target(h, me, tid); b = h.body(); reason = str(b.get('reason', ''))[:200]
    who = [t]
    for x in b.get('also') or []:
        try: o = target(h, me, int(x))
        except Err: continue   # someone you can't manage (staff above you) is skipped
        if o['id'] not in {w['id'] for w in who}: who.append(o)
    hidden = 0
    for w in who:
        q('insert or replace into account_bans values(?,?,?,?)', w['id'], reason, now_ms(), me['username'])
        q('delete from sessions where user_id=?', w['id']); hidden += ban_strip(w)
        audit('ban', me['username'], w['username'], reason, h.ip())
    if b.get('network'):
        for ip in {t['last_ip'], t['join_ip']} - {None} - owner_ips(): q('insert or replace into bans values(?,?,?,?)', ip, t['id'], reason, now_ms())
        audit('ban_network', me['username'], t['username'], reason, h.ip())
    h.send(200, {'ok': True, 'banned': [w['username'] for w in who], 'hidden_messages': hidden})

# A ban hides everything the person has, and an unban gives it all back exactly as it was:
# messages are marked deleted=2 ("hidden by a ban", not deleted=1), and coins + worn cosmetics are kept in ban_stash.
def ban_strip(t):
    if not one('select 1 from ban_stash where user_id=?', t['id']):   # banned twice: keep the first copy
        q('insert into ban_stash values(?,?,?,?,?,?,?)', t['id'], t['coins'], t['name_color'], t['title'], t['decoration'], t['effect'], now_ms())
    q('update users set coins=0, name_color=null, title=null, decoration=null, effect=null where id=?', t['id'])
    return q('update messages set deleted=2, updated_at=? where user_id=? and deleted=0', now_ms(), t['id']).rowcount
def ban_restore(uid):
    if account_banned(uid): return   # still banned another way
    st = one('select * from ban_stash where user_id=?', uid)
    if st:
        q('update users set coins=coins+?, name_color=?, title=?, decoration=?, effect=? where id=?', st['coins'], st['name_color'], st['title'], st['decoration'], st['effect'], uid)
        q('delete from ban_stash where user_id=?', uid)
    q('update messages set deleted=0, updated_at=? where user_id=? and deleted=2', now_ms(), uid)

# ---- staff: role editor ----
HEX_RE = re.compile(r'^#[0-9a-fA-F]{6}$')
BUILTIN_ROLES = {r[0] for r in ROLES}

def role_fields(b, me):
    name = str(b.get('name', '')).strip()[:32]
    if not name: raise Err(400, 'Give the role a name.')
    color = b.get('color') or None
    if color is not None and not HEX_RE.match(str(color)): raise Err(400, 'Colours look like #8fa8ff.')
    color2 = (b.get('color2') or None) if color else None   # gradient: the name fades into this
    if color2 is not None and not HEX_RE.match(str(color2)): raise Err(400, 'Colours look like #8fa8ff.')
    pos = int(b.get('position') or 1)
    if not 1 <= pos < position(me['id']): raise Err(403, 'Roles have to sit below your own.')
    bits = int(b.get('permissions') or 0) & perms(me['id'])   # you can only hand out what you have
    return name, color, color2, pos, bits

@route('POST', '/admin/roles')
def role_create(h):
    me = staff(h, P_ROLES); name, color, color2, pos, bits = role_fields(h.body(), me)
    cur = q('insert into roles(name,color,color2,position,permissions) values(?,?,?,?,?)', name, color, color2, pos, bits)
    audit('role_create', me['username'], name, f'pos {pos}', h.ip()); h.send(200, dict(one('select * from roles where id=?', cur.lastrowid)))

@route('PATCH', r'/admin/roles/(\d+)')
def role_edit(h, rid):
    me = staff(h, P_ROLES); r = one('select * from roles where id=?', int(rid))
    if not r or r['position'] >= position(me['id']): raise Err(403, "You can't edit that role.")
    name, color, color2, pos, bits = role_fields(h.body(), me)
    if r['position'] == 0: pos = 0   # Member stays the base role
    q('update roles set name=?, color=?, color2=?, position=?, permissions=? where id=?', name, color, color2, pos, bits, r['id'])
    audit('role_edit', me['username'], name, f'pos {pos}', h.ip()); h.send(200, dict(one('select * from roles where id=?', r['id'])))

@route('DELETE', r'/admin/roles/(\d+)')
def role_delete(h, rid):
    me = staff(h, P_ROLES); r = one('select * from roles where id=?', int(rid))
    if not r or r['position'] >= position(me['id']): raise Err(403, "You can't delete that role.")
    if r['id'] in BUILTIN_ROLES: raise Err(400, "Built-in roles can be edited but not deleted.")
    q('delete from user_roles where role_id=?', r['id']); q('delete from roles where id=?', r['id'])
    audit('role_delete', me['username'], r['name'], '', h.ip()); h.send(200, {'ok': True})

# ---- staff: warnings, bans, timeouts, message search ----
@route('POST', r'/users/(\d+)/warn')
def warn(h, tid):
    me = staff(h, P_MODERATE); t = target(h, me, tid); reason = str(h.body().get('reason', '')).strip()[:300]
    if not reason: raise Err(400, 'Say why.')
    q('insert into warnings(user_id,by_id,reason,at) values(?,?,?,?)', t['id'], me['id'], reason, now_ms())
    notify(t['id'], 'warning', 'You received a warning from staff', reason)
    audit('warn', me['username'], t['username'], reason, h.ip())
    h.send(200, {'count': one('select count(*) c from warnings where user_id=?', t['id'])['c']})

@route('GET', '/admin/warnings')
def warnings_list(h):
    staff(h, P_MODERATE); uid = h.qs.get('user')
    rows = q('select w.*, u.username, b.username by_name from warnings w join users u on u.id=w.user_id left join users b on b.id=w.by_id '
             + ('where w.user_id=? ' if uid else '') + 'order by w.id desc limit 200', *([int(uid)] if uid else []))
    h.send(200, {'warnings': [dict(r) for r in rows]})

@route('DELETE', r'/admin/warnings/(\d+)')
def warning_delete(h, wid):
    me = staff(h, P_MODERATE); w = one('select * from warnings where id=?', int(wid))
    if not w: raise Err(404, 'No such warning.')
    t = target(h, me, w['user_id']); q('delete from warnings where id=?', w['id'])
    audit('warn_remove', me['username'], t['username'], w['reason'], h.ip()); h.send(200, {'ok': True})

@route('GET', '/admin/bans')
def bans_list(h):
    me = staff(h); rows = q('select b.*, u.username from bans b left join users u on u.id=b.user_id order by b.at desc')
    hide = owner_ips(); see = sees_ips(me['id'])
    acc = q('select a.user_id, a.reason, a.at, u.username from account_bans a left join users u on u.id=a.user_id order by a.at desc')
    h.send(200, {'bans': [dict(r, ip=r['ip'] if see else None, network=True) for r in rows if r['ip'] not in hide] + [dict(r, ip=None) for r in acc]})

@route('POST', '/admin/unban')
def unban(h):
    me = staff(h); b = h.body(); ip, uid = b.get('ip'), b.get('user_id')
    if uid: who = {int(uid)}; q('delete from bans where user_id=?', int(uid)); q('delete from account_bans where user_id=?', int(uid))
    elif ip: who = {r['user_id'] for r in q('select user_id from bans where ip=?', str(ip)) if r['user_id']}; q('delete from bans where ip=?', str(ip))
    else: raise Err(400, 'Say who to unban.')
    for x in who: ban_restore(x)
    audit('unban', me['username'], str(uid or ip), '', h.ip()); h.send(200, {'ok': True})

@route('DELETE', r'/users/(\d+)/timeout')
def untimeout(h, tid):
    me = staff(h, P_MODERATE); t = target(h, me, tid)
    q('update users set timeout_until=0 where id=?', t['id']); audit('untimeout', me['username'], t['username'], '', h.ip()); h.send(200, {'ok': True})

@route('GET', '/admin/messages')
def search_messages(h):
    staff(h, P_MODERATE); needle = str(h.qs.get('q', '')).strip()[:100]; who = str(h.qs.get('user', '')).strip().lower()
    if not needle and not who: raise Err(400, 'Search for some text or a username.')
    sql = ("select m.id, m.channel, m.body, m.created_at, m.deleted, u.id user_id, u.username from messages m join users u on u.id=m.user_id "
           "where m.channel not like 'dm-%'")
    args = []
    if needle: sql += " and m.body like ? escape '\\'"; args.append('%' + needle.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_') + '%')
    if who: sql += ' and u.username_lc=?'; args.append(who)
    h.send(200, {'messages': [dict(r) for r in q(sql + ' order by m.id desc limit 100', *args)]})

# ---- voice ----
# ---------- typing, pins, reports, blocks ----------
typing = {}   # channel -> {user_id: time}
@route('POST', '/typing')
def post_typing(h):
    u = h.user(); ch = str(h.body().get('channel', '')).lower()
    if can_read(u['id'], ch): typing.setdefault(ch, {})[u['id']] = time.time()
    h.send(200, {'ok': True})

def can_manage_msgs(uid, ch):
    return bool(re.fullmatch(r'dm-(\d+)-(\d+)', ch)) or bool(perms(uid) & (P_MSG | P_MODERATE))

@route('POST', r'/messages/(\d+)/pin')
def pin_message(h, mid):
    u = h.user(); m = own_channel_msg(h, u, mid)
    # pinning needs a role: staff in channels; in DMs any role above Members (plain Members can't pin anywhere)
    if not can_manage_msgs(u['id'], m['channel']) or any_position(u['id']) <= 0: raise Err(403, 'Only people with a role can pin messages.')
    on = 0 if m['pinned'] else 1
    if on and one('select count(*) c from messages where channel=? and pinned=1 and deleted=0', m['channel'])['c'] >= 50: raise Err(400, 'A channel can have 50 pins at most.')
    q('update messages set pinned=?, updated_at=? where id=?', on, now_ms(), m['id'])
    h.send(200, {'pinned': bool(on)})

@route('GET', '/pins')
def get_pins(h):
    u = h.user(); ch = h.qs.get('channel', '').lower()
    if not can_read(u['id'], ch): raise Err(403, "You can't read that conversation.")
    h.send(200, {'messages': [shape(m, u['id']) for m in q('select * from messages where channel=? and pinned=1 and deleted=0 order by id desc', ch)]})

@route('POST', r'/messages/(\d+)/report')
def report_message(h, mid):
    u = h.user(); m = own_channel_msg(h, u, mid)
    reason = str(h.body().get('reason', '')).strip()[:300]
    if not reason: raise Err(400, 'Say what is wrong with it.')
    if too_many(f'report:{u["id"]}', 600, 10): raise Err(429, 'You have sent a lot of reports. Try later.')
    if one("select 1 from reports where by_id=? and message_id=? and status='open'", u['id'], m['id']): raise Err(400, 'You already reported that.')
    q('insert into reports(by_id,user_id,message_id,reason,at) values(?,?,?,?,?)', u['id'], m['user_id'], m['id'], reason, now_ms())
    h.send(200, {'ok': True})

@route('POST', r'/users/(\d+)/report')
def report_user(h, tid):
    u = h.user(); t = one('select id from users where id=?', int(tid))
    if not t or t['id'] == u['id']: raise Err(400, "You can't report that account.")
    reason = str(h.body().get('reason', '')).strip()[:300]
    if not reason: raise Err(400, 'Say what is wrong.')
    if too_many(f'report:{u["id"]}', 600, 10): raise Err(429, 'You have sent a lot of reports. Try later.')
    q('insert into reports(by_id,user_id,reason,at) values(?,?,?,?)', u['id'], t['id'], reason, now_ms())
    h.send(200, {'ok': True})

@route('GET', '/admin/reports')
def list_reports(h):
    u = h.user()
    if not perms(u['id']) & (P_MODERATE | P_BANS): raise Err(403, 'Staff only.')
    st = h.qs.get('status', 'open')
    out = []
    for r in q('select * from reports where status=? order by id desc limit 100', st) if st != 'all' else q('select * from reports order by id desc limit 100'):
        d = dict(r); by = one('select * from users where id=?', r['by_id']); tg = one('select * from users where id=?', r['user_id'])
        d['by'] = public(by) if by else None; d['target'] = public(tg) if tg else None
        if r['message_id']:
            m = one('select * from messages where id=?', r['message_id'])
            d['message'] = {'id': m['id'], 'channel': m['channel'], 'body': m['body'][:500], 'deleted': bool(m['deleted']), 'created_at': m['created_at']} if m else None
        d['target_warnings'] = one('select count(*) c from warnings where user_id=?', r['user_id'])['c']
        d['target_past_reports'] = one('select count(*) c from reports where user_id=? and id!=?', r['user_id'], r['id'])['c']
        hb = one('select username from users where id=?', r['handled_by']) if r['handled_by'] else None
        d['handled_by_name'] = hb['username'] if hb else None
        out.append(d)
    h.send(200, {'reports': out})

@route('POST', r'/admin/reports/(\d+)')
def handle_report(h, rid):
    u = h.user()
    if not perms(u['id']) & (P_MODERATE | P_BANS): raise Err(403, 'Staff only.')
    act = h.body().get('action')
    if act not in ('resolved', 'dismissed', 'open'): raise Err(400, 'Pick resolve or dismiss.')
    r = one('select * from reports where id=?', int(rid))
    if not r: raise Err(404, 'No such report.')
    q('update reports set status=?, handled_by=?, handled_at=? where id=?', act, u['id'], now_ms(), r['id'])
    audit('report_' + act, u['username'], str(r['user_id']), r['reason'][:120], h.ip())
    if act != 'open': notify(r['by_id'], 'system', 'Your report was reviewed', 'Thanks: staff ' + ('took action.' if act == 'resolved' else 'looked at it and closed it.'))
    h.send(200, {'ok': True})

@route('GET', '/blocks')
def list_blocks(h):
    u = h.user()
    h.send(200, {'blocked': [public(x) for x in q('select u.* from blocks b join users u on u.id=b.blocked_id where b.user_id=?', u['id'])]})

@route('POST', r'/users/(\d+)/block')
def block_user(h, tid):
    u = h.user(); t = one('select id from users where id=?', int(tid))
    if not t or t['id'] == u['id']: raise Err(400, "You can't block that account.")
    q('insert or ignore into blocks values(?,?,?)', u['id'], t['id'], now_ms())
    lo, hi = pair(u['id'], t['id']); q('delete from friends where lo=? and hi=?', lo, hi)
    h.send(200, {'blocked': True})

@route('DELETE', r'/users/(\d+)/block')
def unblock_user(h, tid):
    u = h.user(); q('delete from blocks where user_id=? and blocked_id=?', u['id'], int(tid)); h.send(200, {'blocked': False})

# ---------- channel management (P_CHANNELS) ----------
def need_channels(u):
    if not perms(u['id']) & P_CHANNELS: raise Err(403, 'You need the Manage channels permission.')
def chan_fields(b, cur=None):
    cur = dict(cur) if cur else {'kind': 'text', 'category_id': None, 'topic': '', 'post_position': 0, 'read_position': 0, 'slowmode': 0}
    out = dict(cur)
    if 'kind' in b:
        if b['kind'] not in ('text', 'voice', 'announcement'): raise Err(400, 'Kind is text, voice or announcement.')
        out['kind'] = b['kind']
    if 'category_id' in b:
        cid = b['category_id']
        if cid is not None and not one('select 1 from categories where id=?', int(cid)): raise Err(400, 'No such category.')
        out['category_id'] = int(cid) if cid is not None else None
    if 'topic' in b: out['topic'] = str(b['topic'] or '')[:300]
    for k in ('post_position', 'read_position'):
        if k in b: out[k] = max(0, min(100, int(b[k] or 0)))
    if 'slowmode' in b: out['slowmode'] = max(0, min(21600, int(b['slowmode'] or 0)))
    return out
def chan_name(v):
    n = re.sub(r'[^a-z0-9_-]', '', str(v or '').strip().lower().replace(' ', '-'))[:32]
    if len(n) < 2 or n.startswith('dm-'): raise Err(400, 'Channel names are 2-32 letters, numbers, - or _.')
    return n

@route('POST', '/admin/channels')
def create_channel(h):
    u = h.user(); need_channels(u); b = h.body(); n = chan_name(b.get('name'))
    if one('select 1 from channels where name=?', n): raise Err(400, 'A channel already has that name.')
    f = chan_fields(b)
    if f['kind'] == 'announcement': f['post_position'] = max(f['post_position'], 50)
    pos = (one('select max(position) p from channels where category_id is ?', f['category_id'])['p'] or 0) + 1
    q('insert into channels(name,kind,category_id,position,topic,post_position,slowmode,read_position) values(?,?,?,?,?,?,?,?)',
      n, 'text' if f['kind'] == 'announcement' else f['kind'], f['category_id'], pos, f['topic'], f['post_position'], f['slowmode'], f['read_position'])
    audit('channel_create', u['username'], n, f['kind'], h.ip())
    h.send(200, {'name': n})

@route('PATCH', r'/admin/channels/([a-z0-9_-]+)')
def edit_channel(h, name):
    u = h.user(); need_channels(u); b = h.body()
    c = one('select * from channels where name=?', name)
    if not c: raise Err(404, 'No such channel.')
    f = chan_fields(b, c); n = name
    if b.get('name') and chan_name(b['name']) != name:
        n = chan_name(b['name'])
        if one('select 1 from channels where name=?', n): raise Err(400, 'A channel already has that name.')
        for t in ('messages', 'reads'): q(f'update {t} set channel=? where channel=?', n, name)
    q('update channels set name=?, kind=?, category_id=?, topic=?, post_position=?, slowmode=?, read_position=? where name=?',
      n, 'text' if f['kind'] == 'announcement' else f['kind'], f['category_id'], f['topic'], f['post_position'], f['slowmode'], f['read_position'], name)
    audit('channel_edit', u['username'], n, json.dumps({k: f[k] for k in ('topic', 'post_position', 'read_position', 'slowmode')}), h.ip())
    h.send(200, {'name': n})

@route('DELETE', r'/admin/channels/([a-z0-9_-]+)')
def delete_channel(h, name):
    u = h.user(); need_channels(u)
    if not one('select 1 from channels where name=?', name): raise Err(404, 'No such channel.')
    if one('select count(*) c from channels where kind!=?', 'voice')['c'] <= 1 and one('select kind from channels where name=?', name)['kind'] != 'voice': raise Err(400, 'Keep at least one text channel.')
    q('delete from channels where name=?', name); q('update messages set deleted=1, updated_at=? where channel=?', now_ms(), name); q('delete from reads where channel=?', name)
    audit('channel_delete', u['username'], name, '', h.ip())
    h.send(200, {'ok': True})

@route('POST', '/admin/channels/order')
def order_channels(h):
    u = h.user(); need_channels(u); b = h.body()
    for i, c in enumerate(b.get('categories') or []): q('update categories set position=? where id=?', i, int(c))
    for c in b.get('channels') or []:
        q('update channels set category_id=?, position=? where name=?', c.get('category_id'), int(c.get('position', 0)), str(c.get('name')))
    audit('channel_order', u['username'], '', '', h.ip())
    h.send(200, {'ok': True})

@route('POST', r'/admin/channels/([a-z0-9_-]+)/purge')
def purge_channel(h, name):
    u = h.user()
    if not perms(u['id']) & (P_MSG | P_MODERATE): raise Err(403, 'Staff only.')
    b = h.body(); n = max(1, min(500, int(b.get('count') or 50))); who_ = b.get('user_id')
    rows = q('select id from messages where channel=? and deleted=0' + (' and user_id=?' if who_ else '') + ' order by id desc limit ?', *([name, int(who_), n] if who_ else [name, n])).fetchall()
    for r in rows: q('update messages set deleted=1, updated_at=? where id=?', now_ms(), r['id'])
    audit('purge', u['username'], name, f'{len(rows)} messages', h.ip())
    h.send(200, {'deleted': len(rows)})

@route('POST', '/admin/categories')
def create_category(h):
    u = h.user(); need_channels(u); n = str(h.body().get('name', '')).strip()[:32]
    if not n: raise Err(400, 'Name the category.')
    cur = q('insert into categories(name, position) values(?, ?)', n, (one('select max(position) p from categories')['p'] or 0) + 1)
    audit('category_create', u['username'], n, '', h.ip()); h.send(200, {'id': cur.lastrowid})

@route('PATCH', r'/admin/categories/(\d+)')
def edit_category(h, cid):
    u = h.user(); need_channels(u); n = str(h.body().get('name', '')).strip()[:32]
    if not n: raise Err(400, 'Name the category.')
    q('update categories set name=? where id=?', n, int(cid)); h.send(200, {'ok': True})

@route('DELETE', r'/admin/categories/(\d+)')
def delete_category(h, cid):
    u = h.user(); need_channels(u)
    q('update channels set category_id=null where category_id=?', int(cid)); q('delete from categories where id=?', int(cid))
    audit('category_delete', u['username'], cid, '', h.ip()); h.send(200, {'ok': True})

# ---------- admin overview + alt finder ----------
@route('GET', '/admin/stats')
def admin_stats(h):
    u = h.user()
    if not perms(u['id']) & (P_MODERATE | P_BANS | P_ROLES | P_CHANNELS): raise Err(403, 'Staff only.')
    day = 86400000; start = (now_ms() // day - 13) * day
    def per_day(sql):
        counts = {r['d']: r['c'] for r in q(sql, start)}
        return [{'day': time.strftime('%b %d', time.gmtime((start + i * day) / 1000)), 'count': counts.get((start + i * day) // day, 0)} for i in range(14)]
    users_all = q('select * from users').fetchall()
    top = q('select user_id, count(*) c from messages where created_at>? and deleted=0 group by user_id order by c desc limit 5', now_ms() - 7 * day).fetchall()
    h.send(200, {
        'users': len(users_all), 'online': sum(1 for x in users_all if online(x)),
        'messages': one('select count(*) c from messages where deleted=0')['c'],
        'messages_today': one('select count(*) c from messages where created_at>?', now_ms() // day * day)['c'],
        'signups_today': one('select count(*) c from users where created_at>?', now_ms() // day * day)['c'],
        'bans': one('select count(*) c from bans')['c'] + one('select count(*) c from account_bans')['c'], 'reports_open': one("select count(*) c from reports where status='open'")['c'],
        'timeouts': one('select count(*) c from users where timeout_until>?', now_ms())['c'],
        'coins': one('select coalesce(sum(coins),0) c from users')['c'],
        'signups_chart': per_day('select created_at/86400000 d, count(*) c from users where created_at>=? group by d'),
        'messages_chart': per_day('select created_at/86400000 d, count(*) c from messages where created_at>=? group by d'),
        'signins_24h': one("select count(*) c from events where kind='signin' and at>?", now_ms() - day)['c'],
        'failed_24h': one("select count(*) c from events where kind='signin_failed' and at>?", now_ms() - day)['c'],
        'possible_alts': alt_count(), 'raid_mode': setting('raid_mode') == '1', 'gifs_members': setting('gifs_members', '1') == '1', 'word_filter': setting('word_filter', '1') == '1', 'block_links': setting('block_links', '1') == '1',
        'top_chatters': [dict(public(one('select * from users where id=?', r['user_id'])), count=r['c']) for r in top],
    })

def alt_count():
    seen = {}
    hide = owner_ips()
    for x in q('select id, join_ip, last_ip from users'):
        for ip in {x['join_ip'], x['last_ip']} - {None, ''} - hide: seen.setdefault(ip, set()).add(x['id'])
    return len(set().union(*[v for v in seen.values() if len(v) > 1] or [set()]))

@route('POST', '/admin/settings')
def admin_settings(h):
    u = h.user()
    if not perms(u['id']) & P_MODERATE: raise Err(403, 'You need the Moderate permission.')
    b = h.body(); ip = h.ip(); ua = h.headers.get('User-Agent', '')
    for k in ('raid_mode', 'gifs_members', 'word_filter', 'block_links'):
        if k in b:
            v = '1' if b[k] else '0'
            q('insert into settings values(?,?) on conflict(key) do update set value=excluded.value', k, v)
            event(f"{k}_{'on' if v == '1' else 'off'}", u, ip, ua)
    h.send(200, {'raid_mode': setting('raid_mode') == '1', 'gifs_members': setting('gifs_members', '1') == '1', 'word_filter': setting('word_filter', '1') == '1', 'block_links': setting('block_links', '1') == '1'})

ACCOUNT_KINDS = ('signup', 'signin', 'signin_failed', 'signout', 'banned_signin', 'recovered', 'recover_failed')
@route('GET', '/admin/activity')
def admin_activity(h):
    u = h.user()
    if not perms(u['id']) & (P_BANS | P_MODERATE): raise Err(403, 'Staff only.')
    show = ip_shower(sees_ips(u['id']))
    kind = h.qs.get('kind', 'all'); qq = h.qs.get('q', '').strip().lower(); uid = int(h.qs.get('user') or 0)
    rows = []
    if kind in ('all', 'accounts', 'moderation'):
        for e in q('select * from events order by id desc limit 600'):
            acc = e['kind'] in ACCOUNT_KINDS
            if kind == 'accounts' and not acc or kind == 'moderation' and acc: continue
            if uid and e['user_id'] != uid: continue
            rows.append({'at': e['at'], 'kind': e['kind'], 'user_id': e['user_id'], 'username': e['username'], 'ip': show(e['ip']), 'device': e['ua'], 'details': e['details']})
    if kind in ('all', 'moderation'):
        tn = one('select username from users where id=?', uid)['username'] if uid and one('select 1 from users where id=?', uid) else None
        for a in q("select * from audit where action not in ('signin','signup','recover','recovery_new','pin','unpin') order by id desc limit 400"):
            if uid and tn not in (a['actor'], a['target']): continue
            rows.append({'at': a['at'], 'kind': a['action'], 'username': a['actor'], 'target': a['target'], 'ip': show(a['ip']), 'details': a['details'], 'device': ''})
    if qq: rows = [r for r in rows if qq in ' '.join(str(r.get(k) or '') for k in ('username', 'target', 'ip', 'device', 'details', 'kind')).lower()]
    rows.sort(key=lambda r: -r['at'])
    h.send(200, {'events': rows[:300]})

@route('GET', r'/media/([0-9a-f]{32}\.(?:png|jpg|gif|webp))')
def get_media(h, name):
    path = os.path.join(MEDIA, name)
    if not os.path.exists(path): raise Err(404, 'Not found.')
    with open(path, 'rb') as f: raw = f.read()
    h.send_response(200); h.cors(); h.send_header('Content-Type', MIME[name.rsplit('.', 1)[1]]); h.send_header('Content-Length', str(len(raw)))
    h.send_header('Cache-Control', 'public, max-age=31536000, immutable'); h.send_header('X-Content-Type-Options', 'nosniff'); h.end_headers(); h.wfile.write(raw)

@route('POST', '/me/avatar')
def set_avatar(h):
    u = h.user(); b = h.body(6 * 1048576)
    if too_many(f'upload:{u["id"]}', 600, 20): raise Err(429, 'Slow down with uploads.')
    name = save_image(b.get('image'), 4 * 1048576) if b.get('image') else None
    q('update users set avatar=? where id=?', name, u['id'])
    h.send(200, {'user': public(one('select * from users where id=?', u['id']))})

@route('POST', '/me/banner')
def set_banner(h):
    u = h.user(); b = h.body(8 * 1048576)
    if too_many(f'upload:{u["id"]}', 600, 20): raise Err(429, 'Slow down with uploads.')
    if 'color' in b:
        c = b['color']
        if c is not None and not re.fullmatch(r'#[0-9a-fA-F]{6}', str(c)): raise Err(400, 'Colours look like #8fa8ff.')
        q('update users set banner_color=? where id=?', c, u['id'])
    if 'image' in b:
        q('update users set banner=? where id=?', save_image(b['image'], 6 * 1048576) if b['image'] else None, u['id'])
    h.send(200, {'user': public(one('select * from users where id=?', u['id']))})

@route('POST', '/me/card')
def set_card_color(h):
    """The colour of your profile card (null = follow the viewer's theme)."""
    u = h.user(); c = h.body().get('color')
    if c is not None and not re.fullmatch(r'#[0-9a-fA-F]{6}', str(c)): raise Err(400, 'Colours look like #8fa8ff.')
    q('update users set card_color=? where id=?', c, u['id'])
    h.send(200, {'user': public(one('select * from users where id=?', u['id']))})

# ---------- posters for what people watch ----------
# Movies only knows the title. The API looks each title up once on Wikipedia (in the background, so check-ins
# never wait), keeps the answer, and every later check-in for that title carries the poster.
POSTER_BUSY = set()
def poster_key(name, tv): return ('tv:' if tv else 'movie:') + name.lower()
def poster_known(name, tv):
    """(image or None, known). A miss is remembered for 6 hours so a title with no poster isn't looked up every check-in."""
    r = one('select image, at from posters where key=?', poster_key(name, tv))
    if r and (r['image'] or now_ms() - r['at'] < 6 * 3600 * 1000): return (r['image'] or None), True
    return None, False
def poster_lookup(name, tv):
    import urllib.request, urllib.parse
    params = {'action': 'query', 'format': 'json', 'generator': 'search', 'gsrlimit': '1', 'gsrsearch': f'{name} {"television series" if tv else "film"}',
              'prop': 'pageimages', 'piprop': 'thumbnail', 'pithumbsize': '300', 'pilicense': 'any'}
    req = urllib.request.Request('https://en.wikipedia.org/w/api.php?' + urllib.parse.urlencode(params), headers={'User-Agent': 'swift-api/1.0 (profile posters)'})
    with urllib.request.urlopen(req, timeout=8) as r: d = json.loads(r.read())
    pages = list(((d.get('query') or {}).get('pages') or {}).values())
    src = ((pages[0].get('thumbnail') or {}).get('source') or '') if pages else ''
    return src if src.startswith('https://upload.wikimedia.org/') else ''
def poster_fetch(name, tv):
    key = poster_key(name, tv)
    with lock:
        if key in POSTER_BUSY: return
        POSTER_BUSY.add(key)
    def run():
        try: img = poster_lookup(name, tv)
        except Exception: img = ''   # Wikipedia down or refusing: counts as no poster for now
        with lock:
            q('insert or replace into posters(key, image, at) values(?,?,?)', key, img, now_ms())
            POSTER_BUSY.discard(key)
    threading.Thread(target=run, daemon=True).start()

@route('POST', '/me/activity')
def set_activity(h):
    """{activities: [...]} sets everything you're doing (one per kind); the older {kind, name, ...} sets just one; kind null clears."""
    u = h.user(); b = h.body()
    old = ACT.get(u['id']) or {}
    def entry(a):
        kind = a.get('kind')
        if kind not in ACT_KINDS: raise Err(400, 'Activity is listening, playing or watching.')
        name = str(a.get('name') or '').strip()[:80]
        if not name: raise Err(400, 'Say what it is.')
        details = str(a.get('details') or '').strip()[:120]
        o = old.get(kind)
        since = o['since'] if o and o['name'] == name and time.time() - o['at'] < 40 else now_ms()
        img = str(a.get('image') or '')[:500]
        img = img if img.startswith(('https://', 'http://')) else None  # game catalogs can give plain http logos
        if not img and kind == 'watching' and name != 'Movies':
            tv = details.startswith('Season')
            img, known = poster_known(name, tv)
            if not known: poster_fetch(name, tv)
        num = lambda v: max(0, min(86400, float(v))) if isinstance(v, (int, float)) else None
        return {'kind': kind, 'name': name, 'details': details, 'at': time.time(), 'since': since,
                'image': img, 'paused': bool(a.get('paused')), 'position': num(a.get('position')), 'duration': num(a.get('duration')),
                'track_id': tid if (tid := str(a.get('track_id') or '')) and re.fullmatch(r'[A-Za-z0-9_-]{6,20}', tid) else None}
    if isinstance(b.get('activities'), list):
        acts = {}
        for a in b['activities'][:3]:
            if isinstance(a, dict): e = entry(a); acts[e['kind']] = e
    elif b.get('kind') is None: acts = {}
    else: e = entry(b); acts = {e['kind']: e}
    if acts: ACT[u['id']] = acts
    else: ACT.pop(u['id'], None)
    me = one('select * from users where id=?', u['id'])
    h.send(200, {'activity': activity_of(me), 'activities': activities_of(me)})

def retire_homemade_cosmetics():
    for iid, price in RETIRED.items():
        for r in q('select user_id, qty from owned where item_id=?', iid).fetchall():
            q('update users set coins=coins+? where id=?', price * max(1, r['qty'] or 1), r['user_id'])
        q('delete from owned where item_id=?', iid)
    q("update users set decoration=null where decoration is not null and decoration not like 'd:%'")
    q("update users set effect=null where effect is not null and effect not like 'x:%'")

@route('POST', '/me/cosmetics')
def set_cosmetics(h):
    """Discord avatar decorations ('d:<asset hash>') and profile effects ('x:<id>'), free for everyone. null removes."""
    u = h.user(); b = h.body()
    if 'decoration' in b:
        v = b['decoration']
        if v is not None and not (isinstance(v, str) and re.fullmatch(r'd:(a_)?[0-9a-f]{32}', v)): raise Err(400, 'Unknown decoration.')
        q('update users set decoration=? where id=?', v, u['id'])
    if 'effect' in b:
        v = b['effect']
        if v is not None and not (isinstance(v, str) and re.fullmatch(r'x:[0-9]{5,25}', v)): raise Err(400, 'Unknown effect.')
        q('update users set effect=? where id=?', v, u['id'])
    h.send(200, {'user': public(one('select * from users where id=?', u['id']))})

@route('POST', '/me/presence')
def set_presence(h):
    u = h.user(); b = h.body()
    if b.get('idle'): IDLE[u['id']] = time.time()
    else: IDLE.pop(u['id'], None)
    h.send(200, {'idle': u['id'] in IDLE})

@route('POST', '/me/privacy')
def set_privacy(h):
    u = h.user(); b = h.body()
    if 'show_activity' in b:
        q('update users set show_activity=? where id=?', 1 if b['show_activity'] else 0, u['id'])
        if not b['show_activity']: ACT.pop(u['id'], None)
    h.send(200, {'show_activity': bool(one('select show_activity from users where id=?', u['id'])['show_activity'])})

@route('GET', '/me/connections')
def my_connections(h):
    u = h.user(); h.send(200, {'connections': connections_of(u['id']), 'kinds': CONN_KINDS})

HANDLE_RE = re.compile(r'^[A-Za-z0-9_.\-#@ ]{1,40}$')
@route('POST', r'/me/connections/([a-z]+)')
def add_connection(h, kind):
    u = h.user()
    if kind not in CONN_KINDS or kind == 'roblox': raise Err(400, 'Roblox is linked with a code. Pick another service.' if kind == 'roblox' else 'Unknown service.')
    handle = str(h.body().get('handle', '')).strip().lstrip('@')
    if not HANDLE_RE.match(handle): raise Err(400, 'Usernames are up to 40 letters, numbers, _ . - or #.')
    q('insert into connections(user_id,kind,handle,verified,at) values(?,?,?,0,?) on conflict(user_id,kind) do update set handle=excluded.handle, verified=0, at=excluded.at', u['id'], kind, handle, now_ms())
    h.send(200, {'connections': connections_of(u['id'])})

@route('DELETE', r'/me/connections/([a-z]+)')
def remove_connection(h, kind):
    u = h.user(); q('delete from connections where user_id=? and kind=?', u['id'], kind); h.send(200, {'connections': connections_of(u['id'])})

RBX_CODES = {}   # user_id -> code
@route('POST', '/me/connections/roblox/code')
def roblox_code(h):
    u = h.user()
    words = ['apple', 'river', 'cloud', 'tiger', 'maple', 'comet', 'pixel', 'stone', 'ember', 'frost', 'lemon', 'orbit', 'swift', 'cedar', 'delta', 'lotus']
    RBX_CODES[u['id']] = RBX_CODES.get(u['id']) or 'swift ' + ' '.join(secrets.choice(words) for _ in range(5))
    h.send(200, {'code': RBX_CODES[u['id']]})

@route('POST', '/me/connections/roblox/verify')
def roblox_verify(h):
    u = h.user(); name = str(h.body().get('username', '')).strip()
    if not re.fullmatch(r'[A-Za-z0-9_]{3,20}', name): raise Err(400, 'Type your Roblox username.')
    code = RBX_CODES.get(u['id'])
    if not code: raise Err(400, 'Get a code first.')
    if too_many(f'rbxv:{u["id"]}', 300, 10): raise Err(429, 'Too many tries. Wait a few minutes.')
    import urllib.request
    def fetch(url, data=None):
        req = urllib.request.Request(url, data=json.dumps(data).encode() if data else None, headers={'Content-Type': 'application/json', 'User-Agent': 'swift-api'})
        with urllib.request.urlopen(req, timeout=8) as r: return json.loads(r.read())
    try:
        found = fetch('https://users.roblox.com/v1/usernames/users', {'usernames': [name], 'excludeBannedUsers': True}).get('data') or []
        if not found: raise Err(404, 'No Roblox account has that username.')
        rid = found[0]['id']; info = fetch(f'https://users.roblox.com/v1/users/{rid}')
    except Err: raise
    except Exception: raise Err(502, "Couldn't reach Roblox. Try again in a minute.")
    if code.lower() not in (info.get('description') or '').lower(): raise Err(400, "The code isn't in your Roblox About yet. Save it there, then try again.")
    q('insert into connections(user_id,kind,handle,verified,ext_id,at) values(?,?,?,1,?,?) on conflict(user_id,kind) do update set handle=excluded.handle, verified=1, ext_id=excluded.ext_id, at=excluded.at',
      u['id'], 'roblox', info.get('name') or name, str(rid), now_ms())
    RBX_CODES.pop(u['id'], None)
    h.send(200, {'connections': connections_of(u['id'])})

@route('GET', '/admin/suspects')
def admin_suspects(h):
    u = h.user()
    if not perms(u['id']) & P_BANS: raise Err(403, 'You need the Ban permission.')
    groups = {}; hide = owner_ips(); see = sees_ips(u['id'])
    for x in q('select * from users'):
        for ip in {x['join_ip'], x['last_ip']} - {None, ''} - hide: groups.setdefault(ip, {})[x['id']] = x
    out = []
    for ip, us in groups.items():
        if len(us) < 2: continue
        banned = bool(one('select 1 from bans where ip=?', ip))
        out.append({'ip': ip if see else None, 'banned': banned, 'accounts': [dict(public(x), banned_ip=banned, last_seen=x['last_seen'], same_last=x['last_ip'] == ip) for x in sorted(us.values(), key=lambda x: x['created_at'])]})
    out.sort(key=lambda g: -len(g['accounts']))
    h.send(200, {'groups': out[:100]})

@route('GET', '/voice/events')
def voice_events(h):
    t = h.qs.get('session', '') or h.headers.get('X-Swift-Session', '')
    with lock: u = one('select u.* from sessions s join users u on u.id=s.user_id where s.token=?', t)
    if not u: raise Err(401, 'Sign in first.')
    h.send_response(200); h.cors(); h.send_header('Content-Type', 'text/event-stream'); h.send_header('Cache-Control', 'no-store'); h.send_header('X-Accel-Buffering', 'no'); h.end_headers()
    h.close_connection = True
    streams.setdefault(u['id'], []).append(h)
    with lock: push(u['id'], 'state', voice_state(u['id']))
    try:
        while h in streams.get(u['id'], []):
            time.sleep(20); h.wfile.write(b': ping\n\n'); h.wfile.flush()
    except Exception: pass
    finally:
        if h in streams.get(u['id'], []): streams[u['id']].remove(h)
        if not streams.get(u['id']):
            with lock: leave_voice(u['id']); broadcast_voice()

@route('POST', '/voice/join')
def voice_join(h):
    u = h.user(); b = h.body(); ch = str(b.get('channel', '')).lower(); pair = dm_pair(ch)
    if pair:
        if u['id'] not in pair: raise Err(404, 'No such call.')
        f = one('select status from friends where lo=? and hi=?', *pair)
        if not f or f['status'] != 'accepted': raise Err(403, 'You can only call friends.')
        if one('select 1 from blocks where (user_id=? and blocked_id=?) or (user_id=? and blocked_id=?)', pair[0], pair[1], pair[1], pair[0]): raise Err(403, "You can't call this person.")
    else:
        c = one('select * from channels where name=?', ch)
        if not c or c['kind'] != 'voice': raise Err(404, "That isn't a voice channel.")
    leave_voice(u['id']); people = calls.setdefault(ch, {})
    if len(people) >= (2 if pair else 8): raise Err(409, 'This call is full.' if pair else 'Voice rooms hold 8 people.')
    if pair:
        meta = call_meta.get(ch)
        if not people or not meta: call_meta[ch] = meta = {'started': now_ms(), 'caller': u['id'], 'declined': set(), 'answered': False}; call_note(ch, meta)
        elif u['id'] != meta['caller'] and not meta['answered']: meta['answered'] = True; meta['answered_at'] = now_ms(); call_note(ch, meta)
        meta['declined'].discard(u['id'])
    peers = [{'id': uid, 'client': p['client']} for uid, p in people.items()]
    people[u['id']] = {'client': str(b.get('client', ''))[:40], 'muted': bool(b.get('muted')), 'deafened': bool(b.get('deafened'))}
    broadcast_voice()
    h.send(200, {'ok': True, 'peers': peers, 'ice': [{'urls': ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478']}]})

@route('POST', '/voice/decline')
def voice_decline(h):
    u = h.user(); ch = str(h.body().get('channel', '')).lower(); pair = dm_pair(ch)
    if not pair or u['id'] not in pair: raise Err(404, 'No such call.')
    meta = call_meta.get(ch)
    if meta and not meta['answered']: meta['declined'].add(u['id']); broadcast_voice()
    h.send(200, {'ok': True})

@route('POST', '/voice/leave')
def voice_leave(h): u = h.user(); leave_voice(u['id']); broadcast_voice(); h.send(200, {'ok': True})

@route('POST', '/voice/state')
def voice_set(h):
    u = h.user(); b = h.body()
    for people in calls.values():
        if u['id'] in people: people[u['id']].update(muted=bool(b.get('muted')), deafened=bool(b.get('deafened')))
    broadcast_voice(); h.send(200, {'ok': True})

@route('POST', '/voice/signal')
def voice_signal(h):
    u = h.user(); b = h.body(); to = int(b.get('to') or 0)
    if not any(u['id'] in p and to in p for p in calls.values()): raise Err(409, 'They are not in your call.')
    data = b.get('data')
    if not isinstance(data, dict) or len(json.dumps(data)) > 20000: raise Err(400, 'Bad signal.')
    me_client = next(p[u['id']]['client'] for p in calls.values() if u['id'] in p)
    push(to, 'signal', {'from': u['id'], 'client': me_client, 'data': data}); h.send(200, {'ok': True})

# ---------- shell ----------
if __name__ == '__main__' and len(sys.argv) > 1 and sys.argv[1] == 'role':
    name, role = sys.argv[2], sys.argv[3]; remove = len(sys.argv) > 4 and sys.argv[4] == 'remove'
    u = one('select * from users where username_lc=?', name.lower()); r = one('select * from roles where lower(name)=?', role.lower())
    if not u or not r: sys.exit('No such user or role.')
    q('delete from user_roles where user_id=? and role_id=?' if remove else 'insert or ignore into user_roles values(?,?)', u['id'], r['id'])
    print(('Removed ' if remove else 'Gave ') + r['name'] + (' from ' if remove else ' to ') + u['username']); sys.exit(0)

if __name__ == '__main__':
    class Server(ThreadingHTTPServer):
        request_queue_size = 128  # the default of 5 drops requests when several people are polling chat at once
    retire_homemade_cosmetics()
    srv = Server(('127.0.0.1', PORT), H); srv.daemon_threads = True
    print(f'swift API on 127.0.0.1:{PORT}'); srv.serve_forever()
