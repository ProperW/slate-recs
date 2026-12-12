/**
 * Live no-key US rental/purchase pricing & Apple TV direct link enrichment.
 * Uses Apple's official JSONP lookup endpoint so it works directly inside iOS Safari PWA
 * with zero CORS errors and zero API keys required.
 */

const priceCache = new Map();
let jsonpCounter = 0;

function jsonp(url, timeoutMs = 4500) {
  return new Promise((resolve, reject) => {
    const cbName = `__slateItunesCb_${Date.now()}_${++jsonpCounter}`;
    const script = document.createElement('script');
    let settled = false;

    const cleanup = () => {
      if (script.parentNode) script.parentNode.removeChild(script);
      try { delete window[cbName]; } catch { window[cbName] = undefined; }
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('timeout'));
    }, timeoutMs);

    window[cbName] = (data) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve(data);
    };

    script.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      reject(new Error('network'));
    };

    const sep = url.includes('?') ? '&' : '?';
    script.src = `${url}${sep}callback=${cbName}`;
    document.head.appendChild(script);
  });
}

/**
 * Fetches live US Apple TV rent/buy prices and direct trackViewUrl for an item with an iTunes ID.
 * Returns null gracefully if unavailable or offline.
 */
export async function fetchLiveApplePricing(item) {
  const itunesId = item?.ids?.itunes;
  if (!itunesId) return null;

  if (priceCache.has(itunesId)) {
    return priceCache.get(itunesId);
  }

  try {
    const data = await jsonp(`https://itunes.apple.com/lookup?id=${encodeURIComponent(itunesId)}&country=US`);
    const hit = data?.results?.find((r) => r.kind === 'feature-movie' || r.trackId);
    if (!hit) return null;

    const result = {
      rentPrice: hit.trackHdRentalPrice ?? hit.trackRentalPrice ?? item.rentPrice ?? null,
      buyPrice: hit.trackHdPrice ?? hit.trackPrice ?? item.buyPrice ?? null,
      appleUrl: hit.trackViewUrl || item.links?.apple_tv || null,
      live: true
    };
    priceCache.set(itunesId, result);
    return result;
  } catch {
    return null;
  }
}
