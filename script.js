// =============================================================
// script.js — SiteBuilder
//
// JS CONCEPT: This file runs top-to-bottom when the browser
// loads it. Functions are defined first, then wired to buttons
// via "event listeners" at the bottom. The last line calls
// initAutocomplete() to kick everything off.
// =============================================================


// ─────────────────────────────────────────────────────────────
// 1. CONFIGURATION
// ─────────────────────────────────────────────────────────────

const API_KEY = 'AIzaSyCaKUh7mr7HohPPLpf-VkXTNuCivxsurG0';

// Stores the generated HTML so the Download button can access it
// after generateWebsiteHTML() has already returned.
let generatedSiteHTML = '';

// The last fetched Place object — kept so Download can re-generate
// with the latest customization without hitting the API again.
let currentPlace = null;

// Live customization state. Shared by the panel controls,
// the iframe injector, and the HTML generator.
const customization = {
  primary:   '#1c2b3a',
  accent:    '#d4a854',
  font:      'Inter',
  aboutText: '',
};

// Which template is active. Changing this re-renders the full iframe.
let currentTemplate = 'classic';


// ─────────────────────────────────────────────────────────────
// 2. LOADING THE GOOGLE MAPS API
// ─────────────────────────────────────────────────────────────
//
// JS CONCEPT — Promises:
// A Promise represents a value you don't have yet. Think of it
// like a deli ticket: you don't have your order right now, but
// you're promised it. You handle the result with `await` (pause
// and wait) or `.then()`. If something goes wrong, `.catch()`
// or a `try/catch` block handles the error.

function loadGoogleMapsAPI() {
  return new Promise((resolve, reject) => {
    // Already loaded — resolve immediately
    if (window.google?.maps?.places) {
      resolve();
      return;
    }

    // Google Maps calls this function when it finishes loading.
    // By setting it to `resolve`, completing the load = resolving the Promise.
    window.__gmapsReady = resolve;

    const script = document.createElement('script');
    script.src = `https://maps.googleapis.com/maps/api/js?key=${API_KEY}&libraries=places&callback=__gmapsReady`;
    script.async = true;
    script.defer = true;
    script.onerror = () => reject(
      new Error('Could not load Google Maps. Check your internet connection and that the Maps JavaScript API is enabled.')
    );
    document.head.appendChild(script);
  });
}


// ─────────────────────────────────────────────────────────────
// 3. AUTOCOMPLETE — search by business name
// ─────────────────────────────────────────────────────────────
//
// `google.maps.places.Autocomplete` attaches to an <input> and
// shows a dropdown of matching businesses as the user types.
// When a result is selected, it fires a 'place_changed' event.

async function initAutocomplete() {
  try {
    await loadGoogleMapsAPI();

    const input = document.getElementById('search-input');
    input.placeholder = 'e.g. Joe\'s Pizzeria, New York…';
    input.disabled = false;

    // `types: ['establishment']` limits results to businesses
    // (not addresses, cities, etc.)
    // `fields` controls what data is returned — and what you're billed for.
    // We only need place_id here; we fetch full details separately.
    const autocomplete = new google.maps.places.Autocomplete(input, {
      types: ['establishment'],
      fields: ['place_id', 'name'],
    });

    // JS CONCEPT — Event listeners:
    // `.addListener()` is Google's version of `.addEventListener()`.
    // 'place_changed' fires when the user selects an item from the dropdown.
    autocomplete.addListener('place_changed', async () => {
      const place = autocomplete.getPlace();

      // If no place_id, the user typed something but didn't select
      // from the dropdown — prompt them to pick a suggestion.
      if (!place?.place_id) {
        setError('Please select a business from the dropdown list that appears as you type.');
        return;
      }

      await generateFromPlaceId(place.place_id);
    });

  } catch (err) {
    // If the API fails to load (bad key, no internet, API not enabled),
    // disable search and expand the manual Place ID section as a fallback.
    const input = document.getElementById('search-input');
    input.placeholder = 'Search unavailable — use Place ID below';
    input.disabled = true;
    setError('Could not connect to Google Maps API. Check that the Maps JavaScript API and Places API are enabled in your Google Cloud Console, and that billing is active.');
    expandManualSection();
  }
}


// ─────────────────────────────────────────────────────────────
// 4. FETCHING PLACE DETAILS
// ─────────────────────────────────────────────────────────────
//
// JS CONCEPT — Wrapping callbacks in Promises:
// Google's PlacesService.getDetails() uses an older "callback"
// pattern: you pass it a function, it calls that function when done.
// We wrap it in a Promise so we can use `await` instead of nesting
// functions inside functions (which gets messy fast).

function fetchPlaceDetails(placeId) {
  return new Promise((resolve, reject) => {
    // PlacesService needs a DOM element for Google's required attribution.
    const attrEl  = document.getElementById('maps-attribution');
    const service = new google.maps.places.PlacesService(attrEl);

    const request = {
      placeId,
      fields: [
        'name',
        'formatted_address',
        'formatted_phone_number',
        'opening_hours',
        'rating',
        'user_ratings_total',
        'photos',
        'website',
        'editorial_summary',
        'price_level',
      ],
    };

    service.getDetails(request, (place, status) => {
      if (status === google.maps.places.PlacesServiceStatus.OK) {
        resolve(place);
      } else {
        const messages = {
          NOT_FOUND:        'Place not found. The Place ID may be incorrect or the business no longer exists in Google Maps.',
          INVALID_REQUEST:  'Invalid Place ID format.',
          REQUEST_DENIED:   'Request denied. Make sure the Places API is enabled in Google Cloud Console and billing is active.',
          OVER_QUERY_LIMIT: 'Too many requests. Try again in a moment.',
          ZERO_RESULTS:     'No results found for this Place ID.',
        };
        reject(new Error(messages[status] || `Google API error: ${status}`));
      }
    });
  });
}


// ─────────────────────────────────────────────────────────────
// 5. CORE GENERATION LOGIC
// ─────────────────────────────────────────────────────────────
//
// Both the autocomplete path and the manual Place ID button call
// this shared function. Extracting it avoids repeating the same
// code in two places.

async function generateFromPlaceId(placeId) {
  setError('');
  setLoading(true);
  document.getElementById('generate-btn').disabled = true;
  document.getElementById('preview-area').classList.add('hidden');

  try {
    // loadGoogleMapsAPI() is safe to call again — it returns
    // immediately if the API is already loaded.
    await loadGoogleMapsAPI();
    const place = await fetchPlaceDetails(placeId);
    currentPlace = place;

    // Pre-fill about text from Google's editorial summary (if available).
    // The user can then edit it freely in the textarea.
    const googleAbout = place.editorial_summary?.overview || '';
    customization.aboutText = googleAbout;
    const aboutEl = document.getElementById('ctrl-about');
    aboutEl.value = googleAbout;
    updateCharCounter(googleAbout.length);

    generatedSiteHTML = generateWebsiteHTML(place, customization);
    showPreview(generatedSiteHTML, place.name || 'Generated Website');
    document.getElementById('customization-panel').classList.remove('hidden');

  } catch (err) {
    setError(err.message);
  } finally {
    // `finally` always runs — whether there was an error or not.
    // We use it to restore UI state so the user can try again.
    setLoading(false);
    document.getElementById('generate-btn').disabled = false;
  }
}


// ─────────────────────────────────────────────────────────────
// 6. UTILITY FUNCTIONS
// ─────────────────────────────────────────────────────────────

// Security: always escape data from external APIs before putting
// it into HTML. Without this, a business name containing <script>
// tags could execute as code in the browser.
function escapeHTML(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Builds "★★★★½☆" from a number like 4.5
function buildStarsHTML(rating) {
  if (!rating) return '';
  const full  = Math.floor(rating);
  const half  = rating % 1 >= 0.5 ? 1 : 0;
  const empty = 5 - full - half;
  return '★'.repeat(full) + (half ? '½' : '') + '☆'.repeat(empty);
}

// Builds the opening hours <table>.
// Highlights today's row so it stands out.
function buildHoursHTML(openingHours) {
  if (!openingHours?.weekday_text?.length) return '';

  // JS CONCEPT — Date arithmetic:
  // getDay() returns 0 (Sunday) – 6 (Saturday).
  // Google's array starts on Monday (index 0 = Monday).
  // Convert: Sunday (JS 0) → Google index 6, else subtract 1.
  const jsDay          = new Date().getDay();
  const todayGoogleIdx = jsDay === 0 ? 6 : jsDay - 1;

  const rows = openingHours.weekday_text
    .map((line, i) => {
      const colonIdx = line.indexOf(': ');
      const day      = line.slice(0, colonIdx);
      const hours    = line.slice(colonIdx + 2);
      const isToday  = i === todayGoogleIdx;
      return `
        <tr${isToday ? ' class="today"' : ''}>
          <td class="day-name">${escapeHTML(day)}</td>
          <td class="day-hours">${escapeHTML(hours)}</td>
        </tr>`;
    })
    .join('');

  return `
    <div class="hours-wrapper">
      <table class="hours-table"><tbody>${rows}</tbody></table>
    </div>`;
}

// Builds the photo gallery.
// First photo spans full width; the rest fill a grid row.
// We skip the gallery if there's only 1 photo (it's already the hero).
function buildGalleryHTML(photoUrls) {
  if (photoUrls.length < 2) return '';

  // JS CONCEPT — .map() + .join():
  // .map() transforms each item in an array and returns a new array.
  // .join('') collapses the array into a single string with no separator.
  const items = photoUrls
    .map((url, i) => `
      <div class="gallery-item${i === 0 ? ' gallery-main' : ''}">
        <img src="${url}" alt="Photo ${i + 1}" loading="lazy">
      </div>`)
    .join('');

  return `<div class="photo-gallery">${items}</div>`;
}


// ─────────────────────────────────────────────────────────────
// 7. GENERATED WEBSITE CSS
// ─────────────────────────────────────────────────────────────
//
// JS CONCEPT — Template Literals:
// Strings in backticks (`) can span multiple lines and embed
// expressions with ${...}. Here we return a big CSS string that
// gets embedded inside the generated website's <style> tag.
//
// Accepts a `custom` object so Download always bakes in the
// current colour/font selections rather than the defaults.

// Darkens (negative amount) or lightens (positive) a hex colour.
// Works by shifting each R, G, B channel by `amount` (0–255 scale).
function shadeHex(hex, amount) {
  const num = parseInt(hex.replace('#', ''), 16);
  const r   = Math.max(0, Math.min(255, (num >> 16)         + amount));
  const g   = Math.max(0, Math.min(255, ((num >> 8) & 0xFF) + amount));
  const b   = Math.max(0, Math.min(255, (num & 0xFF)        + amount));
  return '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
}

function getClassicCSS(custom = {}) {
  const primary    = custom.primary || '#1c2b3a';
  const accent     = custom.accent  || '#d4a854';
  const accentDark = custom.accent  ? shadeHex(custom.accent, -30) : '#b8902e';
  const font       = custom.font    || 'Inter';
  // Serif fonts get a Georgia fallback; sans-serif fonts use system stack.
  const isSerif   = font === 'Playfair Display' || font === 'Merriweather';
  const fontStack = isSerif
    ? `'${font}', Georgia, 'Times New Roman', serif`
    : `'${font}', -apple-system, BlinkMacSystemFont, sans-serif`;

  return `
    :root {
      --primary:      ${primary};
      --accent:       ${accent};
      --accent-dark:  ${accentDark};
      --text:         #1a1a2e;
      --text-muted:   #6b7280;
      --bg:           #ffffff;
      --bg-alt:       #f8f5f1;
      --border:       #e5e0d8;
    }

    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    html  { scroll-behavior: smooth; }
    body  { font-family: ${fontStack}; color: var(--text); background: var(--bg); line-height: 1.6; }
    a     { color: inherit; text-decoration: none; }
    img   { display: block; max-width: 100%; }

    /* ── Hero ── */
    .hero {
      min-height: 85vh;
      display: flex;
      align-items: center;
      justify-content: center;
      background-color: var(--primary);
      background-size: cover;
      background-position: center;
      text-align: center;
      position: relative;
    }

    .hero-content {
      position: relative;
      z-index: 1;
      padding: 2rem 1.5rem;
      max-width: 720px;
    }

    .hero h1 {
      font-size: clamp(2.4rem, 8vw, 5rem);
      font-weight: 700;
      color: #fff;
      letter-spacing: -0.025em;
      line-height: 1.1;
      text-shadow: 0 2px 24px rgba(0,0,0,.45);
    }

    .rating-badge {
      display: inline-flex;
      align-items: center;
      gap: 0.5rem;
      margin-top: 1.5rem;
      background: rgba(255,255,255,.14);
      backdrop-filter: blur(10px);
      border: 1px solid rgba(255,255,255,.22);
      border-radius: 100px;
      padding: 0.5rem 1.25rem;
      color: #fff;
      font-size: 1rem;
    }

    .stars        { color: var(--accent); font-size: 1.1rem; }
    .rating-num   { font-weight: 600; }
    .review-count { opacity: .75; font-size: .85rem; }

    /* ── Info Bar ── */
    .info-bar {
      background: var(--primary);
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
    }

    .info-item {
      display: flex;
      align-items: center;
      gap: 0.55rem;
      color: rgba(255,255,255,.8);
      font-size: .875rem;
      padding: 1rem 1.4rem;
      border-right: 1px solid rgba(255,255,255,.1);
      transition: color .2s, background .2s;
    }

    .info-item:last-child { border-right: none; }
    a.info-item:hover     { color: #fff; background: rgba(255,255,255,.07); }
    .info-item svg        { width: 15px; height: 15px; flex-shrink: 0; }
    .open-now             { color: #4ade80; }
    .closed-now           { color: #f87171; }

    /* ── Sections ── */
    .section    { padding: 5rem 1.5rem; }
    .container  { max-width: 900px; margin: 0 auto; }

    .section h2 {
      font-size: clamp(1.6rem, 4vw, 2.2rem);
      font-weight: 700;
      color: var(--primary);
      margin-bottom: 2rem;
      letter-spacing: -.01em;
      position: relative;
      padding-bottom: 1rem;
    }

    .section h2::after {
      content: '';
      position: absolute;
      bottom: 0; left: 0;
      width: 48px; height: 3px;
      background: var(--accent);
      border-radius: 2px;
    }

    .about-section { background: var(--bg); }
    .about-text    { font-size: 1.08rem; color: var(--text-muted); max-width: 640px; line-height: 1.85; }

    .hours-section  { background: var(--bg-alt); }
    .hours-wrapper  { max-width: 400px; }
    .hours-table    { width: 100%; border-collapse: collapse; font-size: .9rem; }
    .hours-table tr { border-bottom: 1px solid var(--border); }
    .hours-table tr:last-child { border-bottom: none; }
    .hours-table td { padding: .65rem .4rem; color: var(--text-muted); }
    .day-name  { font-weight: 500; color: var(--text); min-width: 110px; }
    .day-hours { text-align: right; }
    .hours-table tr.today td { color: var(--accent-dark); font-weight: 600; }

    .gallery-section { background: var(--bg); }

    .photo-gallery {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
    }

    .gallery-item {
      overflow: hidden;
      border-radius: 8px;
      aspect-ratio: 4/3;
      background: var(--bg-alt);
    }

    .gallery-main {
      grid-column: 1 / -1;
      aspect-ratio: 16/6;
    }

    .gallery-item img {
      width: 100%; height: 100%;
      object-fit: cover;
      transition: transform .4s ease;
    }

    .gallery-item:hover img { transform: scale(1.04); }

    .footer {
      background: var(--primary);
      color: rgba(255,255,255,.65);
      text-align: center;
      padding: 3rem 1.5rem;
      font-size: .9rem;
      line-height: 2.2;
    }

    .footer p:first-child { font-size: 1.1rem; font-weight: 600; color: #fff; }
    .footer a             { color: var(--accent); }
    .footer a:hover       { text-decoration: underline; }

    @media (max-width: 640px) {
      .info-bar      { flex-direction: column; }
      .info-item     { border-right: none; border-bottom: 1px solid rgba(255,255,255,.1); justify-content: center; }
      .photo-gallery { grid-template-columns: 1fr 1fr; }
      .gallery-main  { grid-column: 1 / -1; }
    }
  `;
}


// ─────────────────────────────────────────────────────────────
// 8. ASSEMBLING THE FULL WEBSITE HTML
// ─────────────────────────────────────────────────────────────

function generateClassicHTML(place, custom = {}) {
  const name        = place.name || 'Our Business';
  const address     = place.formatted_address || '';
  const phone       = place.formatted_phone_number || '';
  const rating      = place.rating;
  const reviewCount = place.user_ratings_total;
  const website     = place.website || '';
  // Use the editable about text from the customisation panel.
  // Falls back to the editorial summary if aboutText is not set
  // (e.g. when calling generateWebsiteHTML() for the download).
  const description = custom.aboutText || place.editorial_summary?.overview || '';

  // photo.getUrl() converts a Places API photo reference into
  // a real image URL usable in <img> tags.
  const photos = (place.photos || [])
    .slice(0, 5)
    .map(photo => photo.getUrl({ maxWidth: 1200, maxHeight: 900 }));

  const heroPhoto   = photos[0] || '';
  const starsHTML   = buildStarsHTML(rating);
  const hoursHTML   = buildHoursHTML(place.opening_hours);
  const galleryHTML = buildGalleryHTML(photos);

  // Check open/closed status
  let openStatusHTML = '';
  if (place.opening_hours) {
    const isOpen = typeof place.opening_hours.isOpen === 'function'
      ? place.opening_hours.isOpen()
      : place.opening_hours.open_now;

    const clockIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`;

    openStatusHTML = isOpen
      ? `<div class="info-item open-now">${clockIcon} Open Now</div>`
      : `<div class="info-item closed-now">${clockIcon} Closed Now</div>`;
  }

  const heroStyle = heroPhoto
    ? `style="background-image: linear-gradient(rgba(10,15,20,0.55), rgba(10,15,20,0.60)), url('${heroPhoto}')"`
    : '';

  // URL-encode the font name for the Google Fonts link (spaces → +)
  const fontId    = (custom.font || 'Inter').replace(/ /g, '+');
  const pinIcon   = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>`;
  const phoneIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07A19.5 19.5 0 0 1 4.69 12 19.79 19.79 0 0 1 1.61 3.41 2 2 0 0 1 3.6 1.21h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L7.91 8.85a16 16 0 0 0 6.29 6.29l.95-.95a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/></svg>`;

  // JS CONCEPT — Conditional rendering in template literals:
  // ${condition ? 'include this HTML' : ''} adds a section only
  // when there's data for it. If there are no hours, we skip the
  // entire Hours section rather than showing an empty heading.

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHTML(name)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link href="https://fonts.googleapis.com/css2?family=${fontId}:wght@300;400;500;600;700&display=swap" rel="stylesheet">
  <style>${getClassicCSS(custom)}</style>
</head>
<body>

  <section class="hero" ${heroStyle}>
    <div class="hero-content">
      <h1>${escapeHTML(name)}</h1>
      ${rating ? `
      <div class="rating-badge">
        <span class="stars">${starsHTML}</span>
        <span class="rating-num">${rating.toFixed(1)}</span>
        <span class="review-count">(${(reviewCount || 0).toLocaleString()} reviews)</span>
      </div>` : ''}
    </div>
  </section>

  <div class="info-bar">
    ${address ? `<a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}" target="_blank" rel="noopener" class="info-item">
      ${pinIcon} ${escapeHTML(address)}
    </a>` : ''}
    ${phone ? `<a href="tel:${escapeHTML(phone.replace(/\s/g, ''))}" class="info-item">
      ${phoneIcon} ${escapeHTML(phone)}
    </a>` : ''}
    ${openStatusHTML}
  </div>

  ${description ? `
  <section class="section about-section">
    <div class="container">
      <h2>About Us</h2>
      <p class="about-text">${escapeHTML(description)}</p>
    </div>
  </section>` : ''}

  ${hoursHTML ? `
  <section class="section hours-section">
    <div class="container">
      <h2>Opening Hours</h2>
      ${hoursHTML}
    </div>
  </section>` : ''}

  ${galleryHTML ? `
  <section class="section gallery-section">
    <div class="container">
      <h2>Gallery</h2>
      ${galleryHTML}
    </div>
  </section>` : ''}

  <footer class="footer">
    <div class="container">
      <p>${escapeHTML(name)}</p>
      ${address ? `<p>${escapeHTML(address)}</p>` : ''}
      ${phone ? `<p><a href="tel:${escapeHTML(phone.replace(/\s/g, ''))}">${escapeHTML(phone)}</a></p>` : ''}
      ${website ? `<p><a href="${escapeHTML(website)}" target="_blank" rel="noopener">Visit Website →</a></p>` : ''}
    </div>
  </footer>

</body>
</html>`;
}


// ─────────────────────────────────────────────────────────────
// 9. TEMPLATE SYSTEM
// ─────────────────────────────────────────────────────────────
//
// generateWebsiteHTML() is the single public entry point.
// It dispatches to the right template based on currentTemplate.
// All templates share the utility functions above (escapeHTML,
// buildHoursHTML, buildStarsHTML, buildGalleryHTML, shadeHex).

function generateWebsiteHTML(place, custom = {}) {
  switch (currentTemplate) {
    case 'minimal': return generateMinimalHTML(place, custom);
    case 'bold':    return generateBoldHTML(place, custom);
    default:        return generateClassicHTML(place, custom);
  }
}


// ── MINIMAL ──────────────────────────────────────────────────
// Light background, short hero, no info bar, lots of whitespace.

function getMinimalCSS(custom = {}) {
  const primary   = custom.primary || '#1c2b3a';
  const accent    = custom.accent  || '#d4a854';
  const font      = custom.font    || 'Inter';
  const isSerif   = font === 'Playfair Display' || font === 'Merriweather';
  const fontStack = isSerif
    ? `'${font}', Georgia, 'Times New Roman', serif`
    : `'${font}', -apple-system, BlinkMacSystemFont, sans-serif`;

  return `
    :root {
      --primary:    ${primary};
      --accent:     ${accent};
      --text:       #111111;
      --text-muted: #888888;
      --bg:         #fafaf8;
      --bg-alt:     #f4f1ed;
      --border:     #e8e4df;
    }

    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    html  { scroll-behavior: smooth; }
    body  { font-family: ${fontStack}; color: var(--text); background: var(--bg); line-height: 1.7; }
    a     { color: inherit; text-decoration: none; }
    img   { display: block; max-width: 100%; }

    .hero {
      min-height: 55vh;
      display: flex;
      align-items: flex-end;
      padding: 0 2rem 4.5rem;
    }

    .hero-content { max-width: 900px; margin: 0 auto; width: 100%; }

    .hero h1 {
      font-size: clamp(2.5rem, 7vw, 4.5rem);
      font-weight: 300;
      color: var(--primary);
      letter-spacing: -0.03em;
      line-height: 1.05;
    }

    .hero-meta {
      display: flex;
      flex-wrap: wrap;
      gap: 1.5rem;
      margin-top: 1.25rem;
      font-size: 0.875rem;
      color: var(--text-muted);
    }

    .hero-meta a               { color: var(--text-muted); transition: color .2s; }
    .hero-meta a:hover         { color: var(--text); }
    .rating-line               { margin-top: 0.75rem; font-size: 0.85rem; color: var(--text-muted); }
    .stars-inline              { color: var(--accent); }
    .open-now                  { color: #16a34a; }
    .closed-now                { color: #dc2626; }
    .page-divider              { max-width: 900px; margin: 0 auto; border: none; border-top: 1px solid var(--border); }

    .section   { padding: 5.5rem 2rem; }
    .container { max-width: 900px; margin: 0 auto; }

    .section h2 {
      font-size: clamp(1.1rem, 2.5vw, 1.4rem);
      font-weight: 400;
      color: var(--text);
      margin-bottom: 2.5rem;
      padding-bottom: 0.6rem;
      display: inline-block;
      border-bottom: 1px solid var(--accent);
      letter-spacing: 0.02em;
    }

    .about-section { background: var(--bg); }
    .about-text    { font-size: 1.05rem; color: var(--text-muted); max-width: 580px; line-height: 1.9; font-weight: 300; }

    .hours-section { background: var(--bg-alt); }
    .hours-wrapper { max-width: 380px; }
    .hours-table   { width: 100%; border-collapse: collapse; font-size: .875rem; }
    .hours-table tr { border-bottom: 1px solid var(--border); }
    .hours-table tr:last-child { border-bottom: none; }
    .hours-table td { padding: .7rem .3rem; color: var(--text-muted); }
    .day-name  { font-weight: 400; color: var(--text); min-width: 110px; }
    .day-hours { text-align: right; }
    .hours-table tr.today td { color: var(--text); font-weight: 500; }

    .gallery-section { background: var(--bg); }

    .photo-gallery {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 6px;
    }

    .gallery-item     { overflow: hidden; aspect-ratio: 4/3; background: var(--bg-alt); }
    .gallery-main     { grid-column: 1 / -1; aspect-ratio: 16/6; }
    .gallery-item img { width: 100%; height: 100%; object-fit: cover; transition: transform .4s ease; }
    .gallery-item:hover img { transform: scale(1.03); }

    .footer {
      background: var(--bg-alt);
      color: var(--text-muted);
      text-align: center;
      padding: 3rem 2rem;
      font-size: .85rem;
      line-height: 2;
      border-top: 1px solid var(--border);
    }

    .footer p:first-child { color: var(--text); font-weight: 400; font-size: 1rem; }
    .footer a { color: var(--accent); }
    .footer a:hover { text-decoration: underline; }

    @media (max-width: 640px) {
      .hero-meta     { flex-direction: column; gap: 0.5rem; }
      .photo-gallery { grid-template-columns: 1fr 1fr; }
      .gallery-main  { grid-column: 1 / -1; }
    }
  `;
}

function generateMinimalHTML(place, custom = {}) {
  const name        = place.name || 'Our Business';
  const address     = place.formatted_address || '';
  const phone       = place.formatted_phone_number || '';
  const rating      = place.rating;
  const reviewCount = place.user_ratings_total;
  const website     = place.website || '';
  const description = custom.aboutText || place.editorial_summary?.overview || '';

  const photos      = (place.photos || []).slice(0, 5).map(p => p.getUrl({ maxWidth: 1200, maxHeight: 900 }));
  const hoursHTML   = buildHoursHTML(place.opening_hours);
  const galleryHTML = buildGalleryHTML(photos);
  const starsHTML   = buildStarsHTML(rating);
  const fontId      = (custom.font || 'Inter').replace(/ /g, '+');

  let openStatusHTML = '';
  if (place.opening_hours) {
    const isOpen = typeof place.opening_hours.isOpen === 'function'
      ? place.opening_hours.isOpen() : place.opening_hours.open_now;
    openStatusHTML = isOpen
      ? `<span class="open-now">Open now</span>`
      : `<span class="closed-now">Closed</span>`;
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHTML(name)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link href="https://fonts.googleapis.com/css2?family=${fontId}:wght@300;400;500;600;700&display=swap" rel="stylesheet">
  <style>${getMinimalCSS(custom)}</style>
</head>
<body>

  <section class="hero">
    <div class="hero-content">
      <h1>${escapeHTML(name)}</h1>
      <div class="hero-meta">
        ${address ? `<a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}" target="_blank" rel="noopener">${escapeHTML(address)}</a>` : ''}
        ${phone ? `<a href="tel:${escapeHTML(phone.replace(/\s/g, ''))}">${escapeHTML(phone)}</a>` : ''}
        ${openStatusHTML}
      </div>
      ${rating ? `<p class="rating-line"><span class="stars-inline">${starsHTML}</span> ${rating.toFixed(1)} · ${(reviewCount || 0).toLocaleString()} reviews</p>` : ''}
    </div>
  </section>

  <hr class="page-divider">

  ${description ? `
  <section class="section about-section">
    <div class="container">
      <h2>About</h2>
      <p class="about-text">${escapeHTML(description)}</p>
    </div>
  </section>` : ''}

  ${hoursHTML ? `
  <section class="section hours-section">
    <div class="container">
      <h2>Hours</h2>
      ${hoursHTML}
    </div>
  </section>` : ''}

  ${galleryHTML ? `
  <section class="section gallery-section">
    <div class="container">
      <h2>Gallery</h2>
      ${galleryHTML}
    </div>
  </section>` : ''}

  <footer class="footer">
    <div class="container">
      <p>${escapeHTML(name)}</p>
      ${address ? `<p>${escapeHTML(address)}</p>` : ''}
      ${phone ? `<p><a href="tel:${escapeHTML(phone.replace(/\s/g, ''))}">${escapeHTML(phone)}</a></p>` : ''}
      ${website ? `<p><a href="${escapeHTML(website)}" target="_blank" rel="noopener">Visit Website →</a></p>` : ''}
    </div>
  </footer>

</body>
</html>`;
}


// ── BOLD ─────────────────────────────────────────────────────
// Full-viewport hero, uppercase title, accent-coloured info bar,
// 2-column masonry gallery, alternating section backgrounds.

function getBoldCSS(custom = {}) {
  const primary    = custom.primary || '#1c2b3a';
  const accent     = custom.accent  || '#d4a854';
  const accentDark = custom.accent  ? shadeHex(custom.accent, -30) : '#b8902e';
  const font       = custom.font    || 'Inter';
  const isSerif    = font === 'Playfair Display' || font === 'Merriweather';
  const fontStack  = isSerif
    ? `'${font}', Georgia, 'Times New Roman', serif`
    : `'${font}', -apple-system, BlinkMacSystemFont, sans-serif`;

  return `
    :root {
      --primary:     ${primary};
      --accent:      ${accent};
      --accent-dark: ${accentDark};
      --text:        #0a0a0a;
      --text-muted:  #666666;
      --bg:          #ffffff;
      --bg-alt:      #f2f2f0;
      --bg-dark:     ${primary};
      --border:      #e0e0e0;
    }

    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    html  { scroll-behavior: smooth; }
    body  { font-family: ${fontStack}; color: var(--text); background: var(--bg); line-height: 1.5; }
    a     { color: inherit; text-decoration: none; }
    img   { display: block; max-width: 100%; }

    .hero {
      min-height: 100vh;
      display: flex;
      align-items: flex-end;
      padding: 3rem 2rem 4rem;
      background-color: var(--primary);
      background-size: cover;
      background-position: center;
      position: relative;
    }

    .hero-content { position: relative; z-index: 1; max-width: 1000px; }

    .hero h1 {
      font-size: clamp(3rem, 10vw, 7rem);
      font-weight: 900;
      color: #fff;
      text-transform: uppercase;
      letter-spacing: -0.02em;
      line-height: 0.95;
      text-shadow: 0 4px 40px rgba(0,0,0,.3);
    }

    .rating-badge {
      display: inline-flex;
      align-items: center;
      gap: 0.5rem;
      margin-top: 2rem;
      background: rgba(255,255,255,.12);
      border: 1px solid rgba(255,255,255,.2);
      border-radius: 100px;
      padding: 0.5rem 1.25rem;
      color: #fff;
      font-size: 1rem;
    }

    .stars        { color: var(--accent); font-size: 1.1rem; }
    .rating-num   { font-weight: 700; }
    .review-count { opacity: .7; font-size: .85rem; }

    /* Info bar uses the ACCENT colour, not dark */
    .info-bar {
      background: var(--accent);
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
    }

    .info-item {
      display: flex;
      align-items: center;
      gap: 0.55rem;
      color: rgba(0,0,0,.8);
      font-size: .875rem;
      font-weight: 600;
      padding: 1rem 1.5rem;
      border-right: 1px solid rgba(0,0,0,.1);
      transition: background .2s;
    }

    .info-item:last-child { border-right: none; }
    a.info-item:hover     { background: rgba(0,0,0,.08); }
    .info-item svg        { width: 15px; height: 15px; flex-shrink: 0; }
    .open-now             { color: #14532d; }
    .closed-now           { color: #7f1d1d; }

    .section   { padding: 5rem 2rem; }
    .container { max-width: 1000px; margin: 0 auto; }

    /* Alternating backgrounds */
    .about-section   { background: var(--bg); }
    .hours-section   { background: var(--bg-alt); }
    .gallery-section { background: var(--bg); }

    .section h2 {
      font-size: clamp(1.8rem, 5vw, 2.8rem);
      font-weight: 900;
      color: var(--text);
      text-transform: uppercase;
      letter-spacing: -0.01em;
      margin-bottom: 2rem;
      position: relative;
      padding-bottom: 1rem;
    }

    .section h2::after {
      content: '';
      position: absolute;
      bottom: 0; left: 0;
      width: 56px; height: 5px;
      background: var(--accent);
    }

    .about-text    { font-size: 1.1rem; color: var(--text-muted); max-width: 640px; line-height: 1.8; }

    .hours-wrapper { max-width: 420px; }
    .hours-table   { width: 100%; border-collapse: collapse; font-size: .95rem; }
    .hours-table tr { border-bottom: 2px solid var(--border); }
    .hours-table tr:last-child { border-bottom: none; }
    .hours-table td { padding: .75rem .4rem; color: var(--text-muted); }
    .day-name  { font-weight: 700; color: var(--text); text-transform: uppercase; font-size: .8rem; letter-spacing: .05em; min-width: 110px; }
    .day-hours { text-align: right; }
    .hours-table tr.today td { color: var(--accent-dark); font-weight: 700; }

    /* 2-column masonry-feel: odd items taller than even */
    .photo-gallery {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 6px;
    }

    .gallery-item               { overflow: hidden; background: var(--bg-alt); }
    .gallery-item:nth-child(odd)  { aspect-ratio: 3/4; }
    .gallery-item:nth-child(even) { aspect-ratio: 4/3; }
    .gallery-item img           { width: 100%; height: 100%; object-fit: cover; transition: transform .5s ease; }
    .gallery-item:hover img     { transform: scale(1.05); }

    .footer {
      background: var(--primary);
      color: rgba(255,255,255,.6);
      text-align: center;
      padding: 3.5rem 2rem;
      font-size: .9rem;
      line-height: 2.2;
    }

    .footer p:first-child { font-size: 1.1rem; font-weight: 900; color: #fff; text-transform: uppercase; letter-spacing: .06em; }
    .footer a { color: var(--accent); }
    .footer a:hover { text-decoration: underline; }

    @media (max-width: 640px) {
      .hero h1    { font-size: clamp(2.5rem, 14vw, 5rem); }
      .info-bar   { flex-direction: column; }
      .info-item  { border-right: none; border-bottom: 1px solid rgba(0,0,0,.1); justify-content: center; }
      .photo-gallery { grid-template-columns: 1fr; }
    }
  `;
}

// Bold gallery: no spanning "main" photo — each sits in the masonry grid.
function buildBoldGalleryHTML(photoUrls) {
  if (!photoUrls.length) return '';
  const items = photoUrls
    .map((url, i) => `
      <div class="gallery-item">
        <img src="${url}" alt="Photo ${i + 1}" loading="lazy">
      </div>`)
    .join('');
  return `<div class="photo-gallery">${items}</div>`;
}

function generateBoldHTML(place, custom = {}) {
  const name        = place.name || 'Our Business';
  const address     = place.formatted_address || '';
  const phone       = place.formatted_phone_number || '';
  const rating      = place.rating;
  const reviewCount = place.user_ratings_total;
  const website     = place.website || '';
  const description = custom.aboutText || place.editorial_summary?.overview || '';

  const photos      = (place.photos || []).slice(0, 5).map(p => p.getUrl({ maxWidth: 1200, maxHeight: 900 }));
  const heroPhoto   = photos[0] || '';
  const starsHTML   = buildStarsHTML(rating);
  const hoursHTML   = buildHoursHTML(place.opening_hours);
  const galleryHTML = buildBoldGalleryHTML(photos);
  const fontId      = (custom.font || 'Inter').replace(/ /g, '+');

  let openStatusHTML = '';
  if (place.opening_hours) {
    const isOpen = typeof place.opening_hours.isOpen === 'function'
      ? place.opening_hours.isOpen() : place.opening_hours.open_now;
    const clockIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`;
    openStatusHTML = isOpen
      ? `<div class="info-item open-now">${clockIcon} Open Now</div>`
      : `<div class="info-item closed-now">${clockIcon} Closed Now</div>`;
  }

  const heroStyle = heroPhoto
    ? `style="background-image: linear-gradient(rgba(10,15,20,0.68), rgba(10,15,20,0.45)), url('${heroPhoto}')"`
    : '';
  const pinIcon   = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>`;
  const phoneIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07A19.5 19.5 0 0 1 4.69 12 19.79 19.79 0 0 1 1.61 3.41 2 2 0 0 1 3.6 1.21h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L7.91 8.85a16 16 0 0 0 6.29 6.29l.95-.95a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/></svg>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHTML(name)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link href="https://fonts.googleapis.com/css2?family=${fontId}:wght@300;400;500;600;700;900&display=swap" rel="stylesheet">
  <style>${getBoldCSS(custom)}</style>
</head>
<body>

  <section class="hero" ${heroStyle}>
    <div class="hero-content">
      <h1>${escapeHTML(name)}</h1>
      ${rating ? `
      <div class="rating-badge">
        <span class="stars">${starsHTML}</span>
        <span class="rating-num">${rating.toFixed(1)}</span>
        <span class="review-count">(${(reviewCount || 0).toLocaleString()} reviews)</span>
      </div>` : ''}
    </div>
  </section>

  <div class="info-bar">
    ${address ? `<a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}" target="_blank" rel="noopener" class="info-item">
      ${pinIcon} ${escapeHTML(address)}
    </a>` : ''}
    ${phone ? `<a href="tel:${escapeHTML(phone.replace(/\s/g, ''))}" class="info-item">
      ${phoneIcon} ${escapeHTML(phone)}
    </a>` : ''}
    ${openStatusHTML}
  </div>

  ${description ? `
  <section class="section about-section">
    <div class="container">
      <h2>About</h2>
      <p class="about-text">${escapeHTML(description)}</p>
    </div>
  </section>` : ''}

  ${hoursHTML ? `
  <section class="section hours-section">
    <div class="container">
      <h2>Hours</h2>
      ${hoursHTML}
    </div>
  </section>` : ''}

  ${galleryHTML ? `
  <section class="section gallery-section">
    <div class="container">
      <h2>Gallery</h2>
      ${galleryHTML}
    </div>
  </section>` : ''}

  <footer class="footer">
    <div class="container">
      <p>${escapeHTML(name)}</p>
      ${address ? `<p>${escapeHTML(address)}</p>` : ''}
      ${phone ? `<p><a href="tel:${escapeHTML(phone.replace(/\s/g, ''))}">${escapeHTML(phone)}</a></p>` : ''}
      ${website ? `<p><a href="${escapeHTML(website)}" target="_blank" rel="noopener">Visit Website →</a></p>` : ''}
    </div>
  </footer>

</body>
</html>`;
}


// ─────────────────────────────────────────────────────────────
// 10. UI STATE HELPERS
// ─────────────────────────────────────────────────────────────

function setLoading(show) {
  document.getElementById('loading').classList.toggle('hidden', !show);
}

function setError(msg) {
  const el = document.getElementById('error-msg');
  el.textContent = msg;
  el.classList.toggle('hidden', !msg);
}

function showPreview(html, businessName) {
  const previewArea = document.getElementById('preview-area');
  const frame       = document.getElementById('preview-frame');
  const titleEl     = document.getElementById('preview-title');

  // `srcdoc` sets the iframe's entire HTML content as a string.
  // This is cleaner than creating a Blob URL and more secure
  // than document.write().
  frame.srcdoc = html;
  titleEl.textContent = businessName;
  previewArea.classList.remove('hidden');

  // After the iframe finishes loading its new srcdoc, re-apply any
  // customization via DOM injection. The srcdoc already has the right
  // values baked in, but this ensures the live panel stays in sync
  // if the user generates a new site after already tweaking colours.
  frame.onload = () => applyCustomizationToPreview(customization);

  setTimeout(() => {
    previewArea.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, 150);
}

function expandManualSection() {
  const section = document.getElementById('manual-section');
  const btn     = document.getElementById('toggle-manual-btn');
  section.classList.remove('hidden');
  btn.textContent = 'Hide manual entry ↑';
}

// Updates the character counter label below the about textarea.
function updateCharCounter(len) {
  document.getElementById('about-char-count').textContent = `${len} / 500 characters`;
}

// Patches just the About section inside the iframe without a full re-render.
// This keeps the update instant and flicker-free as the user types.
function updateAboutInPreview(text) {
  const frame = document.getElementById('preview-frame');
  const doc   = frame.contentDocument;
  if (!doc?.body) return;

  const aboutSection = doc.querySelector('.about-section');

  if (!text.trim()) {
    // Remove the section if the textarea is cleared
    if (aboutSection) aboutSection.remove();
    return;
  }

  if (aboutSection) {
    // Section already exists — update its text node only
    const p = aboutSection.querySelector('.about-text');
    if (p) p.textContent = text;
  } else {
    // Section was absent (no Google summary on first load) — insert it now.
    // Classic uses "About Us"; Minimal and Bold use "About".
    const headingText = currentTemplate === 'classic' ? 'About Us' : 'About';

    const section = doc.createElement('section');
    section.className = 'section about-section';

    // Build structure safely: set textContent separately to avoid innerHTML XSS
    const container = doc.createElement('div');
    container.className = 'container';
    const h2 = doc.createElement('h2');
    h2.textContent = headingText;
    const p = doc.createElement('p');
    p.className = 'about-text';
    p.textContent = text;
    container.appendChild(h2);
    container.appendChild(p);
    section.appendChild(container);

    // Insert before the first subsequent section, or before the footer
    const insertBefore = doc.querySelector('.hours-section')
      || doc.querySelector('.gallery-section')
      || doc.querySelector('.footer');

    if (insertBefore) {
      doc.body.insertBefore(section, insertBefore);
    } else {
      doc.body.appendChild(section);
    }
  }
}

// Injects a <style> override and a font <link> directly into the
// iframe's document — no srcdoc reload needed, so changes are instant.
//
// JS CONCEPT — contentDocument:
// An iframe element has a `.contentDocument` property that gives
// you the DOM of the page *inside* the iframe, just like `document`
// gives you the outer page's DOM. We can add elements to it exactly
// as we would to the main page.
function applyCustomizationToPreview(custom) {
  const frame = document.getElementById('preview-frame');
  const doc   = frame.contentDocument;
  if (!doc?.head) return;  // iframe not loaded yet — bail out safely

  // 1. Google Fonts link for the chosen font.
  //    We keep one <link id="custom-font-link"> and swap its href
  //    rather than adding a new tag every time.
  let fontLink = doc.getElementById('custom-font-link');
  if (!fontLink) {
    fontLink     = doc.createElement('link');
    fontLink.id  = 'custom-font-link';
    fontLink.rel = 'stylesheet';
    doc.head.appendChild(fontLink);
  }
  fontLink.href = `https://fonts.googleapis.com/css2?family=${custom.font.replace(/ /g, '+')}:wght@300;400;500;600;700&display=swap`;

  // 2. CSS variable + font-family overrides.
  //    Since this <style> is appended AFTER the original one,
  //    it wins on equal specificity — no !important needed.
  let styleEl = doc.getElementById('custom-overrides');
  if (!styleEl) {
    styleEl    = doc.createElement('style');
    styleEl.id = 'custom-overrides';
    doc.head.appendChild(styleEl);
  }

  const isSerif   = custom.font === 'Playfair Display' || custom.font === 'Merriweather';
  const fontStack = isSerif
    ? `'${custom.font}', Georgia, serif`
    : `'${custom.font}', -apple-system, sans-serif`;

  styleEl.textContent = `
    :root {
      --primary:     ${custom.primary};
      --accent:      ${custom.accent};
      --accent-dark: ${shadeHex(custom.accent, -30)};
      --bg-dark:     ${custom.primary};
    }
    body { font-family: ${fontStack}; }
  `;
}


// ─────────────────────────────────────────────────────────────
// 10. DOWNLOAD
// ─────────────────────────────────────────────────────────────
//
// JS CONCEPT — Blob + Object URLs:
// To trigger a file download with no server:
//   1. Blob() wraps our HTML string as a file-like object
//   2. URL.createObjectURL() gives us a temporary URL to that blob
//   3. We click an invisible <a download="..."> link pointing to it
//   4. We clean up the temporary URL so it doesn't leak memory

function downloadHTML(html, filename) {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url  = URL.createObjectURL(blob);

  const link    = document.createElement('a');
  link.href     = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  setTimeout(() => URL.revokeObjectURL(url), 100);
}


// ─────────────────────────────────────────────────────────────
// 11. EVENT LISTENERS
// ─────────────────────────────────────────────────────────────
//
// JS CONCEPT — async/await:
// `async` marks a function so it can use `await` inside.
// `await` pauses that function until a Promise resolves —
// without blocking the rest of the browser tab.
// `try/catch/finally` handles errors: try runs the code,
// catch handles failures, finally always runs at the end.

// Manual Place ID → Generate button
document.getElementById('generate-btn').addEventListener('click', async () => {
  const placeId = document.getElementById('place-id').value.trim();
  if (!placeId) {
    setError('Please enter a Google Place ID.');
    return;
  }
  await generateFromPlaceId(placeId);
});

// Enter key in the manual Place ID input
document.getElementById('place-id').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') document.getElementById('generate-btn').click();
});

// Toggle the manual Place ID section open/closed
document.getElementById('toggle-manual-btn').addEventListener('click', () => {
  const section   = document.getElementById('manual-section');
  const btn       = document.getElementById('toggle-manual-btn');
  const isHidden  = section.classList.contains('hidden');
  section.classList.toggle('hidden');
  btn.textContent = isHidden ? 'Hide manual entry ↑' : 'Enter a Place ID manually ↓';
});

// Download button — re-generates from the stored place object so the
// downloaded file always includes the current colour/font selections.
document.getElementById('download-btn').addEventListener('click', () => {
  if (!currentPlace) return;

  const html = generateWebsiteHTML(currentPlace, customization);

  const businessName = document.getElementById('preview-title').textContent;
  const filename = businessName
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .trim() + '.html';

  downloadHTML(html, filename);
});


// ─────────────────────────────────────────────────────────────
// 12. TEMPLATE SWITCHING
// ─────────────────────────────────────────────────────────────
//
// Template changes need a full re-render (different HTML structure),
// but we already have the place data so there's no API call.
// Colour/font changes still use applyCustomizationToPreview() (CSS
// injection only) since CSS variables work across all 3 templates.

document.querySelectorAll('.template-card').forEach(card => {
  card.addEventListener('click', () => {
    currentTemplate = card.dataset.template;

    // Update active card highlight
    document.querySelectorAll('.template-card').forEach(c => c.classList.remove('active'));
    card.classList.add('active');

    // Re-render the iframe with the new template (no API call)
    if (!currentPlace) return;
    const frame = document.getElementById('preview-frame');
    frame.srcdoc = generateWebsiteHTML(currentPlace, customization);
    frame.onload = () => applyCustomizationToPreview(customization);
  });
});


// ─────────────────────────────────────────────────────────────
// 13. CUSTOMISATION PANEL CONTROLS
// ─────────────────────────────────────────────────────────────
//
// JS CONCEPT — 'input' vs 'change' events:
// `input` fires continuously as the user drags the colour picker.
// `change` fires only when they finish and close it. We use `input`
// for colours so the preview updates live while dragging, and
// `change` for the font select since there's no "in-between" state.

// About textarea — update state, counter, and iframe live as user types
document.getElementById('ctrl-about').addEventListener('input', (e) => {
  customization.aboutText = e.target.value;
  updateCharCounter(e.target.value.length);
  updateAboutInPreview(e.target.value);
});

document.getElementById('ctrl-primary').addEventListener('input', (e) => {
  customization.primary = e.target.value;
  document.getElementById('label-primary').textContent = e.target.value;
  applyCustomizationToPreview(customization);
});

document.getElementById('ctrl-accent').addEventListener('input', (e) => {
  customization.accent = e.target.value;
  document.getElementById('label-accent').textContent = e.target.value;
  applyCustomizationToPreview(customization);
});

document.getElementById('ctrl-font').addEventListener('change', (e) => {
  customization.font = e.target.value;
  applyCustomizationToPreview(customization);
});


// ─────────────────────────────────────────────────────────────
// 14. START
// ─────────────────────────────────────────────────────────────
// Load the Maps API and initialise autocomplete as soon as the
// page opens, so the search box is ready when the user starts typing.

initAutocomplete();
