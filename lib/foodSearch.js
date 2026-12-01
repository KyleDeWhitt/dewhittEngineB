// Food search for the Fit food log.
//
// Primary: USDA FoodData Central (public domain, 1,000 requests/hour per key). Set
// FDC_API_KEY on the server (free at https://fdc.nal.usda.gov/api-key-signup).
// Plain foods (Foundation + SR Legacy) are listed first, then branded products.
//
// Backup: Open Food Facts, used when no key is set, USDA fails, or USDA finds nothing.
// It allows only 10 searches/minute per server IP, so it is a fallback, not the main source.
//
// Every result is per 100 g so the numbers line up with the "100 g" serving the form fills in.

const FDC_URL = 'https://api.nal.usda.gov/fdc/v1/foods/search';
const OFF_URL = 'https://world.openfoodfacts.org/cgi/search.pl';
const USER_AGENT = 'DeWhittFit/1.0 (https://dewhittdesigns.com/fit)';
const TIMEOUT_MS = 6000;
const MAX_RESULTS = 12;
const KJ_PER_KCAL = 4.184;

// Repeat searches ("chicken breast", "banana") are common, so cache them to stay well
// inside the rate limits and answer faster.
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX = 500;
const cache = new Map();

const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;

function cacheGet(key) {
    const hit = cache.get(key);
    if (!hit) return null;
    if (Date.now() - hit.at > CACHE_TTL_MS) { cache.delete(key); return null; }
    return hit.value;
}

function cacheSet(key, value) {
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
    cache.set(key, { at: Date.now(), value });
}

// "CHOBANI, GREEK YOGURT" -> "Chobani, Greek Yogurt" (branded USDA names are all caps)
function tidyCase(s) {
    if (!s || s !== s.toUpperCase()) return s;
    return s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase());
}

// --- USDA FoodData Central ---

// Nutrient numbers used by FoodData Central
const N = { kcal: '208', kcalAtwaterSpecific: '958', kcalAtwaterGeneral: '957', kj: '268', protein: '203', fat: '204', carbs: '205' };

function usdaNutrients(food) {
    const byNumber = {};
    (food.foodNutrients || []).forEach((n) => {
        const num = String(n.nutrientNumber || '');
        if (num && byNumber[num] == null && n.value != null) byNumber[num] = { value: Number(n.value), unit: String(n.unitName || '').toUpperCase() };
    });
    const kcalEntry = [N.kcal, N.kcalAtwaterSpecific, N.kcalAtwaterGeneral].map((k) => byNumber[k]).find((e) => e && e.unit === 'KCAL');
    let calories = kcalEntry ? kcalEntry.value : null;
    if (calories == null && byNumber[N.kj]) calories = byNumber[N.kj].value / KJ_PER_KCAL;
    return {
        calories: calories == null ? 0 : Math.round(calories),
        protein: round1(byNumber[N.protein]?.value),
        carbs: round1(byNumber[N.carbs]?.value),
        fat: round1(byNumber[N.fat]?.value),
    };
}

async function usdaQuery(query, dataType, pageSize) {
    const r = await fetch(`${FDC_URL}?api_key=${encodeURIComponent(process.env.FDC_API_KEY)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT },
        body: JSON.stringify({ query, dataType, pageSize, requireAllWords: true }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!r.ok) throw new Error(`USDA search failed: ${r.status}`);
    const data = await r.json();
    return data.foods || [];
}

async function searchUsda(query) {
    const [generic, branded] = await Promise.all([
        usdaQuery(query, ['Foundation', 'SR Legacy'], 8),
        usdaQuery(query, ['Branded'], 8).catch(() => []),
    ]);
    const rows = [
        ...generic.map((f) => ({ name: f.description, ...usdaNutrients(f) })),
        ...branded.map((f) => {
            const brand = tidyCase(f.brandName || f.brandOwner || '');
            const name = tidyCase(f.description);
            return { name: brand && !name.toLowerCase().includes(brand.toLowerCase()) ? `${name} (${brand})` : name, ...usdaNutrients(f) };
        }),
    ];
    return rows;
}

// --- Open Food Facts (backup) ---

function offCalories(nutriments) {
    const kcal = Number(nutriments['energy-kcal_100g']);
    if (kcal > 0) return Math.round(kcal);
    // energy_100g is in kilojoules, not kcal
    const kj = Number(nutriments['energy-kj_100g'] || nutriments['energy_100g']);
    return kj > 0 ? Math.round(kj / KJ_PER_KCAL) : 0;
}

async function searchOpenFoodFacts(query) {
    const url = `${OFF_URL}?search_terms=${encodeURIComponent(query)}&search_simple=1&action=process&json=1&page_size=12` +
        '&fields=product_name,brands,nutriments';
    const r = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!r.ok) throw new Error(`Open Food Facts search failed: ${r.status}`);
    const data = await r.json();
    return (data.products || [])
        .filter((p) => p.product_name && p.nutriments)
        .map((p) => ({
            name: p.product_name + (p.brands ? ` (${p.brands.split(',')[0].trim()})` : ''),
            calories: offCalories(p.nutriments),
            protein: round1(p.nutriments.proteins_100g),
            carbs: round1(p.nutriments.carbohydrates_100g),
            fat: round1(p.nutriments.fat_100g),
        }));
}

// --- Public ---

function finish(rows) {
    const seen = new Set();
    return rows
        .filter((x) => x.calories > 0 || x.protein > 0)
        .filter((x) => { const k = x.name.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
        .slice(0, MAX_RESULTS)
        .map((x) => ({ ...x, serving: '100 g' }));
}

/**
 * Returns { results, source }. source is 'usda', 'openfoodfacts', or null when
 * neither database could be reached.
 */
async function searchFoods(rawQuery) {
    const query = String(rawQuery || '').trim().replace(/\s+/g, ' ');
    if (!query) return { results: [], source: null };
    const key = query.toLowerCase();
    const cached = cacheGet(key);
    if (cached) return cached;

    let out = null;
    if (process.env.FDC_API_KEY) {
        try {
            const results = finish(await searchUsda(query));
            out = { results, source: 'usda' };
        } catch (e) {
            console.error('Food search (USDA):', e.message);
        }
    }
    if (!out || !out.results.length) {
        try {
            const results = finish(await searchOpenFoodFacts(query));
            if (results.length || !out) out = { results, source: 'openfoodfacts' };
        } catch (e) {
            console.error('Food search (Open Food Facts):', e.message);
        }
    }
    if (!out) return { results: [], source: null };
    if (out.results.length) cacheSet(key, out);
    return out;
}

module.exports = { searchFoods, usdaNutrients, offCalories };
