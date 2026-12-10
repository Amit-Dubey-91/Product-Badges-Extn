(() => {
  const INIT_KEY = Symbol.for('product_badges_extension_initialized');
  if (window[INIT_KEY]) return;
  window[INIT_KEY] = true;

  const blockCache = new WeakMap();
  let embedObserver = null;
  let embedScheduled = false;

  function parseJsonScript(root, selector) {
    const el = root.querySelector(selector);
    if (!el || !el.textContent) return null;
    try {
      return JSON.parse(el.textContent);
    } catch {
      return null;
    }
  }

  function getBlockData(blockRoot) {
    if (blockCache.has(blockRoot)) {
      return blockCache.get(blockRoot);
    }
    const config = parseJsonScript(blockRoot, '[data-pb-config]');
    const variants = parseJsonScript(blockRoot, '[data-pb-variants]');
    if (!config || !variants) return null;

    const data = { config, variants };
    blockCache.set(blockRoot, data);
    return data;
  }

  function createBadgeElement(type, text) {
    const span = document.createElement('span');
    span.className = `pb-badge pb-badge--${type}`;
    span.setAttribute('data-pb-badge', type.replace('-', '_'));
    span.setAttribute('role', 'listitem');
    span.textContent = text;
    return span;
  }

  function evaluateNewBadge(config) {
    if (!config.enableNew) return false;
    if (config.isNewMeta === true) return true;
    const createdAtTs = Number(config.createdAtTs);
    if (!createdAtTs || createdAtTs <= 0) return false;
    const nowTs = Math.floor(Date.now() / 1000);
    const ageSeconds = nowTs - createdAtTs;
    const maxAgeSeconds = Math.max(0, Number(config.newDays) || 0) * 86400;
    return ageSeconds >= 0 && ageSeconds <= maxAgeSeconds;
  }

  function updateProductBlock(blockRoot, variantId) {
    const data = getBlockData(blockRoot);
    if (!data) return;

    const listEl = blockRoot.querySelector('[data-pb-list]');
    if (!listEl) return;

    const normalizedId = variantId ? String(variantId) : '';
    if (normalizedId && blockRoot.dataset.pbSelectedVariantId === normalizedId) {
      return;
    }

    const { config, variants } = data;
    const variantData = normalizedId ? variants[normalizedId] : null;
    if (normalizedId) {
      blockRoot.dataset.pbSelectedVariantId = normalizedId;
    }

    const fragment = document.createDocumentFragment();

    if (evaluateNewBadge(config)) {
      fragment.appendChild(createBadgeElement('new', config.newLabel || 'New'));
    }

    if (
      config.enableSale &&
      variantData &&
      variantData.compareAtPrice !== null &&
      Number(variantData.compareAtPrice) > 0 &&
      Number(variantData.compareAtPrice) > Number(variantData.price)
    ) {
      fragment.appendChild(createBadgeElement('sale', config.saleLabel || 'Sale'));
    }

    if (
      config.enableLowStock &&
      variantData &&
      variantData.inventoryManagement &&
      Number(variantData.inventoryQuantity) > 0 &&
      Number(variantData.inventoryQuantity) < Math.max(1, Number(config.lowStockThreshold) || 5)
    ) {
      fragment.appendChild(createBadgeElement('low-stock', config.lowStockLabel || 'Low Stock'));
    }

    if (config.enableCustom && typeof config.customText === 'string' && config.customText.trim() !== '') {
      fragment.appendChild(createBadgeElement('custom', config.customText.trim()));
    }

    listEl.replaceChildren(fragment);
  }

  function findSectionVariantId(sectionEl) {
    if (!sectionEl) return null;
    const idInput = sectionEl.querySelector('form[action*="/cart/add"] [name="id"]');
    if (idInput && idInput.value) return idInput.value;
    const urlVariant = new URLSearchParams(window.location.search).get('variant');
    return urlVariant || null;
  }

  function syncBlocksInScope(scopeEl, variantId) {
    const root = scopeEl || document;
    const blocks = root.querySelectorAll('[data-pb-block]');
    blocks.forEach((blockRoot) => {
      const sectionEl = blockRoot.closest('.shopify-section') || document;
      const resolvedId = variantId || findSectionVariantId(sectionEl);
      if (resolvedId) {
        updateProductBlock(blockRoot, resolvedId);
      }
    });
  }

  function extractHandleFromCard(cardEl) {
    const link = cardEl.querySelector('a.full-unstyled-link[href*="/products/"], a[href*="/products/"]');
    if (!link) return null;
    try {
      const url = new URL(link.getAttribute('href'), window.location.origin);
      const match = url.pathname.match(/\/products\/([^/?#]+)/);
      return match ? decodeURIComponent(match[1]) : null;
    } catch {
      return null;
    }
  }

  function getEmbedData() {
    const script = document.getElementById('pb-embed-data');
    if (!script || !script.textContent) return null;
    try {
      return JSON.parse(script.textContent);
    } catch {
      return null;
    }
  }

  function renderCardBadges() {
    const embedData = getEmbedData();
    if (!embedData || !embedData.products) return;

    const productMap = embedData.products;
    if (Object.keys(productMap).length === 0) return;

    const cards = document.querySelectorAll('.card-wrapper, .product-card-wrapper');
    cards.forEach((card) => {
      if (card.dataset.pbProcessed === 'true' || card.querySelector('.pb-card-badges')) {
        return;
      }

      const handle = extractHandleFromCard(card);
      if (!handle || !Object.prototype.hasOwnProperty.call(productMap, handle)) {
        return;
      }

      const state = productMap[handle];
      if (!state) {
        card.dataset.pbProcessed = 'true';
        return;
      }

      const hasAny =
        state.new ||
        state.sale ||
        state.lowStock ||
        (state.custom && typeof state.customText === 'string' && state.customText.trim() !== '');

      if (!hasAny) {
        card.dataset.pbProcessed = 'true';
        return;
      }

      const targetContainer =
        card.querySelector('.card__inner') ||
        card.querySelector('.card__media') ||
        card.querySelector('.card') ||
        card;

      if (window.getComputedStyle(targetContainer).position === 'static') {
        targetContainer.style.position = 'relative';
      }

      const badgeWrap = document.createElement('div');
      const position = embedData.position || 'top-left';
      const layout = embedData.layout || 'horizontal';
      badgeWrap.className = `pb-card-badges pb-card-pos--${position} pb-layout--${layout}`;
      badgeWrap.setAttribute('role', 'list');

      if (embedData.styles) {
        Object.entries(embedData.styles).forEach(([prop, val]) => {
          if (val) badgeWrap.style.setProperty(prop, String(val));
        });
      }

      const labels = embedData.labels || {};
      if (state.new) {
        badgeWrap.appendChild(createBadgeElement('new', labels.new || 'New'));
      }
      if (state.sale) {
        badgeWrap.appendChild(createBadgeElement('sale', labels.sale || 'Sale'));
      }
      if (state.lowStock) {
        badgeWrap.appendChild(createBadgeElement('low-stock', labels.lowStock || 'Low Stock'));
      }
      if (state.custom && state.customText) {
        badgeWrap.appendChild(createBadgeElement('custom', state.customText));
      }

      targetContainer.appendChild(badgeWrap);
      card.dataset.pbProcessed = 'true';
    });
  }

  function scheduleCardRender() {
    if (embedScheduled) return;
    embedScheduled = true;
    window.requestAnimationFrame(() => {
      embedScheduled = false;
      renderCardBadges();
    });
  }

  function initEmbedObserver() {
    if (!document.getElementById('pb-embed-data')) return;
    renderCardBadges();

    if (embedObserver) return;
    const observeTarget = document.getElementById('ProductGridContainer') || document.querySelector('main') || document.body;
    if (!observeTarget) return;

    embedObserver = new MutationObserver((mutations) => {
      const hasAddedNodes = mutations.some((m) => m.addedNodes && m.addedNodes.length > 0);
      if (hasAddedNodes) {
        scheduleCardRender();
      }
    });

    embedObserver.observe(observeTarget, { childList: true, subtree: true });
  }

  function initListeners() {
    if (typeof window.subscribe === 'function' && window.PUB_SUB_EVENTS && window.PUB_SUB_EVENTS.variantChange) {
      window.subscribe(window.PUB_SUB_EVENTS.variantChange, (event) => {
        const variantId = event && event.data && event.data.variant ? event.data.variant.id : null;
        if (!variantId) return;
        const sectionId = event.data.sectionId;
        const sectionEl = sectionId ? document.getElementById(`shopify-section-${sectionId}`) : null;
        syncBlocksInScope(sectionEl || document, variantId);
      });
    }

    document.addEventListener('change', (event) => {
      const target = event.target;
      if (!target || typeof target.closest !== 'function') return;
      const isVariantControl =
        target.matches('[name="id"]') ||
        Boolean(target.closest('variant-selects, variant-radios, form[action*="/cart/add"]'));
      if (!isVariantControl) return;

      const sectionEl = target.closest('.shopify-section') || document;
      window.setTimeout(() => {
        syncBlocksInScope(sectionEl);
      }, 0);
    });

    document.addEventListener('shopify:section:load', (event) => {
      const sectionEl = event.target;
      if (sectionEl) {
        sectionEl.querySelectorAll('[data-pb-block]').forEach((block) => blockCache.delete(block));
        syncBlocksInScope(sectionEl);
      }
      scheduleCardRender();
    });
  }

  function bootstrap() {
    initListeners();
    initEmbedObserver();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
  } else {
    bootstrap();
  }
})();

