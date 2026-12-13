// swift+ settings. Edit this file to wire the AI to a provider.
//
// The AI view talks straight to an OpenAI-compatible chat API (POST {baseUrl}/chat/completions,
// streamed). Put the key here, or leave it empty and the AI page will ask for one and keep it
// in this browser's localStorage instead.
//
// Anything in a static page's JavaScript is readable by whoever opens it, so use a key that is
// limited or cheap to rotate.
window.SWIFT_CONFIG = {
  ai: {
    // through the swift API, so the AI works on every link (Cloudflare Pages copies have no server of their own)
    baseUrl: `${location.protocol === 'http:' ? 'http' : 'https'}://api.nicherealty.org/api/ai`,
    model: 'gpt-oss-20b',
    models: ['gpt-oss-20b', 'gpt-4o', 'claude-sonnet-5'],
    system: 'You are the assistant built into swift+. Be direct and concise. Use markdown for code.',
  },
  // The swift server: swift accounts, chat, friends, voice, coins, shop, streaks, roles, admin, swift+ and
  // live config (ads, Discord). Served over https; a page opened over plain http (local testing) uses http.
  chat: { base: `${location.protocol === 'http:' ? 'http' : 'https'}://api.nicherealty.org/api` },
  api: { base: `${location.protocol === 'http:' ? 'http' : 'https'}://api.nicherealty.org/api` },


  // Where the Games page gets its list and game files (with failover hosts).
  games: {
    base: 'https://bikesense.org',
    bases: ['https://bikesense.org', 'https://wisp.chillz0ne.dev'],
  },

  // Where the Movies page loads from (proxied via Scramjet).
  movies: {
    url: 'https://shuttletv.pk/',
  },

  // swift+ pricing page. These are the live ChillZone+ prices and Stripe checkout links: US$4.99 a
  // month, or US$20 once for permanent access. Edit the amounts and links together if Stripe changes.
  plus: {
    currency: '$',
    note: 'Secure checkout processed by Stripe. Prices are in USD; your bank may apply exchange-rate fees.',
    plans: [
      {
        id: 'monthly',
        name: 'Monthly swift+',
        blurb: 'Billed monthly. Cancel anytime.',
        price: { amount: 4.99, period: 'month', note: 'Renews every month until cancelled.' },
        cta: 'Get Monthly Plan',
        stripe: 'https://buy.stripe.com/8x2bIU5oteJp0M023s5AQ01',
        features: [
          'No ads across swift+',
          'Unlimited AI assistant',
          'Profile custom tags & styling',
          'All swift+ perks while subscribed',
        ],
      },
      {
        id: 'permanent',
        name: 'Permanent swift+',
        blurb: 'Pay once. Never pay monthly again.',
        price: { amount: 20, period: 'one-time', note: 'One payment, yours forever.' },
        cta: 'Get Permanent Access',
        stripe: 'https://buy.stripe.com/3cI4gsdUZ44LfGU7nM5AQ02',
        featured: true,
        badge: 'Best Value · Permanent',
        features: [
          'No monthly fees ever',
          'Permanent no ads',
          'Permanent unlimited AI access',
          'Permanent VIP badge & custom styles',
          'All future swift+ perks included',
        ],
      },
    ],
  },

  // The wisp relay the browser (Scramjet) tunnels through: zodiac's. The trailing slash matters (/wisp/).
  // People can set their own in Settings > Browsing.
  wisp: 'wss://bikesense.org/wisp/',
  wispFallbacks: ['wss://bikesense.org/'],

  // Our Roblox hosts: engine, sign-in, jar bridge and API on one origin (same /_rbx/ping, /_jar,
  // /_rbx/signin, /_rbx/app/ endpoints). The first host that answers /_rbx/ping is used and
  // remembered, because the Roblox sign-in is stored per host.
  rbx: {
    appPath: '/_rbx/app/',   // the host's own page for a signed-in visitor
    hosts: [
      'https://api.spf50krem.com',
      'https://api.tuplantaforma.com',
      'https://api.fotograflar.com',
      'https://api.shor.ch',
      'https://api.tenspot.net',
      'https://api.rymconstrucciones.cl',
      'https://api.jurematoz.com',
      'https://api.whatastupididea.com',
      'https://api.alcrb.ru',
      'https://api.shredstreet.com',
      'https://api.garnier-audebourg.org',
      'https://api.fysiomotion.se',
      'https://api.sexualidadesrosario.com.ar',
      'https://api.vaizer.cl',
    ],
  },
};
