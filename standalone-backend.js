// ============================================================================
// Standalone Browser Backend Adapter (LocalStorage DB + Smart Chatbot + CRUD)
// Allows VendorPulse Hub to be published directly as a static frontend web app!
// ============================================================================
(function () {
  const STORAGE_KEY = 'vendorpulse_hub_db_v1';
  const originalFetch = window.fetch.bind(window);

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function readDB() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    const initial = clone(window.VENDORPULSE_SEED_DB || {
      settings: { currency: '$', companyName: 'VendorPulse Hub', aiProvider: 'builtin', geminiApiKey: '', openaiApiKey: '' },
      vendors: [],
      products: [],
      orders: [],
      calls: []
    });
    writeDB(initial);
    return initial;
  }

  function writeDB(db) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
    } catch (e) {
      console.error('LocalStorage save failed:', e);
    }
  }

  function enrichProducts(db) {
    const vendorMap = {};
    for (const v of db.vendors) vendorMap[v.id] = v;
    return db.products.map(p => {
      const v = vendorMap[p.vendorId] || {};
      return {
        ...p,
        vendorName: v.name || 'Unknown Vendor',
        vendorPhone: v.phone || 'N/A',
        vendorWhatsapp: v.whatsapp || '',
        vendorEmail: v.email || '',
        vendorPlace: v.place || 'Unknown Area',
        vendorCity: v.city || '',
        vendorAddress: v.address || '',
        vendorRating: v.rating || 4.5,
        vendorVerified: !!v.verified,
        vendorDeliveryTime: v.deliveryTime || 'Standard',
        vendorOpenHours: v.openHours || '9 AM - 6 PM',
        vendorContactPerson: v.contactPerson || 'Sales Desk',
        vendorLat: v.lat || null,
        vendorLng: v.lng || null
      };
    });
  }

  function runSmartBuiltinChatbot(message, db) {
    const rawMsg = (message || '').trim();
    const q = rawMsg.toLowerCase();
    const currency = db.settings?.currency || '$';
    const enriched = enrichProducts(db);

    if (!q) {
      return {
        reply: 'Hello! Ask me about any product, vendor price list, cheapest place to buy, vendor phone numbers, or locations.',
        matches: [],
        suggestedVendors: []
      };
    }

    if (/^(hi|hello|hey|good morning|good evening|help|what can you do|start)\b/i.test(q) && q.split(/\s+/).length <= 5) {
      const categories = [...new Set(db.vendors.map(v => v.category))];
      return {
        reply: `Hi there! I'm the **${db.settings?.companyName || 'VendorPulse'} Smart Assistant**.\n\nYou can ask me anything like:\n• *"Where can I find Dell laptops and what are the prices?"*\n• *"Who sells the cheapest cement or drill?"*\n• *"Show me price list and phone number of Metro Wholesale"*\n• *"Find cooking oil or basmati rice prices"*\n\nWe currently track **${db.vendors.length} vendors** and **${db.products.length} price-list items** across: ${categories.join(', ')}.`,
        matches: [],
        suggestedVendors: []
      };
    }

    if (/\b(all vendors|list vendors|show vendors|how many vendors|vendor list|suppliers list)\b/i.test(q)) {
      const lines = db.vendors.map(v => {
        const count = db.products.filter(p => p.vendorId === v.id).length;
        return `• **${v.name}** — 📍 ${v.place}, ${v.city} | 📞 ${v.phone} (${count} items)`;
      });
      return {
        reply: `Here are all **${db.vendors.length} registered vendors** in the system:\n\n${lines.join('\n')}\n\nClick **Call** or **Order** on any card below!`,
        matches: [],
        suggestedVendors: db.vendors
      };
    }

    if (/\b(my order|order status|recent order|orders|ord-\d+)\b/i.test(q)) {
      const ordMatch = q.match(/ord-\d+/i);
      if (ordMatch) {
        const targetId = ordMatch[0].toUpperCase();
        const ord = db.orders.find(o => o.id.toUpperCase() === targetId);
        if (ord) {
          return {
            reply: `📦 **Order ${ord.id}**\n• **Status:** ${ord.status}\n• **Vendor:** ${ord.vendorName} (📞 ${ord.vendorPhone})\n• **Total:** ${currency}${Number(ord.totalAmount).toFixed(2)}\n• **Delivery To:** ${ord.deliveryAddress}`,
            matches: [],
            suggestedVendors: db.vendors.filter(v => v.id === ord.vendorId)
          };
        }
      }
      if (db.orders.length === 0) {
        return { reply: "You don't have any orders placed yet. Click **Order Now** on any product to place an order directly!", matches: [], suggestedVendors: [] };
      }
      const recent = db.orders.slice(0, 5).map(o => `• **${o.id}** → ${o.vendorName} | ${currency}${Number(o.totalAmount).toFixed(2)} | Status: **${o.status}**`);
      return { reply: `You have **${db.orders.length} order(s)** in the system:\n\n${recent.join('\n')}`, matches: [], suggestedVendors: [] };
    }

    const stopWords = new Set([
      'where', 'can', 'i', 'find', 'buy', 'get', 'show', 'me', 'the', 'a', 'an', 'of', 'for', 'in', 'at', 'near',
      'from', 'what', 'is', 'are', 'price', 'prices', 'pricelist', 'cost', 'rate', 'rates', 'list', 'location',
      'locations', 'place', 'places', 'phone', 'number', 'contact', 'call', 'order', 'who', 'sells', 'sell',
      'cheapest', 'lowest', 'best', 'expensive', 'vendor', 'vendors', 'supplier', 'suppliers', 'please', 'tell',
      'about', 'need', 'want', 'looking', 'search', 'how', 'much', 'does', 'do', 'have', 'any', 'with', 'and', 'or'
    ]);

    const tokens = q.replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter(t => t.length >= 2 && !stopWords.has(t));
    const wantsCheapest = /\b(cheap|cheapest|lowest|best price|low price|minimum|affordable|budget)\b/i.test(q);

    const matchedVendors = db.vendors.filter(v => {
      const hay = `${v.name} ${v.place} ${v.city} ${v.address} ${v.category} ${v.contactPerson}`.toLowerCase();
      if (q.includes(v.name.toLowerCase())) return true;
      if (tokens.length > 0 && tokens.every(t => hay.includes(t))) return true;
      return false;
    });

    const scoredProducts = enriched.map(p => {
      const hay = `${p.name} ${p.category} ${p.sku} ${(p.tags || []).join(' ')} ${p.vendorName} ${p.vendorPlace} ${p.vendorCity}`.toLowerCase();
      let score = 0;
      for (const t of tokens) {
        if (p.name.toLowerCase().includes(t)) score += 5;
        else if ((p.tags || []).some(tag => tag.toLowerCase().includes(t))) score += 4;
        else if (p.vendorPlace.toLowerCase().includes(t) || p.vendorCity.toLowerCase().includes(t)) score += 3;
        else if (p.vendorName.toLowerCase().includes(t)) score += 3;
        else if (hay.includes(t)) score += 2;
        else if (t.endsWith('s') && hay.includes(t.slice(0, -1))) score += 3;
      }
      return { product: p, score };
    }).filter(item => item.score > 0);

    scoredProducts.sort((a, b) => {
      if (wantsCheapest && b.score === a.score) return a.product.price - b.product.price;
      if (b.score !== a.score) return b.score - a.score;
      return a.product.price - b.product.price;
    });

    if (matchedVendors.length > 0 && (/\b(pricelist|price list|phone|number|contact|location|address|where is|items|catalog)\b/i.test(q) || scoredProducts.length === 0)) {
      const v = matchedVendors[0];
      const vProducts = enriched.filter(p => p.vendorId === v.id).sort((a, b) => a.price - b.price);
      const pLines = vProducts.slice(0, 8).map(p => `• **${p.name}** — **${currency}${Number(p.price).toFixed(2)}** (${p.unit})`);
      return {
        reply: `🏪 **${v.name}** (${v.category})\n• **Contact Person:** ${v.contactPerson}\n• **Phone:** ${v.phone}\n• **Place / Location:** ${v.place}, ${v.city}\n• **Full Address:** ${v.address}\n\n**Price List (${vProducts.length} items):**\n${pLines.join('\n') || 'No products listed yet.'}`,
        matches: vProducts.slice(0, 6),
        suggestedVendors: matchedVendors
      };
    }

    if (scoredProducts.length > 0) {
      let topMatches = scoredProducts.slice(0, 6).map(s => s.product);
      if (wantsCheapest) topMatches = [...topMatches].sort((a, b) => a.price - b.price);
      const best = topMatches[0];
      const lines = topMatches.map((p, idx) => {
        const badge = idx === 0 && topMatches.length > 1 ? ' 🏆 *(Best Price / Match)*' : '';
        return `${idx + 1}. **${p.name}** — **${currency}${Number(p.price).toFixed(2)}** ${p.unit}${badge}\n   🏪 **${p.vendorName}** | 📍 ${p.vendorPlace}, ${p.vendorCity} | 📞 **${p.vendorPhone}**`;
      });
      const summaryIntro = wantsCheapest
        ? `The lowest price I found is **${currency}${Number(best.price).toFixed(2)}** (${best.unit}) at **${best.vendorName}** in **${best.vendorPlace}, ${best.vendorCity}** (📞 ${best.vendorPhone}).`
        : `I found **${scoredProducts.length} matching product offer(s)** across our vendors:`;
      return {
        reply: `${summaryIntro}\n\n${lines.join('\n\n')}\n\nUse **Call In-App** or **Order Now** right below!`,
        matches: topMatches,
        suggestedVendors: []
      };
    }

    const sampleItems = [...new Set(db.products.slice(0, 5).map(p => p.name.split('(')[0].trim()))];
    return {
      reply: `I couldn't find an exact match for **"${rawMsg}"**.\n\nTry asking about:\n• ${sampleItems.join('\n• ')}`,
      matches: [],
      suggestedVendors: []
    };
  }

  async function handleChatQuery(message, db) {
    const builtinResult = runSmartBuiltinChatbot(message, db);
    const provider = db.settings?.aiProvider || 'builtin';
    const currency = db.settings?.currency || '$';

    if (provider === 'gemini' && db.settings?.geminiApiKey) {
      try {
        const enriched = enrichProducts(db);
        const contextText = JSON.stringify({
          currency,
          vendors: db.vendors.map(v => ({ name: v.name, phone: v.phone, place: v.place, city: v.city, address: v.address })),
          pricelist: enriched.map(p => ({ product: p.name, price: p.price, unit: p.unit, vendor: p.vendorName, phone: p.vendorPhone, place: p.vendorPlace, city: p.vendorCity }))
        });
        const resp = await originalFetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(db.settings.geminiApiKey)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: `You are VendorPulse Assistant. Answer using this vendor & pricelist database. Mention exact prices (${currency}), vendor places/locations, and phone numbers. Database: ${contextText}\n\nUser Question: ${message}` }] }]
          })
        });
        const json = await resp.json();
        const aiText = json?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (aiText) return { ...builtinResult, reply: aiText, poweredBy: 'Gemini AI + Live Database' };
      } catch (_) {}
    }

    if (provider === 'openai' && db.settings?.openaiApiKey) {
      try {
        const enriched = enrichProducts(db);
        const contextText = JSON.stringify({
          currency,
          pricelist: enriched.map(p => ({ product: p.name, price: p.price, unit: p.unit, vendor: p.vendorName, phone: p.vendorPhone, place: p.vendorPlace, city: p.vendorCity }))
        });
        const resp = await originalFetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${db.settings.openaiApiKey}` },
          body: JSON.stringify({
            model: 'gpt-4o-mini',
            messages: [
              { role: 'system', content: `Answer using this vendor & pricelist data. Include prices (${currency}), locations, and phone numbers: ${contextText}` },
              { role: 'user', content: message }
            ]
          })
        });
        const json = await resp.json();
        const aiText = json?.choices?.[0]?.message?.content;
        if (aiText) return { ...builtinResult, reply: aiText, poweredBy: 'OpenAI + Live Database' };
      } catch (_) {}
    }

    return { ...builtinResult, poweredBy: 'Built-in Smart Database Engine' };
  }

  function makeJsonResponse(status, obj) {
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      json: async () => obj,
      text: async () => JSON.stringify(obj)
    });
  }

  // Intercept /api/* requests so the entire app works seamlessly on any static frontend host!
  window.fetch = async function (input, init = {}) {
    const rawUrl = typeof input === 'string' ? input : (input?.url || '');
    const u = new URL(rawUrl, window.location.origin);
    if (!u.pathname.startsWith('/api/')) {
      return originalFetch(input, init);
    }

    const pathname = u.pathname;
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : {};
    const db = readDB();

    if (pathname === '/api/bootstrap' && method === 'GET') {
      return makeJsonResponse(200, {
        settings: {
          currency: db.settings?.currency || '$',
          companyName: db.settings?.companyName || 'VendorPulse Hub',
          aiProvider: db.settings?.aiProvider || 'builtin',
          hasGeminiKey: !!db.settings?.geminiApiKey,
          hasOpenaiKey: !!db.settings?.openaiApiKey
        },
        vendors: db.vendors,
        products: enrichProducts(db),
        orders: db.orders,
        calls: db.calls
      });
    }

    if (pathname === '/api/search' && method === 'GET') {
      const q = (u.searchParams.get('q') || '').trim().toLowerCase();
      const category = (u.searchParams.get('category') || '').trim();
      const city = (u.searchParams.get('city') || '').trim().toLowerCase();
      const sort = u.searchParams.get('sort') || 'price_asc';

      let items = enrichProducts(db);
      if (category && category !== 'all') items = items.filter(p => p.category.toLowerCase() === category.toLowerCase());
      if (city && city !== 'all') items = items.filter(p => p.vendorCity.toLowerCase() === city || p.vendorPlace.toLowerCase().includes(city));
      if (q) {
        const terms = q.split(/\s+/).filter(Boolean);
        items = items.filter(p => {
          const hay = `${p.name} ${p.category} ${p.sku} ${(p.tags || []).join(' ')} ${p.vendorName} ${p.vendorPlace} ${p.vendorCity} ${p.vendorAddress}`.toLowerCase();
          return terms.every(t => hay.includes(t) || (t.endsWith('s') && hay.includes(t.slice(0, -1))));
        });
      }

      if (sort === 'price_asc') items.sort((a, b) => a.price - b.price);
      else if (sort === 'price_desc') items.sort((a, b) => b.price - a.price);
      else if (sort === 'rating_desc') items.sort((a, b) => b.vendorRating - a.vendorRating);
      else if (sort === 'name_asc') items.sort((a, b) => a.name.localeCompare(b.name));

      const placesSummary = items.map(item => ({
        productId: item.id,
        productName: item.name,
        price: item.price,
        unit: item.unit,
        vendorId: item.vendorId,
        vendorName: item.vendorName,
        place: item.vendorPlace,
        city: item.vendorCity,
        address: item.vendorAddress,
        phone: item.vendorPhone,
        rating: item.vendorRating
      }));

      return makeJsonResponse(200, { count: items.length, items, placesSummary });
    }

    if (pathname === '/api/vendors' && method === 'POST') {
      if (!body.name || !body.phone || !body.place) return makeJsonResponse(400, { error: 'Vendor name, phone, and place are required.' });
      const newVendor = {
        id: 'v-' + Date.now(),
        name: String(body.name).trim(),
        category: String(body.category || 'General Wholesale').trim(),
        phone: String(body.phone).trim(),
        whatsapp: String(body.whatsapp || body.phone).replace(/[^0-9]/g, ''),
        email: String(body.email || '').trim(),
        place: String(body.place).trim(),
        city: String(body.city || '').trim(),
        address: String(body.address || `${body.place}, ${body.city || ''}`).trim(),
        lat: body.lat ? Number(body.lat) : null,
        lng: body.lng ? Number(body.lng) : null,
        rating: 4.8,
        verified: true,
        deliveryTime: String(body.deliveryTime || 'Same-day / Next-day').trim(),
        openHours: String(body.openHours || '9:00 AM - 6:00 PM').trim(),
        contactPerson: String(body.contactPerson || 'Sales Manager').trim(),
        notes: String(body.notes || '').trim()
      };
      db.vendors.unshift(newVendor);
      writeDB(db);
      return makeJsonResponse(201, { vendor: newVendor });
    }

    if (pathname === '/api/products' && method === 'POST') {
      const vendor = db.vendors.find(v => v.id === body.vendorId);
      if (!vendor) return makeJsonResponse(400, { error: 'Vendor not found.' });
      const newProduct = {
        id: 'p-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
        vendorId: body.vendorId,
        name: String(body.name).trim(),
        category: String(body.category || vendor.category || 'General').trim(),
        sku: String(body.sku || 'SKU-' + Math.floor(1000 + Math.random() * 9000)).trim(),
        price: Number(body.price),
        unit: String(body.unit || 'per piece').trim(),
        minOrder: Number(body.minOrder || 1),
        inStock: true,
        stockQty: Number(body.stockQty || 100),
        tags: String(body.tags || '').split(',').map(s => s.trim()).filter(Boolean),
        updatedAt: new Date().toISOString().slice(0, 10)
      };
      db.products.unshift(newProduct);
      writeDB(db);
      return makeJsonResponse(201, { product: newProduct });
    }

    if (pathname === '/api/import-pricelist' && method === 'POST') {
      const rows = Array.isArray(body.rows) ? body.rows : [];
      let vendorsCreated = 0, productsCreated = 0;
      for (const r of rows) {
        const vName = String(r.vendorName || '').trim();
        const pName = String(r.productName || '').trim();
        const price = parseFloat(r.price);
        if (!vName || !pName || isNaN(price)) continue;
        let vendor = db.vendors.find(v => v.name.toLowerCase() === vName.toLowerCase());
        if (!vendor) {
          vendor = {
            id: 'v-' + Date.now() + '-' + Math.floor(Math.random() * 10000),
            name: vName,
            category: String(r.category || 'General Wholesale').trim(),
            phone: String(r.phone || '+1 (555) 000-0000').trim(),
            whatsapp: String(r.phone || '').replace(/[^0-9]/g, ''),
            email: '',
            place: String(r.place || 'Main Market').trim(),
            city: String(r.city || '').trim(),
            address: `${r.place || 'Main Market'}, ${r.city || ''}`,
            lat: null,
            lng: null,
            rating: 4.7,
            verified: true,
            deliveryTime: 'Standard Delivery',
            openHours: '9:00 AM - 6:00 PM',
            contactPerson: 'Sales Desk',
            notes: ''
          };
          db.vendors.push(vendor);
          vendorsCreated++;
        }
        db.products.push({
          id: 'p-' + Date.now() + '-' + Math.floor(Math.random() * 100000),
          vendorId: vendor.id,
          name: pName,
          category: String(r.category || vendor.category || 'General').trim(),
          sku: 'IMP-' + Math.floor(1000 + Math.random() * 9000),
          price,
          unit: String(r.unit || 'per unit').trim(),
          minOrder: 1,
          inStock: true,
          stockQty: 100,
          tags: [],
          updatedAt: new Date().toISOString().slice(0, 10)
        });
        productsCreated++;
      }
      writeDB(db);
      return makeJsonResponse(201, { vendorsCreated, productsCreated });
    }

    if (pathname.startsWith('/api/products/') && (method === 'PUT' || method === 'DELETE')) {
      const id = decodeURIComponent(pathname.replace('/api/products/', ''));
      const idx = db.products.findIndex(p => p.id === id);
      if (idx === -1) return makeJsonResponse(404, { error: 'Not found' });
      if (method === 'DELETE') db.products.splice(idx, 1);
      else db.products[idx] = { ...db.products[idx], ...body, price: Number(body.price ?? db.products[idx].price) };
      writeDB(db);
      return makeJsonResponse(200, { ok: true });
    }

    if (pathname === '/api/orders' && method === 'POST') {
      const vendor = db.vendors.find(v => v.id === body.vendorId);
      if (!vendor) return makeJsonResponse(404, { error: 'Vendor not found' });
      let totalAmount = 0;
      const cleanItems = (body.items || []).map(it => {
        const qty = Math.max(1, Number(it.quantity || 1));
        const price = Number(it.price || 0);
        const subtotal = +(qty * price).toFixed(2);
        totalAmount += subtotal;
        const prod = db.products.find(p => p.id === it.productId);
        if (prod && typeof prod.stockQty === 'number') prod.stockQty = Math.max(0, prod.stockQty - qty);
        return { productId: it.productId, productName: it.productName, unit: it.unit, price, quantity: qty, subtotal };
      });
      const newOrder = {
        id: `ORD-${1001 + db.orders.length}`,
        vendorId: vendor.id,
        vendorName: vendor.name,
        vendorPhone: vendor.phone,
        vendorLocation: `${vendor.place}${vendor.city ? ', ' + vendor.city : ''}`,
        customerName: body.customerName,
        customerPhone: body.customerPhone,
        deliveryAddress: body.deliveryAddress,
        items: cleanItems,
        totalAmount: +totalAmount.toFixed(2),
        paymentMethod: body.paymentMethod,
        notes: body.notes || '',
        status: 'Placed & Sent to Vendor',
        createdAt: new Date().toISOString()
      };
      db.orders.unshift(newOrder);
      writeDB(db);
      return makeJsonResponse(201, { order: newOrder });
    }

    if (pathname.startsWith('/api/orders/') && method === 'PATCH') {
      const id = decodeURIComponent(pathname.replace('/api/orders/', ''));
      const ord = db.orders.find(o => o.id === id);
      if (ord && body.status) ord.status = body.status;
      writeDB(db);
      return makeJsonResponse(200, { order: ord });
    }

    if (pathname === '/api/calls' && method === 'POST') {
      const newCall = {
        id: 'CALL-' + (501 + db.calls.length),
        vendorId: body.vendorId,
        vendorName: body.vendorName,
        contactPerson: body.contactPerson,
        phone: body.phone,
        durationSeconds: Number(body.durationSeconds || 0),
        mode: body.mode || 'In-App VoIP Call',
        notes: body.notes || '',
        status: body.status || 'Completed',
        createdAt: new Date().toISOString()
      };
      db.calls.unshift(newCall);
      writeDB(db);
      return makeJsonResponse(201, { call: newCall });
    }

    if (pathname === '/api/chat' && method === 'POST') {
      const resp = await handleChatQuery(body.message || '', db);
      return makeJsonResponse(200, resp);
    }

    if (pathname === '/api/settings' && method === 'PUT') {
      db.settings = {
        ...db.settings,
        currency: body.currency ?? db.settings.currency,
        companyName: body.companyName ?? db.settings.companyName,
        aiProvider: body.aiProvider ?? db.settings.aiProvider,
        geminiApiKey: body.geminiApiKey && body.geminiApiKey !== '********' ? body.geminiApiKey : db.settings.geminiApiKey,
        openaiApiKey: body.openaiApiKey && body.openaiApiKey !== '********' ? body.openaiApiKey : db.settings.openaiApiKey
      };
      writeDB(db);
      return makeJsonResponse(200, { settings: db.settings });
    }

    if (pathname === '/api/reset-demo' && method === 'POST') {
      localStorage.removeItem(STORAGE_KEY);
      readDB();
      return makeJsonResponse(200, { reset: true });
    }

    return makeJsonResponse(404, { error: 'Unknown API route' });
  };
})();
