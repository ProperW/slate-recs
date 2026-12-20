/**
 * Streaming platform definitions with high-resolution crisp SVG app-icon brand logos
 * and iOS Universal Links (opening the native iOS streaming apps automatically).
 */

export const PLATFORMS = {
  netflix: {
    id: 'netflix',
    name: 'Netflix',
    includedLabel: 'Included with Netflix',
    cta: 'Open App',
    searchUrl: (title) => `https://www.netflix.com/search?q=${encodeURIComponent(title)}`,
    logoSvg: `
      <svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <rect width="64" height="64" rx="14" fill="#111111"/>
        <path d="M19 13h8.5v38H19V13z" fill="#B1060F"/>
        <path d="M36.5 13H45v38h-8.5V13z" fill="#B1060F"/>
        <path d="M19 13h8.8l17.2 38h-8.8L19 13z" fill="#E50914"/>
      </svg>`
  },
  max: {
    id: 'max',
    name: 'Max',
    includedLabel: 'Included with Max',
    cta: 'Open App',
    searchUrl: (title) => `https://play.max.com/search?q=${encodeURIComponent(title)}`,
    logoSvg: `
      <svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <defs>
          <linearGradient id="maxBg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#06227B"/>
            <stop offset="100%" stop-color="#020E36"/>
          </linearGradient>
        </defs>
        <rect width="64" height="64" rx="14" fill="url(#maxBg)"/>
        <text x="32" y="39" text-anchor="middle" fill="#FFFFFF" font-family="-apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif" font-weight="800" font-size="22" letter-spacing="-0.8">max</text>
      </svg>`
  },
  apple_tv_plus: {
    id: 'apple_tv_plus',
    name: 'Apple TV+',
    includedLabel: 'Included with Apple TV+',
    cta: 'Open App',
    searchUrl: (title) => `https://tv.apple.com/search?term=${encodeURIComponent(title)}`,
    logoSvg: `
      <svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <defs>
          <linearGradient id="atvBg" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#2C2D31"/>
            <stop offset="100%" stop-color="#0B0B0D"/>
          </linearGradient>
        </defs>
        <rect width="64" height="64" rx="14" fill="url(#atvBg)"/>
        <path d="M24.2 27.6c-1.1 0-2.5.7-3.3 1.7-.7.9-1.3 2.3-1.1 3.7 1.3.1 2.7-.6 3.5-1.6.7-.9 1.2-2.3.9-3.8zm1.9 4.2c-1.8-.1-3.4 1-4.3 1-.9 0-2.2-1-3.7-.9-1.9 0-3.6 1.1-4.6 2.8-2 3.4-.5 8.5 1.4 11.2.9 1.3 2 2.9 3.5 2.8 1.4-.1 1.9-.9 3.6-.9 1.7 0 2.1.9 3.6.9 1.5 0 2.5-1.3 3.4-2.7 1.1-1.6 1.5-3.1 1.5-3.2-.1-.1-2.9-1.1-2.9-4.4 0-2.8 2.3-4.1 2.4-4.2-1.3-1.9-3.3-2.3-3.9-2.4z" fill="#FFFFFF" transform="translate(-1,-2) scale(0.95)"/>
        <text x="41.5" y="40.5" text-anchor="middle" fill="#FFFFFF" font-family="-apple-system, BlinkMacSystemFont, sans-serif" font-weight="700" font-size="18.5" letter-spacing="-0.6">tv+</text>
      </svg>`
  },
  apple_tv: {
    id: 'apple_tv',
    name: 'Apple TV',
    includedLabel: 'Rent or Buy on Apple TV',
    cta: 'Open App',
    searchUrl: (title) => `https://tv.apple.com/search?term=${encodeURIComponent(title)}`,
    logoSvg: `
      <svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <defs>
          <linearGradient id="atvStoreBg" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#2B2C30"/>
            <stop offset="100%" stop-color="#111114"/>
          </linearGradient>
        </defs>
        <rect width="64" height="64" rx="14" fill="url(#atvStoreBg)"/>
        <path d="M24.2 27.6c-1.1 0-2.5.7-3.3 1.7-.7.9-1.3 2.3-1.1 3.7 1.3.1 2.7-.6 3.5-1.6.7-.9 1.2-2.3.9-3.8zm1.9 4.2c-1.8-.1-3.4 1-4.3 1-.9 0-2.2-1-3.7-.9-1.9 0-3.6 1.1-4.6 2.8-2 3.4-.5 8.5 1.4 11.2.9 1.3 2 2.9 3.5 2.8 1.4-.1 1.9-.9 3.6-.9 1.7 0 2.1.9 3.6.9 1.5 0 2.5-1.3 3.4-2.7 1.1-1.6 1.5-3.1 1.5-3.2-.1-.1-2.9-1.1-2.9-4.4 0-2.8 2.3-4.1 2.4-4.2-1.3-1.9-3.3-2.3-3.9-2.4z" fill="#FFFFFF" transform="translate(2,-2) scale(0.95)"/>
        <text x="42" y="40.5" text-anchor="middle" fill="#FFFFFF" font-family="-apple-system, BlinkMacSystemFont, sans-serif" font-weight="700" font-size="19.5" letter-spacing="-0.6">tv</text>
      </svg>`
  },
  prime: {
    id: 'prime',
    name: 'Prime Video',
    includedLabel: 'Included with Prime',
    cta: 'Open App',
    searchUrl: (title) => `https://www.primevideo.com/search/ref=atv_nb_sr?phrase=${encodeURIComponent(title)}`,
    logoSvg: `
      <svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <defs>
          <linearGradient id="primeBg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#00A8E1"/>
            <stop offset="100%" stop-color="#0564A8"/>
          </linearGradient>
        </defs>
        <rect width="64" height="64" rx="14" fill="url(#primeBg)"/>
        <text x="32" y="34" text-anchor="middle" fill="#FFFFFF" font-family="-apple-system, BlinkMacSystemFont, sans-serif" font-weight="800" font-size="16" letter-spacing="-0.4">prime</text>
        <path d="M16 42.5c8.5 5.2 22.5 5.2 31.5.2" fill="none" stroke="#FFFFFF" stroke-width="2.8" stroke-linecap="round"/>
        <path d="M44.5 39.8l4.5 1.8-2.2 4.3" fill="none" stroke="#FFFFFF" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>`
  },
  hulu: {
    id: 'hulu',
    name: 'Hulu',
    includedLabel: 'Included with Hulu',
    cta: 'Open App',
    searchUrl: (title) => `https://www.hulu.com/search?q=${encodeURIComponent(title)}`,
    logoSvg: `
      <svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <rect width="64" height="64" rx="14" fill="#0E1512"/>
        <text x="32" y="40" text-anchor="middle" fill="#1CE783" font-family="-apple-system, BlinkMacSystemFont, sans-serif" font-weight="900" font-size="22" letter-spacing="-0.8">hulu</text>
      </svg>`
  },
  disney_plus: {
    id: 'disney_plus',
    name: 'Disney+',
    includedLabel: 'Included with Disney+',
    cta: 'Open App',
    searchUrl: (title) => `https://www.disneyplus.com/search?q=${encodeURIComponent(title)}`,
    logoSvg: `
      <svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <defs>
          <linearGradient id="dpBg" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#062958"/>
            <stop offset="100%" stop-color="#0B6D87"/>
          </linearGradient>
        </defs>
        <rect width="64" height="64" rx="14" fill="url(#dpBg)"/>
        <path d="M15 26c6-9 26-10 34-1" fill="none" stroke="#66E2F5" stroke-width="2.2" stroke-linecap="round"/>
        <text x="32" y="42" text-anchor="middle" fill="#FFFFFF" font-family="Georgia, 'Times New Roman', serif" font-style="italic" font-weight="700" font-size="16">Disney+</text>
      </svg>`
  },
  peacock: {
    id: 'peacock',
    name: 'Peacock',
    includedLabel: 'Included with Peacock',
    cta: 'Open App',
    searchUrl: (title) => `https://www.peacocktv.com/watch/search?q=${encodeURIComponent(title)}`,
    logoSvg: `
      <svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <rect width="64" height="64" rx="14" fill="#0F1014"/>
        <circle cx="24" cy="21" r="3.4" fill="#F2C94C"/>
        <circle cx="32" cy="18" r="3.4" fill="#F2994A"/>
        <circle cx="40" cy="21" r="3.4" fill="#EB5757"/>
        <circle cx="21" cy="29" r="3.4" fill="#27AE60"/>
        <circle cx="43" cy="29" r="3.4" fill="#9B51E0"/>
        <circle cx="32" cy="27" r="3.4" fill="#2F80ED"/>
        <text x="32" y="48" text-anchor="middle" fill="#FFFFFF" font-family="-apple-system, BlinkMacSystemFont, sans-serif" font-weight="700" font-size="11.5" letter-spacing="0.3">peacock</text>
      </svg>`
  },
  paramount_plus: {
    id: 'paramount_plus',
    name: 'Paramount+',
    includedLabel: 'Included with Paramount+',
    cta: 'Open App',
    searchUrl: (title) => `https://www.paramountplus.com/search/?q=${encodeURIComponent(title)}`,
    logoSvg: `
      <svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <defs>
          <linearGradient id="pplusBg" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#0064FF"/>
            <stop offset="100%" stop-color="#0035B0"/>
          </linearGradient>
        </defs>
        <rect width="64" height="64" rx="14" fill="url(#pplusBg)"/>
        <path d="M16 44L32 22l16 22H16z" fill="#FFFFFF" opacity="0.95"/>
        <path d="M26 44l6-9 6 9H26z" fill="#004AD6"/>
        <circle cx="32" cy="14" r="1.6" fill="#FFFFFF"/>
        <circle cx="23" cy="17" r="1.5" fill="#FFFFFF"/>
        <circle cx="41" cy="17" r="1.5" fill="#FFFFFF"/>
        <circle cx="17" cy="24" r="1.5" fill="#FFFFFF"/>
        <circle cx="47" cy="24" r="1.5" fill="#FFFFFF"/>
        <text x="51" y="21" text-anchor="middle" fill="#FFFFFF" font-family="-apple-system, sans-serif" font-weight="800" font-size="13">+</text>
      </svg>`
  },
  tubi: {
    id: 'tubi',
    name: 'Tubi',
    includedLabel: 'Free on Tubi',
    cta: 'Open App',
    searchUrl: (title) => `https://tubitv.com/search/${encodeURIComponent(title)}`,
    logoSvg: `
      <svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <rect width="64" height="64" rx="14" fill="#2A0F56"/>
        <text x="32" y="40" text-anchor="middle" fill="#D2FF1F" font-family="-apple-system, BlinkMacSystemFont, sans-serif" font-weight="900" font-size="22" letter-spacing="-0.6">tubi</text>
      </svg>`
  },
  youtube: {
    id: 'youtube',
    name: 'YouTube Movies',
    includedLabel: 'Rent or Buy on YouTube',
    cta: 'Open App',
    searchUrl: (title) => `https://www.youtube.com/results?search_query=${encodeURIComponent(title + ' movie')}`,
    logoSvg: `
      <svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <rect width="64" height="64" rx="14" fill="#181818"/>
        <rect x="11" y="18" width="42" height="28" rx="8" fill="#FF0000"/>
        <polygon points="28,25 41,32 28,39" fill="#FFFFFF"/>
      </svg>`
  }
};

/**
 * Resolves the best iOS Universal Link for an item on a given platform.
 * Uses verified exact title URLs whenever available so iOS opens directly into the app page.
 */
export function getPlatformUrl(platformId, item) {
  if (item.links && item.links[platformId]) {
    return item.links[platformId];
  }
  if (platformId === 'apple_tv' && item.links?.apple_tv_plus) {
    return item.links.apple_tv_plus;
  }
  if (platformId === 'apple_tv_plus' && item.links?.apple_tv) {
    return item.links.apple_tv;
  }
  const def = PLATFORMS[platformId];
  return def ? def.searchUrl(item.title) : `https://www.justwatch.com/us/search?q=${encodeURIComponent(item.title)}`;
}

export const SUBSCRIPTION_PLATFORM_IDS = [
  'netflix',
  'max',
  'apple_tv_plus',
  'prime',
  'hulu',
  'disney_plus',
  'peacock',
  'paramount_plus',
  'tubi'
];

export function getEffectiveSubscriptions(item, disabledPlatforms = []) {
  const disabled = disabledPlatforms instanceof Set ? disabledPlatforms : new Set(disabledPlatforms || []);
  return (item?.subscriptions || []).filter((pid) => PLATFORMS[pid] && !disabled.has(pid));
}

export function formatWatchPill(item, disabledPlatforms = []) {
  const activeSubs = getEffectiveSubscriptions(item, disabledPlatforms);
  if (activeSubs.length > 0) {
    const first = PLATFORMS[activeSubs[0]];
    const extra = activeSubs.length > 1 ? ` +${activeSubs.length - 1}` : '';
    return {
      isFree: true,
      label: `${first ? first.name : 'Included'}${extra}`
    };
  }
  if (item.rentPrice) {
    return {
      isFree: false,
      label: `Rent $${Number(item.rentPrice).toFixed(2)}`
    };
  }
  if (item.buyPrice) {
    return {
      isFree: false,
      label: `Buy $${Number(item.buyPrice).toFixed(2)}`
    };
  }
  return { isFree: false, label: 'Where to watch' };
}
