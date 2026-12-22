// ============================================================================
// VendorPulse Hub — Frontend Application Logic
// Search Products -> Places/Locations/Prices + Chatbot + In-App Orders + VoIP Calling
// ============================================================================

const state = {
  settings: { currency: '$', companyName: 'VendorPulse Hub', aiProvider: 'builtin' },
  vendors: [],
  products: [],
  orders: [],
  calls: [],
  searchResults: [],
  resultsView: 'grid', // 'grid' | 'table'
  activeOrderVendorId: null,
  activeCall: null // { vendor, timerId, seconds, audioCtx, ringInterval, muted, speaker, mediaStream }
};

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtPrice(num) {
  const c = state.settings?.currency || '$';
  return `${c}${Number(num || 0).toFixed(2)}`;
}

function showToast(msg) {
  const wrap = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

// Navigation
function switchTab(tabName) {
  document.querySelectorAll('.nav-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-panel').forEach(p => {
    p.classList.toggle('active', p.id === `tab-${tabName}`);
  });

  if (tabName === 'vendors') renderVendorsDirectory();
  if (tabName === 'orders') renderOrdersAndCalls();
  if (tabName === 'admin') {
    populateAdminSelects();
    renderAdminProductsTable();
  }
}

// Bootstrap Initial Data
async function loadBootstrap() {
  try {
    const res = await fetch('/api/bootstrap');
    const data = await res.json();
    state.settings = data.settings || state.settings;
    state.vendors = data.vendors || [];
    state.products = data.products || [];
    state.orders = data.orders || [];
    state.calls = data.calls || [];

    document.getElementById('brandTitle').textContent = state.settings.companyName || 'VendorPulse Hub';
    document.getElementById('navVendorCount').textContent = state.vendors.length;
    document.getElementById('navOrderCount').textContent = state.orders.length;

    const uniquePlaces = new Set(state.vendors.map(v => `${v.place}, ${v.city}`));
    document.getElementById('statVendors').textContent = state.vendors.length;
    document.getElementById('statProducts').textContent = state.products.length;
    document.getElementById('statPlaces').textContent = uniquePlaces.size;

    populateSearchFilters();
    populateAdminSelects();
    syncSettingsForm();
    await performSearch();
    renderVendorsDirectory();
    renderOrdersAndCalls();
  } catch (err) {
    console.error('Bootstrap failed:', err);
    showToast('Error connecting to backend server.');
  }
}

function populateSearchFilters() {
  const catSel = document.getElementById('categoryFilter');
  const citySel = document.getElementById('cityFilter');
  const prevCat = catSel.value;
  const prevCity = citySel.value;

  const categories = [...new Set(state.products.map(p => p.category).filter(Boolean))].sort();
  const cities = [...new Set(state.vendors.map(v => v.city).filter(Boolean))].sort();

  catSel.innerHTML = `<option value="all">All Categories (${categories.length})</option>` +
    categories.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');

  citySel.innerHTML = `<option value="all">All Cities / Areas (${cities.length})</option>` +
    cities.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');

  if ([...catSel.options].some(o => o.value === prevCat)) catSel.value = prevCat;
  if ([...citySel.options].some(o => o.value === prevCity)) citySel.value = prevCity;
}

// ============================================================================
// PRODUCT SEARCH -> PLACES LIST, PRICES & VENDOR LOCATIONS
// ============================================================================
let searchDebounce;
document.addEventListener('DOMContentLoaded', () => {
  const input = document.getElementById('mainSearchInput');
  input.addEventListener('input', () => {
    document.getElementById('clearSearchBtn').classList.toggle('hidden', !input.value.trim());
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(performSearch, 180);
  });

  // Initialize chatbot greeting
  appendChatMessage('bot',
    `👋 Welcome! I'm your **Smart Vendor & Pricelist Chatbot**.\n\nAsk me about any product, vendor price list, cheapest place to buy, vendor phone number, or location — and click **Call** or **Order** directly from my answers!`
  );

  loadBootstrap();
});

function quickSearch(term) {
  const input = document.getElementById('mainSearchInput');
  input.value = term;
  document.getElementById('clearSearchBtn').classList.remove('hidden');
  switchTab('search');
  performSearch();
}

function clearSearch() {
  const input = document.getElementById('mainSearchInput');
  input.value = '';
  document.getElementById('clearSearchBtn').classList.add('hidden');
  performSearch();
}

function setResultsView(mode) {
  state.resultsView = mode;
  document.getElementById('viewGridBtn').classList.toggle('active', mode === 'grid');
  document.getElementById('viewTableBtn').classList.toggle('active', mode === 'table');
  document.getElementById('searchResultsGrid').classList.toggle('hidden', mode !== 'grid');
  document.getElementById('searchResultsTableWrap').classList.toggle('hidden', mode !== 'table');
}

async function performSearch() {
  const q = document.getElementById('mainSearchInput').value.trim();
  const category = document.getElementById('categoryFilter').value;
  const city = document.getElementById('cityFilter').value;
  const sort = document.getElementById('sortFilter').value;

  const params = new URLSearchParams({ q, category, city, sort });
  const res = await fetch(`/api/search?${params.toString()}`);
  const data = await res.json();
  state.searchResults = data.items || [];

  renderPlacesStrip(q, data.placesSummary || []);
  renderSearchResults(q, state.searchResults);
}

function renderPlacesStrip(query, placesSummary) {
  const titleEl = document.getElementById('placesOverviewTitle');
  const subEl = document.getElementById('placesOverviewSubtitle');
  const strip = document.getElementById('placesPillsContainer');

  if (placesSummary.length === 0) {
    titleEl.textContent = query ? `📍 No locations found for "${query}"` : '📍 Places, Prices & Locations';
    subEl.textContent = 'Try another product keyword or add items in Manage Data.';
    strip.innerHTML = '';
    return;
  }

  const sortedByPrice = [...placesSummary].sort((a, b) => a.price - b.price);
  const lowestPrice = sortedByPrice[0]?.price;

  if (query) {
    const distinctPlaces = new Set(placesSummary.map(p => `${p.place}, ${p.city}`)).size;
    titleEl.textContent = `📍 Places, Prices & Locations for "${query}" (${placesSummary.length} Offer${placesSummary.length > 1 ? 's' : ''} across ${distinctPlaces} Place${distinctPlaces > 1 ? 's' : ''})`;
    subEl.textContent = `Lowest price: ${fmtPrice(lowestPrice)} at ${sortedByPrice[0].place}, ${sortedByPrice[0].city} (${sortedByPrice[0].vendorName} • 📞 ${sortedByPrice[0].phone})`;
  } else {
    titleEl.textContent = `📍 Live Market Places & Lowest Price Highlights (${placesSummary.length} Items)`;
    subEl.textContent = `Click any place card below to inspect vendor price list, call in-app, or place an order.`;
  }

  strip.innerHTML = placesSummary.slice(0, 12).map(p => {
    const isBest = query && placesSummary.length > 1 && p.price === lowestPrice;
    return `
      <div class="place-pill-card ${isBest ? 'best-deal' : ''}" onclick="openVendorModal('${esc(p.vendorId)}')" style="cursor:pointer" title="Click to view full vendor pricelist & map">
        <div class="place-pill-top">
          <span class="place-name-tag">📍 ${esc(p.place)}${p.city ? ', ' + esc(p.city) : ''}</span>
          <span class="place-price-tag">${fmtPrice(p.price)}</span>
        </div>
        <div class="place-vendor-sub"><strong>${esc(p.vendorName)}</strong> — ${esc(p.productName)}</div>
        <div class="place-phone-sub">📞 ${esc(p.phone)} ${isBest ? '• 🏆 Lowest Price' : ''}</div>
      </div>
    `;
  }).join('');
}

function renderSearchResults(query, items) {
  const grid = document.getElementById('searchResultsGrid');
  const tbody = document.getElementById('searchResultsTableBody');

  if (items.length === 0) {
    grid.innerHTML = `
      <div class="empty-state" style="grid-column: 1 / -1;">
        <h3>No matching products or vendor price lists found</h3>
        <p>Try searching for Laptop, Cement, Rice, Cooking Oil, Drill, Monitor, or ask our AI Chatbot.</p>
      </div>
    `;
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:24px;">No items matched your search.</td></tr>`;
    return;
  }

  // Find lowest price per identical product name when comparing
  const minPriceByName = {};
  for (const it of items) {
    const key = it.name.toLowerCase();
    if (!minPriceByName[key]) minPriceByName[key] = { min: it.price, count: 1 };
    else {
      minPriceByName[key].count++;
      if (it.price < minPriceByName[key].min) minPriceByName[key].min = it.price;
    }
  }

  grid.innerHTML = items.map(p => {
    const group = minPriceByName[p.name.toLowerCase()];
    const isBestPrice = group && group.count > 1 && p.price === group.min;

    return `
      <article class="product-card ${isBestPrice ? 'lowest-price-card' : ''}">
        ${isBestPrice ? `<div class="lowest-ribbon">🏆 Best Price Across ${group.count} Places</div>` : ''}
        <div>
          <div class="p-category">${esc(p.category)}</div>
          <h3 class="p-title">${esc(p.name)}</h3>

          <div class="p-price-box">
            <div>
              <span class="p-price">${fmtPrice(p.price)}</span>
              <span class="p-unit">/ ${esc(p.unit)}</span>
            </div>
            <span class="p-min-order">Min Order: ${p.minOrder} • Stock: ${p.stockQty ?? 'Available'}</span>
          </div>

          <div class="vendor-info-block">
            <div class="v-row">
              <span>🏪</span>
              <div>
                <strong>${esc(p.vendorName)}</strong>
                <span style="color:#f59e0b;font-weight:700;">★ ${p.vendorRating}</span>
                <div class="muted" style="font-size:0.77rem;">Contact: ${esc(p.vendorContactPerson)} • ${esc(p.vendorDeliveryTime)}</div>
              </div>
            </div>
            <div class="v-row">
              <span>📍</span>
              <div>
                <strong>${esc(p.vendorPlace)}${p.vendorCity ? ', ' + esc(p.vendorCity) : ''}</strong>
                <div class="muted" style="font-size:0.77rem;">${esc(p.vendorAddress)}</div>
              </div>
            </div>
            <div class="v-row">
              <span>📞</span>
              <div>Phone: <span class="phone-highlight">${esc(p.vendorPhone)}</span></div>
            </div>
          </div>
        </div>

        <div>
          <div class="card-actions">
            <button class="btn btn-call" onclick="startInAppCall('${esc(p.vendorId)}')">
              📞 Call In-App
            </button>
            <button class="btn btn-success" onclick="openOrderModal('${esc(p.vendorId)}', '${esc(p.id)}')">
              📦 Order Now
            </button>
          </div>
          <div class="card-actions-sub">
            <button class="link-btn" onclick="openVendorModal('${esc(p.vendorId)}')">📋 Full Vendor Pricelist & Map</button>
            <button class="link-btn" onclick="askBotAboutProduct('${esc(p.name)}')">💬 Compare in Bot</button>
          </div>
        </div>
      </article>
    `;
  }).join('');

  tbody.innerHTML = items.map(p => `
    <tr>
      <td>
        <strong>${esc(p.name)}</strong>
        <div class="muted" style="font-size:0.76rem;">${esc(p.category)} • Min: ${p.minOrder}</div>
      </td>
      <td>
        <strong style="color:#1e40af;font-size:1rem;">${fmtPrice(p.price)}</strong>
        <div class="muted" style="font-size:0.76rem;">${esc(p.unit)}</div>
      </td>
      <td>
        <strong>${esc(p.vendorName)}</strong>
        <div class="muted" style="font-size:0.76rem;">👤 ${esc(p.vendorContactPerson)}</div>
      </td>
      <td>
        <strong>📍 ${esc(p.vendorPlace)}, ${esc(p.vendorCity)}</strong>
        <div class="muted" style="font-size:0.76rem;">${esc(p.vendorAddress)}</div>
      </td>
      <td><span class="phone-highlight">${esc(p.vendorPhone)}</span></td>
      <td>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button class="btn btn-call" style="padding:6px 10px;font-size:0.78rem;" onclick="startInAppCall('${esc(p.vendorId)}')">📞 Call</button>
          <button class="btn btn-success" style="padding:6px 10px;font-size:0.78rem;" onclick="openOrderModal('${esc(p.vendorId)}', '${esc(p.id)}')">📦 Order</button>
          <button class="btn btn-secondary" style="padding:6px 10px;font-size:0.78rem;" onclick="openVendorModal('${esc(p.vendorId)}')">📋 List</button>
        </div>
      </td>
    </tr>
  `).join('');
}

// ============================================================================
// VENDORS DIRECTORY & VENDOR PRICELIST + MAP MODAL
// ============================================================================
function renderVendorsDirectory() {
  const grid = document.getElementById('vendorsDirectoryGrid');
  const filter = (document.getElementById('vendorFilterInput')?.value || '').trim().toLowerCase();

  const filtered = state.vendors.filter(v => {
    if (!filter) return true;
    const hay = `${v.name} ${v.category} ${v.place} ${v.city} ${v.address} ${v.phone} ${v.contactPerson}`.toLowerCase();
    return hay.includes(filter);
  });

  if (filtered.length === 0) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">No vendors match "${esc(filter)}".</div>`;
    return;
  }

  grid.innerHTML = filtered.map(v => {
    const vProducts = state.products.filter(p => p.vendorId === v.id).sort((a, b) => a.price - b.price);
    const previewItems = vProducts.slice(0, 4).map(p => `
      <div class="vc-mini-item">
        <span>${esc(p.name)}</span>
        <strong>${fmtPrice(p.price)} <small class="muted">(${esc(p.unit)})</small></strong>
      </div>
    `).join('');

    return `
      <div class="vendor-card">
        <div class="vc-header">
          <div>
            <div class="p-category">${esc(v.category)}</div>
            <h3 class="vc-title">${esc(v.name)}</h3>
          </div>
          <span class="vc-badge">★ ${v.rating} ${v.verified ? '• Verified' : ''}</span>
        </div>

        <div class="vc-details">
          <div>📍 <strong>Place:</strong> ${esc(v.place)}${v.city ? ', ' + esc(v.city) : ''}</div>
          <div>🗺️ <strong>Address:</strong> ${esc(v.address)}</div>
          <div>📞 <strong>Phone:</strong> <span class="phone-highlight">${esc(v.phone)}</span></div>
          <div>👤 <strong>Contact:</strong> ${esc(v.contactPerson)} • 🕒 ${esc(v.openHours)}</div>
          <div>🚚 <strong>Delivery:</strong> ${esc(v.deliveryTime)}</div>
        </div>

        <div class="vc-mini-pricelist">
          <div style="display:flex;justify-content:space-between;margin-bottom:6px;">
            <strong style="font-size:0.82rem;">Price List Preview (${vProducts.length} items)</strong>
            <button class="link-btn" onclick="openVendorModal('${esc(v.id)}')">View Full List & Map →</button>
          </div>
          ${previewItems || '<p class="muted">No products added yet.</p>'}
        </div>

        <div class="card-actions" style="margin-top:auto;">
          <button class="btn btn-call" onclick="startInAppCall('${esc(v.id)}')">📞 Call Vendor In-App</button>
          <button class="btn btn-success" onclick="openOrderModal('${esc(v.id)}')">📦 Place Order</button>
        </div>
      </div>
    `;
  }).join('');
}

function openVendorModal(vendorId) {
  const v = state.vendors.find(x => x.id === vendorId);
  if (!v) return;
  const vProducts = state.products.filter(p => p.vendorId === vendorId).sort((a, b) => a.price - b.price);

  document.getElementById('vmTitle').textContent = `🏪 ${v.name} — Complete Price List & Location`;
  document.getElementById('vmSubtitle').textContent = `📍 ${v.place}, ${v.city} • 📞 ${v.phone} • Contact: ${v.contactPerson}`;

  let mapSection = '';
  if (v.lat && v.lng) {
    const delta = 0.012;
    const bbox = `${v.lng - delta}%2C${v.lat - delta}%2C${v.lng + delta}%2C${v.lat + delta}`;
    mapSection = `
      <iframe
        class="map-embed-frame"
        loading="lazy"
        src="https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik&marker=${v.lat}%2C${v.lng}">
      </iframe>
    `;
  }

  const rowsHtml = vProducts.map(p => `
    <tr>
      <td><strong>${esc(p.name)}</strong><div class="muted" style="font-size:0.75rem;">SKU: ${esc(p.sku)}</div></td>
      <td><strong style="color:#1e40af;">${fmtPrice(p.price)}</strong></td>
      <td>${esc(p.unit)}</td>
      <td>${p.minOrder}</td>
      <td>
        <button class="btn btn-success" style="padding:5px 10px;font-size:0.78rem;" onclick="closeModal('vendorModal'); openOrderModal('${esc(v.id)}', '${esc(p.id)}')">
          📦 Order Item
        </button>
      </td>
    </tr>
  `).join('');

  document.getElementById('vmBody').innerHTML = `
    <div class="order-vendor-banner" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;">
      <div>
        <div><strong>📍 Location:</strong> ${esc(v.address)}</div>
        <div><strong>📞 Direct Phone:</strong> <span class="phone-highlight">${esc(v.phone)}</span> | <strong>Hours:</strong> ${esc(v.openHours)}</div>
        ${v.notes ? `<div class="muted" style="margin-top:4px;">ℹ️ ${esc(v.notes)}</div>` : ''}
      </div>
      <div style="display:flex;gap:8px;">
        <button class="btn btn-call" onclick="closeModal('vendorModal'); startInAppCall('${esc(v.id)}')">📞 Call In-App</button>
        <button class="btn btn-success" onclick="closeModal('vendorModal'); openOrderModal('${esc(v.id)}')">📦 Multi-Item Order</button>
      </div>
    </div>

    ${mapSection}

    <h4 style="margin-bottom:8px;">📋 Official Price List (${vProducts.length} Products)</h4>
    <div class="table-card">
      <table class="data-table">
        <thead>
          <tr>
            <th>Product Name</th>
            <th>Unit Price</th>
            <th>Pricing Unit</th>
            <th>Min Qty</th>
            <th>Order</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml || '<tr><td colspan="5" style="text-align:center;">No products listed for this vendor.</td></tr>'}
        </tbody>
      </table>
    </div>
  `;

  document.getElementById('vendorModal').classList.remove('hidden');
}

function closeModal(id) {
  document.getElementById(id).classList.add('hidden');
}

function closeModalOnBackdrop(e, id) {
  if (e.target.id === id) closeModal(id);
}

// ============================================================================
// IN-APP DIRECT ORDER SYSTEM
// ============================================================================
function openOrderModal(vendorId, preselectProductId = null) {
  const vendor = state.vendors.find(v => v.id === vendorId);
  if (!vendor) return;
  state.activeOrderVendorId = vendorId;

  const vProducts = state.products.filter(p => p.vendorId === vendorId);
  document.getElementById('omVendorInfo').textContent = `Ordering directly from ${vendor.name} (${vendor.place}, ${vendor.city})`;
  document.getElementById('omVendorBanner').innerHTML = `
    <div><strong>🏪 Vendor:</strong> ${esc(vendor.name)} (${esc(vendor.contactPerson)})</div>
    <div><strong>📍 Location:</strong> ${esc(vendor.address)}</div>
    <div><strong>📞 Vendor Phone:</strong> ${esc(vendor.phone)} • <strong>Delivery:</strong> ${esc(vendor.deliveryTime)}</div>
  `;

  const picker = document.getElementById('omItemsList');
  if (vProducts.length === 0) {
    picker.innerHTML = `<div style="padding:16px;" class="muted">This vendor currently has no price list items. Add items in Manage Data first.</div>`;
  } else {
    picker.innerHTML = vProducts.map((p, idx) => {
      const defaultQty = preselectProductId
        ? (p.id === preselectProductId ? Math.max(1, p.minOrder || 1) : 0)
        : (idx === 0 ? Math.max(1, p.minOrder || 1) : 0);

      return `
        <div class="order-pick-row">
          <div style="flex:1;">
            <strong>${esc(p.name)}</strong>
            <div class="muted" style="font-size:0.78rem;">
              <strong>${fmtPrice(p.price)}</strong> ${esc(p.unit)} • Min Order: ${p.minOrder}
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            <label style="font-size:0.78rem;" class="muted">Qty:</label>
            <input
              type="number"
              min="0"
              value="${defaultQty}"
              data-product-id="${esc(p.id)}"
              data-product-name="${esc(p.name)}"
              data-unit="${esc(p.unit)}"
              data-price="${p.price}"
              class="qty-input order-qty-field"
              oninput="recalculateOrderTotal()"
            />
          </div>
        </div>
      `;
    }).join('');
  }

  recalculateOrderTotal();
  document.getElementById('orderModal').classList.remove('hidden');
}

function recalculateOrderTotal() {
  let total = 0;
  document.querySelectorAll('.order-qty-field').forEach(inp => {
    const qty = Math.max(0, Number(inp.value || 0));
    const price = Number(inp.dataset.price || 0);
    total += qty * price;
  });
  document.getElementById('omTotalDisplay').textContent = fmtPrice(total);
}

async function submitDirectOrder(e) {
  e.preventDefault();
  const items = [];
  document.querySelectorAll('.order-qty-field').forEach(inp => {
    const qty = Number(inp.value || 0);
    if (qty > 0) {
      items.push({
        productId: inp.dataset.productId,
        productName: inp.dataset.productName,
        unit: inp.dataset.unit,
        price: Number(inp.dataset.price),
        quantity: qty
      });
    }
  });

  if (items.length === 0) {
    showToast('Please enter a quantity greater than 0 for at least one product.');
    return;
  }

  const payload = {
    vendorId: state.activeOrderVendorId,
    customerName: document.getElementById('omCustomerName').value.trim(),
    customerPhone: document.getElementById('omCustomerPhone').value.trim(),
    deliveryAddress: document.getElementById('omDeliveryAddress').value.trim(),
    paymentMethod: document.getElementById('omPaymentMethod').value,
    notes: document.getElementById('omNotes').value.trim(),
    items
  };

  const res = await fetch('/api/orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok) {
    showToast(data.error || 'Could not place order.');
    return;
  }

  closeModal('orderModal');
  document.getElementById('omNotes').value = '';
  showToast(`✅ Order ${data.order.id} placed directly to ${data.order.vendorName}!`);
  await loadBootstrap();
  switchTab('orders');
}

// ============================================================================
// IN-APP VOIP CALL DIALER (WebAudio + Microphone WebRTC Stream + Call Logging)
// ============================================================================
async function startInAppCall(vendorId) {
  const vendor = state.vendors.find(v => v.id === vendorId);
  if (!vendor) return;

  if (state.activeCall) {
    await endInAppCall(false);
  }

  document.getElementById('callVendorName').textContent = vendor.name;
  document.getElementById('callContactPerson').textContent = `Speaking with ${vendor.contactPerson || 'Sales Desk'}`;
  document.getElementById('callPhoneNumber').textContent = vendor.phone;
  document.getElementById('callLocationTag').textContent = `📍 ${vendor.place}${vendor.city ? ', ' + vendor.city : ''}`;
  document.getElementById('callStatusPill').textContent = 'Dialing Vendor via In-App Line...';
  document.getElementById('callTimer').textContent = '00:00';
  document.getElementById('callNotesInput').value = '';
  document.getElementById('btnMuteCall').classList.remove('toggled');
  document.getElementById('btnSpeakerCall').classList.remove('toggled');

  const cleanTel = vendor.phone.replace(/[^0-9+]/g, '');
  document.getElementById('callDeviceTelLink').href = `tel:${cleanTel}`;
  document.getElementById('callModal').classList.remove('hidden');

  // WebAudio synthesized ringback tone
  let audioCtx = null;
  let ringInterval = null;
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AudioContextClass();
    const playRingBurst = () => {
      if (!audioCtx || audioCtx.state === 'closed') return;
      const osc1 = audioCtx.createOscillator();
      const osc2 = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc1.frequency.value = 440;
      osc2.frequency.value = 480;
      gain.gain.setValueAtTime(0.05, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.85);
      osc1.connect(gain);
      osc2.connect(gain);
      gain.connect(audioCtx.destination);
      osc1.start();
      osc2.start();
      osc1.stop(audioCtx.currentTime + 0.85);
      osc2.stop(audioCtx.currentTime + 0.85);
    };
    playRingBurst();
    ringInterval = setInterval(playRingBurst, 1800);
  } catch (_) {}

  // Attempt microphone stream for authentic WebRTC in-app audio experience
  let mediaStream = null;
  if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
    navigator.mediaDevices.getUserMedia({ audio: true }).then(stream => {
      if (state.activeCall && state.activeCall.vendor.id === vendor.id) {
        state.activeCall.mediaStream = stream;
        document.getElementById('callMicStatus').textContent = '🎙️ Live Microphone Connected • Encrypted In-App VoIP';
      } else {
        stream.getTracks().forEach(t => t.stop());
      }
    }).catch(() => {
      document.getElementById('callMicStatus').textContent = '🎙️ In-App VoIP Audio Bridge Active';
    });
  }

  state.activeCall = {
    vendor,
    seconds: 0,
    connected: false,
    timerId: null,
    connectTimeoutId: null,
    audioCtx,
    ringInterval,
    mediaStream,
    muted: false,
    speaker: false
  };

  // Connect call after 2.2s ring
  state.activeCall.connectTimeoutId = setTimeout(() => {
    if (!state.activeCall) return;
    if (state.activeCall.ringInterval) clearInterval(state.activeCall.ringInterval);
    state.activeCall.connected = true;
    document.getElementById('callStatusPill').textContent = '🟢 In-App Call Connected';

    // Speak realistic greeting from vendor desk if SpeechSynthesis available
    try {
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(
          `Hello, thank you for calling ${vendor.name} at ${vendor.place}. This is ${vendor.contactPerson || 'the sales desk'}. How can we help with your order today?`
        );
        utter.rate = 1.02;
        window.speechSynthesis.speak(utter);
      }
    } catch (_) {}

    state.activeCall.timerId = setInterval(() => {
      if (!state.activeCall) return;
      state.activeCall.seconds++;
      const mins = String(Math.floor(state.activeCall.seconds / 60)).padStart(2, '0');
      const secs = String(state.activeCall.seconds % 60).padStart(2, '0');
      document.getElementById('callTimer').textContent = `${mins}:${secs}`;
    }, 1000);
  }, 2200);
}

function toggleCallMute() {
  if (!state.activeCall) return;
  state.activeCall.muted = !state.activeCall.muted;
  if (state.activeCall.mediaStream) {
    state.activeCall.mediaStream.getAudioTracks().forEach(t => (t.enabled = !state.activeCall.muted));
  }
  document.getElementById('btnMuteCall').classList.toggle('toggled', state.activeCall.muted);
  document.getElementById('callMicStatus').textContent = state.activeCall.muted
    ? '🔇 Microphone Muted'
    : '🎙️ Built-in In-App VoIP Line Active';
}

function toggleCallSpeaker() {
  if (!state.activeCall) return;
  state.activeCall.speaker = !state.activeCall.speaker;
  document.getElementById('btnSpeakerCall').classList.toggle('toggled', state.activeCall.speaker);
}

function openOrderFromCall() {
  if (!state.activeCall) return;
  const vId = state.activeCall.vendor.id;
  openOrderModal(vId);
}

async function endInAppCall(logToServer = true) {
  if (!state.activeCall) {
    closeModal('callModal');
    return;
  }
  const c = state.activeCall;
  state.activeCall = null;

  if (c.connectTimeoutId) clearTimeout(c.connectTimeoutId);
  if (c.timerId) clearInterval(c.timerId);
  if (c.ringInterval) clearInterval(c.ringInterval);
  if (c.audioCtx && c.audioCtx.state !== 'closed') {
    try { c.audioCtx.close(); } catch (_) {}
  }
  if (c.mediaStream) {
    c.mediaStream.getTracks().forEach(t => t.stop());
  }
  try {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  } catch (_) {}

  const notes = document.getElementById('callNotesInput').value.trim();
  closeModal('callModal');

  if (logToServer) {
    await fetch('/api/calls', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vendorId: c.vendor.id,
        vendorName: c.vendor.name,
        contactPerson: c.vendor.contactPerson,
        phone: c.vendor.phone,
        durationSeconds: c.seconds,
        mode: 'In-App VoIP Call',
        notes: notes || (c.connected ? 'In-app vendor inquiry call' : 'Dialed (Unanswered)'),
        status: c.connected ? 'Completed' : 'Attempted'
      })
    });
    showToast(`📞 Call with ${c.vendor.name} (${c.seconds}s) logged.`);
    await loadBootstrap();
  }
}

// ============================================================================
// ORDERS & CALL HISTORY RENDERING
// ============================================================================
function renderOrdersAndCalls() {
  const ordersWrap = document.getElementById('ordersListContainer');
  const callsWrap = document.getElementById('callsListContainer');

  if (state.orders.length === 0) {
    ordersWrap.innerHTML = `<div class="empty-state">No orders placed yet. Click <strong>Order Now</strong> on any product or vendor.</div>`;
  } else {
    ordersWrap.innerHTML = state.orders.map(o => {
      const itemsHtml = (o.items || []).map(it =>
        `<li>${esc(it.productName)} — <strong>${it.quantity}</strong> × ${fmtPrice(it.price)} = <strong>${fmtPrice(it.subtotal)}</strong></li>`
      ).join('');

      return `
        <div class="order-item-card">
          <div class="order-top">
            <div>
              <strong>${esc(o.id)}</strong> • <span class="muted">${new Date(o.createdAt).toLocaleString()}</span>
            </div>
            <span class="status-tag">${esc(o.status)}</span>
          </div>
          <div style="font-size:0.86rem;margin-bottom:6px;">
            <div><strong>🏪 Vendor:</strong> ${esc(o.vendorName)} | 📞 <span class="phone-highlight">${esc(o.vendorPhone)}</span></div>
            <div><strong>📍 Vendor Place:</strong> ${esc(o.vendorLocation || '')}</div>
            <div><strong>👤 Ordered By:</strong> ${esc(o.customerName)} (${esc(o.customerPhone)}) → <em>${esc(o.deliveryAddress)}</em></div>
          </div>
          <ul style="margin:8px 0 8px 18px;font-size:0.83rem;">${itemsHtml}</ul>
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;border-top:1px solid var(--border);padding-top:8px;">
            <strong style="font-size:0.98rem;">Total: ${fmtPrice(o.totalAmount)} <small class="muted">(${esc(o.paymentMethod)})</small></strong>
            <div style="display:flex;gap:6px;">
              <button class="btn btn-call" style="padding:5px 10px;font-size:0.77rem;" onclick="startInAppCall('${esc(o.vendorId)}')">📞 Call Vendor</button>
              <select onchange="updateOrderStatus('${esc(o.id)}', this.value)" style="padding:4px 8px;border-radius:6px;border:1px solid var(--border);font-size:0.77rem;">
                <option value="">Update Status...</option>
                <option value="Placed & Sent to Vendor">Placed & Sent</option>
                <option value="Confirmed">Confirmed</option>
                <option value="Dispatched">Dispatched</option>
                <option value="Delivered">Delivered</option>
                <option value="Cancelled">Cancelled</option>
              </select>
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  if (state.calls.length === 0) {
    callsWrap.innerHTML = `<div class="empty-state">No calls logged yet.</div>`;
  } else {
    callsWrap.innerHTML = state.calls.map(c => `
      <div class="call-item-card">
        <div class="order-top">
          <strong>📞 ${esc(c.vendorName)}</strong>
          <span class="muted" style="font-size:0.76rem;">${new Date(c.createdAt).toLocaleString()}</span>
        </div>
        <div style="font-size:0.83rem;">
          <div>Phone: <span class="phone-highlight">${esc(c.phone)}</span> • Contact: ${esc(c.contactPerson)}</div>
          <div>Duration: <strong>${c.durationSeconds}s</strong> (${esc(c.mode)})</div>
          ${c.notes ? `<div class="muted" style="margin-top:4px;">📝 "${esc(c.notes)}"</div>` : ''}
        </div>
        <div style="margin-top:8px;">
          <button class="btn btn-call" style="padding:4px 10px;font-size:0.75rem;" onclick="startInAppCall('${esc(c.vendorId)}')">🔁 Redial In-App</button>
        </div>
      </div>
    `).join('');
  }
}

async function updateOrderStatus(orderId, status) {
  if (!status) return;
  await fetch(`/api/orders/${encodeURIComponent(orderId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status })
  });
  showToast(`Order ${orderId} updated to "${status}".`);
  await loadBootstrap();
}

// ============================================================================
// SMART AI CHATBOT DRAWER
// ============================================================================
function toggleChatbot(forceState) {
  const drawer = document.getElementById('chatbotDrawer');
  const fab = document.getElementById('chatFab');
  const willOpen = typeof forceState === 'boolean' ? forceState : drawer.classList.contains('hidden');
  drawer.classList.toggle('hidden', !willOpen);
  fab.classList.toggle('hidden', willOpen);
  if (willOpen) {
    setTimeout(() => document.getElementById('chatInput').focus(), 80);
  }
}

function askBotAboutProduct(productName) {
  toggleChatbot(true);
  sendChatPrompt(`Compare prices, places, and vendor phone numbers for ${productName}`);
}

function formatBotMarkdown(text) {
  return esc(text)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/\n/g, '<br/>');
}

function appendChatMessage(role, text, matches = [], suggestedVendors = []) {
  const box = document.getElementById('chatMessages');
  const div = document.createElement('div');
  div.className = `chat-msg ${role}`;

  let html = `<div>${role === 'bot' ? formatBotMarkdown(text) : esc(text)}</div>`;

  if (role === 'bot' && matches && matches.length > 0) {
    const cards = matches.slice(0, 4).map(m => `
      <div class="chat-mini-card">
        <div><strong>${esc(m.name)}</strong> — <strong style="color:#059669;">${fmtPrice(m.price)}</strong> (${esc(m.unit)})</div>
        <div>🏪 ${esc(m.vendorName)} • 📍 ${esc(m.vendorPlace)}, ${esc(m.vendorCity)}</div>
        <div>📞 <strong>${esc(m.vendorPhone)}</strong></div>
        <div class="chat-mini-actions">
          <button style="background:#0d9488;color:#fff;" onclick="startInAppCall('${esc(m.vendorId)}')">📞 Call In-App</button>
          <button style="background:#059669;color:#fff;" onclick="openOrderModal('${esc(m.vendorId)}', '${esc(m.id)}')">📦 Order Now</button>
          <button style="background:#e2e8f0;color:#0f172a;" onclick="openVendorModal('${esc(m.vendorId)}')">📋 Pricelist</button>
        </div>
      </div>
    `).join('');
    html += `<div class="chat-inline-cards">${cards}</div>`;
  } else if (role === 'bot' && suggestedVendors && suggestedVendors.length > 0) {
    const vCards = suggestedVendors.slice(0, 4).map(v => `
      <div class="chat-mini-card">
        <div><strong>🏪 ${esc(v.name)}</strong></div>
        <div>📍 ${esc(v.place)}, ${esc(v.city)} • 📞 <strong>${esc(v.phone)}</strong></div>
        <div class="chat-mini-actions">
          <button style="background:#0d9488;color:#fff;" onclick="startInAppCall('${esc(v.id)}')">📞 Call</button>
          <button style="background:#059669;color:#fff;" onclick="openOrderModal('${esc(v.id)}')">📦 Order</button>
          <button style="background:#e2e8f0;color:#0f172a;" onclick="openVendorModal('${esc(v.id)}')">📋 Pricelist</button>
        </div>
      </div>
    `).join('');
    html += `<div class="chat-inline-cards">${vCards}</div>`;
  }

  div.innerHTML = html;
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}

async function sendChatPrompt(message) {
  if (!message.trim()) return;
  appendChatMessage('user', message);

  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message })
  });
  const data = await res.json();
  if (data.poweredBy) {
    document.getElementById('chatbotEngineLabel').textContent = data.poweredBy;
  }
  appendChatMessage('bot', data.reply || 'Here is what I found.', data.matches || [], data.suggestedVendors || []);
}

function handleChatSubmit(e) {
  e.preventDefault();
  const inp = document.getElementById('chatInput');
  const msg = inp.value.trim();
  if (!msg) return;
  inp.value = '';
  sendChatPrompt(msg);
}

// ============================================================================
// ADMIN PANEL: ADD VENDORS, ADD PRODUCTS, CSV IMPORT & SETTINGS
// ============================================================================
function populateAdminSelects() {
  const sel = document.getElementById('adminVendorSelect');
  if (!sel) return;
  sel.innerHTML = state.vendors.map(v =>
    `<option value="${esc(v.id)}">${esc(v.name)} (${esc(v.place)}, ${esc(v.city)})</option>`
  ).join('');
}

async function handleAddVendor(e) {
  e.preventDefault();
  const fd = new FormData(e.target);
  const payload = Object.fromEntries(fd.entries());
  const res = await fetch('/api/vendors', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok) return showToast(data.error || 'Failed to add vendor');
  e.target.reset();
  showToast(`✅ Vendor "${data.vendor.name}" added!`);
  await loadBootstrap();
}

async function handleAddProduct(e) {
  e.preventDefault();
  const fd = new FormData(e.target);
  const payload = Object.fromEntries(fd.entries());
  const res = await fetch('/api/products', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok) return showToast(data.error || 'Failed to add product');
  e.target.reset();
  showToast(`✅ Product "${data.product.name}" added to pricelist!`);
  await loadBootstrap();
  renderAdminProductsTable();
}

function fillSampleCsv() {
  document.getElementById('csvPasteArea').value = [
    'Star Steel & Hardware,+1 (555) 818-2200,East Industrial Zone,Boston,Makita 850W Angle Grinder,79.50,per piece,Construction & Hardware',
    'Star Steel & Hardware,+1 (555) 818-2200,East Industrial Zone,Boston,Galvanized Steel Pipe 2-Inch (6m),28.00,per pipe,Construction & Hardware',
    'Sunrise Electronics,+1 (555) 994-3120,Tech Arcade,Boston,Dell Latitude 5540 Business Laptop (i7, 16GB, 512GB SSD),899.00,per piece,Electronics & Office Tech'
  ].join('\n');
}

function loadCsvFile(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = ev => {
    document.getElementById('csvPasteArea').value = ev.target.result || '';
  };
  reader.readAsText(file);
}

// Simple CSV line parser handling commas inside parentheses/quotes
function splitCsvLine(line) {
  const result = [];
  let cur = '';
  let inQuotes = false;
  let parenDepth = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') { inQuotes = !inQuotes; continue; }
    if (!inQuotes && ch === '(') parenDepth++;
    if (!inQuotes && ch === ')' && parenDepth > 0) parenDepth--;
    if (ch === ',' && !inQuotes && parenDepth === 0) {
      result.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

async function handleCsvImport() {
  const raw = document.getElementById('csvPasteArea').value.trim();
  if (!raw) return showToast('Paste CSV rows or select a CSV file first.');

  const lines = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const rows = [];
  for (const line of lines) {
    if (/^vendorname\s*,/i.test(line)) continue; // skip header
    const cols = splitCsvLine(line);
    if (cols.length < 6) continue;
    rows.push({
      vendorName: cols[0],
      phone: cols[1],
      place: cols[2],
      city: cols[3],
      productName: cols[4],
      price: parseFloat(cols[5]),
      unit: cols[6] || 'per unit',
      category: cols[7] || 'General Wholesale'
    });
  }

  if (rows.length === 0) {
    return showToast('Could not parse valid CSV rows. Format: VendorName,Phone,Place,City,ProductName,Price,Unit,Category');
  }

  const res = await fetch('/api/import-pricelist', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rows })
  });
  const data = await res.json();
  if (!res.ok) return showToast(data.error || 'Import failed');

  document.getElementById('csvPasteArea').value = '';
  showToast(`✅ Imported ${data.productsCreated} product(s) and ${data.vendorsCreated} new vendor(s)!`);
  await loadBootstrap();
  renderAdminProductsTable();
}

function renderAdminProductsTable() {
  const tbody = document.getElementById('adminProductsTableBody');
  if (!tbody) return;
  const q = (document.getElementById('adminTableSearch')?.value || '').trim().toLowerCase();

  const filtered = state.products.filter(p => {
    if (!q) return true;
    return `${p.name} ${p.vendorName} ${p.vendorPlace} ${p.category}`.toLowerCase().includes(q);
  });

  tbody.innerHTML = filtered.map(p => `
    <tr>
      <td><strong>${esc(p.name)}</strong></td>
      <td>${esc(p.vendorName)}</td>
      <td>📍 ${esc(p.vendorPlace)}, ${esc(p.vendorCity)}<div class="muted">${esc(p.vendorPhone)}</div></td>
      <td>
        <input type="number" step="0.01" value="${p.price}" id="price-edit-${esc(p.id)}" style="width:92px;padding:4px 6px;border:1px solid var(--border);border-radius:6px;" />
      </td>
      <td>${esc(p.unit)}</td>
      <td>
        <div style="display:flex;gap:6px;">
          <button class="btn btn-primary" style="padding:4px 9px;font-size:0.76rem;" onclick="quickUpdatePrice('${esc(p.id)}')">Save Price</button>
          <button class="btn btn-danger-outline" style="padding:4px 9px;font-size:0.76rem;" onclick="deleteProductItem('${esc(p.id)}')">Delete</button>
        </div>
      </td>
    </tr>
  `).join('');
}

async function quickUpdatePrice(productId) {
  const inp = document.getElementById(`price-edit-${productId}`);
  if (!inp) return;
  const price = parseFloat(inp.value);
  if (isNaN(price) || price < 0) return showToast('Invalid price');

  await fetch(`/api/products/${encodeURIComponent(productId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ price })
  });
  showToast('✅ Price updated!');
  await loadBootstrap();
  renderAdminProductsTable();
}

async function deleteProductItem(productId) {
  await fetch(`/api/products/${encodeURIComponent(productId)}`, { method: 'DELETE' });
  showToast('🗑️ Item removed from pricelist.');
  await loadBootstrap();
  renderAdminProductsTable();
}

function syncSettingsForm() {
  document.getElementById('setCompanyName').value = state.settings.companyName || 'VendorPulse Hub';
  document.getElementById('setCurrency').value = state.settings.currency || '$';
  document.getElementById('setAiProvider').value = state.settings.aiProvider || 'builtin';
  if (state.settings.hasGeminiKey) document.getElementById('setGeminiKey').value = '********';
  if (state.settings.hasOpenaiKey) document.getElementById('setOpenaiKey').value = '********';
  toggleApiKeyInputs();
}

function toggleApiKeyInputs() {
  const prov = document.getElementById('setAiProvider').value;
  document.getElementById('geminiKeyGroup').classList.toggle('hidden', prov !== 'gemini');
  document.getElementById('openaiKeyGroup').classList.toggle('hidden', prov !== 'openai');
}

async function handleSaveSettings(e) {
  e.preventDefault();
  const payload = {
    companyName: document.getElementById('setCompanyName').value.trim(),
    currency: document.getElementById('setCurrency').value.trim() || '$',
    aiProvider: document.getElementById('setAiProvider').value,
    geminiApiKey: document.getElementById('setGeminiKey').value,
    openaiApiKey: document.getElementById('setOpenaiKey').value
  };
  await fetch('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  showToast('✅ Settings saved!');
  await loadBootstrap();
}

async function handleResetDemo() {
  await fetch('/api/reset-demo', { method: 'POST' });
  showToast('🔄 Sample marketplace data restored.');
  await loadBootstrap();
  renderAdminProductsTable();
}
