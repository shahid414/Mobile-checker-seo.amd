// api/pagespeed.js — Vercel serverless function
// Google PageSpeed Insights (Lighthouse) proxy.
// API key SERVER par rehti hai: Vercel environment variable PSI_API_KEY.
// Key kabhi page ke code mein nahi jati, is liye koi chura nahi sakta.
// Agar env var set na ho to baghair key ke try hota hai (choti quota),
// aur frontend apna fallback result dikha deta hai.

const KEEP_AUDITS = [
  'final-screenshot',
  'largest-contentful-paint',
  'interaction-to-next-paint',
  'total-blocking-time',
  'cumulative-layout-shift',
  'viewport',
  'tap-targets',
  'font-size',
];

function isPublicUrl(u) {
  if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:')) return false;
  const host = u.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host === '::1' || host === '[::1]') return false;
  if (/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.|0\.0\.0\.0|169\.254\.)/.test(host)) return false;
  return true;
}

module.exports = async (req, res) => {
  const raw = (req.query && req.query.url) || '';
  let target;
  try {
    target = new URL(raw);
  } catch (e) {
    return res.status(400).json({ error: 'Valid URL dein, maslan https://example.com' });
  }
  if (!isPublicUrl(target)) {
    return res.status(400).json({ error: 'Sirf public website ka URL test ho sakta hai.' });
  }

  const cats = String((req.query && req.query.categories) || 'performance')
    .split(',')
    .filter((c) => ['performance', 'accessibility', 'best-practices', 'seo'].includes(c));
  if (!cats.length) cats.push('performance');

  const api = new URL('https://www.googleapis.com/pagespeedonline/v5/runPagespeed');
  api.searchParams.set('url', target.toString());
  api.searchParams.set('strategy', 'mobile');
  cats.forEach((c) => api.searchParams.append('category', c));
  const psiKey = (process.env.PAGESPEED_API_KEY || process.env.PSI_API_KEY || '').trim();
  if (psiKey) api.searchParams.set('key', psiKey);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 55000);
  try {
    const r = await fetch(api.toString(), { signal: ctrl.signal });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = (data.error && data.error.message) || 'PageSpeed test failed';
      return res.status(r.status === 429 ? 429 : 502).json({ error: msg, keyUsed: Boolean(psiKey), keyLength: psiKey.length, vercelEnv: process.env.VERCEL_ENV, targetEnv: process.env.VERCEL_TARGET_ENV, project: process.env.VERCEL_PROJECT_NAME });
    }
    const lr = data.lighthouseResult || {};
    const audits = {};
    const all = lr.audits || {};
    for (const id of KEEP_AUDITS) {
      if (all[id]) audits[id] = all[id];
    }
    // Speed page ke "top opportunities" ke liye opportunity audits bhi rakho,
    // lekin un ka bhari details hata kar sirf title/display/score bhejo.
    for (const id of Object.keys(all)) {
      const a = all[id];
      if (a && a.details && a.details.type === 'opportunity' && typeof a.score === 'number' && a.score < 1 && a.displayValue) {
        audits[id] = { title: a.title, displayValue: a.displayValue, score: a.score, details: { type: 'opportunity' } };
      }
    }
    return res.status(200).json({
      lighthouseResult: {
        finalUrl: lr.finalUrl || target.toString(),
        categories: lr.categories || {},
        audits,
      },
      keyUsed: Boolean(psiKey),
    });
  } catch (e) {
    return res.status(502).json({ error: 'Lighthouse test abhi nahi chal saka — thodi der baad try karein.' });
  } finally {
    clearTimeout(timer);
  }
};
