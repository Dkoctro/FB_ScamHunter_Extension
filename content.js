(() => {
  const POST_SELECTOR = '[aria-posinset], [role="article"], [data-pagelet]';
  const POST_ROOT_SELECTOR = '[aria-posinset], [role="article"]';
  // const SERVER_URL = 'https://fb-scamhunter-back end.onrender.com/analyze';
  const SERVER_URL = 'http://192.168.56.129:8000/analyze';
  const processed = new WeakMap();
  const loggedSignatures = new Set();
  let autoEnabled = null;
  let observing = false;
  let observer = null;

  console.log('Content script loaded:', window.location.href);

  const findPostRoot = (node) => {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return null;
    return (
      node.closest('[aria-posinset]') ||
      node.closest('[role="article"]') ||
      node
    );
  };

  const normalizePostRoot = (node) => {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return null;
    if (node.matches(POST_ROOT_SELECTOR)) return node;
    return node.closest(POST_ROOT_SELECTOR);
  };

  const normalizeText = (value) =>
    value
      .replace(/[\s\u200b-\u200f\u202a-\u202e\u2060\ufeff]+/g, '')
      .replace(/[·•‧・∙⋅]/g, '');
  const getPostSignature = (post) => {
    const text = post?.textContent || '';
    const normalized = normalizeText(text);
    return hashString(normalized.slice(0, 5000));
  };

  const shouldProcessPost = (post) => {
    const signature = getPostSignature(post);
    const prev = processed.get(post);
    if (prev === signature) return false;
    processed.set(post, signature);
    return true;
  };


  const hasAdAboutLink = (root) => Boolean(root.querySelector('[href*="ads"]'));
  const hasCtaRole = (root) => Boolean(root.querySelector('[data-ad-rendering-role^="cta"]'));
  const sponsoredLabels = new Set(['sponsored', '\u8d0a\u52a9', '\u8d5e\u52a9']);
  const hasSponsoredText = (text) => {
    if (!text) return false;
    const normalized = text.trim().toLowerCase();
    if (!normalized) return false;
    if (sponsoredLabels.has(normalized)) return true;
    const cleaned = normalized.replace(/[·•・\u00b7\u2022]/g, '').trim();
    return sponsoredLabels.has(cleaned);
  };
  const hasSponsoredLabel = (root) => {
    if (!root) return false;
    const ariaNodes = root.querySelectorAll('[aria-label]');
    for (const node of ariaNodes) {
      if (hasSponsoredText(node.getAttribute('aria-label'))) return true;
    }
    const textNodes = root.querySelectorAll('span, a, div');
    for (const node of textNodes) {
      if (node.childElementCount > 0) continue;
      const text = node.textContent;
      if (text && text.length <= 30 && hasSponsoredText(text)) return true;
    }
    return false;
  };
  const findAdAboutLink = (node) => {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return null;
    if (node.matches('a[href*="/ads/about"]')) return node;
    return node.querySelector('a[href*="/ads/about"]');
  };
  const findCtaRoleNode = (node) => {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return null;
    if (node.matches('[data-ad-rendering-role^="cta"]')) return node;
    return node.querySelector('[data-ad-rendering-role^="cta"]');
  };

  const scanForAdMarkers = (root) => {
    if (!root || root.nodeType !== Node.ELEMENT_NODE) return;
    const links = root.querySelectorAll('a[href*="/ads/about"]');
    links.forEach((link) => {
      const adPost = link.closest(POST_ROOT_SELECTOR);
      if (adPost) checkPost(adPost, true);
    });
    const ctaNodes = root.querySelectorAll('[data-ad-rendering-role^="cta"]');
    ctaNodes.forEach((cta) => {
      const adPost = cta.closest(POST_ROOT_SELECTOR);
      if (adPost) checkPost(adPost, true);
    });
  };
  const findPostNode = (node) => {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return null;
    if (node.matches(POST_ROOT_SELECTOR)) return node;
    return node.querySelector(POST_ROOT_SELECTOR);
  };
  const scanForPosts = (root) => {
    if (!root || root.nodeType !== Node.ELEMENT_NODE) return;
    if (root.matches(POST_ROOT_SELECTOR)) {
      checkPost(root);
      return;
    }
    const posts = root.querySelectorAll(POST_ROOT_SELECTOR);
    posts.forEach((post) => checkPost(post));
  };

  const getText = (el) => (el ? el.textContent.trim() : '');

  const hashString = (value) => {
    const input = value || '';
    let hash = 5381;
    for (let i = 0; i < input.length; i += 1) {
      hash = ((hash << 5) + hash) + input.charCodeAt(i);
      hash = hash >>> 0;
    }
    return String(hash);
  };

  const normalizeComSuffix = (domain) => {
    const match = domain.match(/^(.*?\.com)([a-z]+)$/i);
    if (!match) return domain;
    const base = match[1].toLowerCase();
    const suffix = match[2].toLowerCase();
    if (suffix.startsWith('online')) return base;
    return domain;
  };

  const extractDomainsFromText = (text) => {
    if (!text) return [];
    const normalizedText = text.replace(/\.com(online)/gi, '.com $1');
    const matches = normalizedText.match(
      /((https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s]*)?)/gi
    );
    if (!matches) return [];
    return matches
      .map((raw) => raw.replace(/[),.;!?]+$/g, ''))
      .map((raw) => raw.replace(/^https?:\/\//i, '').split('/')[0])
      .map((domain) => normalizeComSuffix(domain.toLowerCase()));
  };

  const getImageUrl = (el) => {
    if (!el) return '';
    if (el.tagName === 'IMG') return el.src || '';
    const img = el.querySelector('img');
    return img ? img.src || '' : '';
  };

  const pickBestDomain = (domains) => {
    if (!domains || domains.length === 0) return '';
    const filtered = domains.filter((domain) => !/(^|\.)facebook\.com$/i.test(domain));
    const candidates = filtered.length > 0 ? filtered : domains;
    const seen = new Set();
    const unique = candidates.filter((domain) => {
      if (seen.has(domain)) return false;
      seen.add(domain);
      return true;
    });
    const scored = unique.map((domain) => {
      const labels = domain.split('.').filter(Boolean);
      return { domain, labelCount: labels.length, length: domain.length };
    });
    scored.sort((a, b) => {
      if (b.labelCount !== a.labelCount) return b.labelCount - a.labelCount;
      if (b.length !== a.length) return b.length - a.length;
      return 0;
    });
    return scored[0]?.domain || '';
  };

  const getLinkUrlFromText = (text) => pickBestDomain(extractDomainsFromText(text));

  const getHostnameFromUrl = (href) => {
    if (!href) return '';
    try {
      return new URL(href).hostname;
    } catch {
      return '';
    }
  };

  const getComSuffixInfo = (domain) => {
    if (!domain) return null;
    const match = domain.match(/^(.*?\.com)([a-z]+)$/i);
    if (!match) return null;
    return { base: match[1].toLowerCase(), suffix: match[2].toLowerCase() };
  };

  const isExternalAdUrl = (href) => {
    if (!href || !/^https?:\/\//i.test(href)) return false;
    try {
      const host = new URL(href).hostname;
      return (
        !/(^|\.)facebook\.com$/i.test(host) &&
        !/(^|\.)fb\.com$/i.test(host) &&
        !/(^|\.)messenger\.com$/i.test(host)
      );
    } catch {
      return false;
    }
  };

  const getLinkUrlFromPost = (post, fallbackText) => {
    const textUrl = getLinkUrlFromText(fallbackText);
    const links = Array.from(post.querySelectorAll('a[href]'))
      .map((a) => a.href)
      .filter(Boolean);

    if (textUrl) {
      const comSuffix = getComSuffixInfo(textUrl);
      if (!comSuffix) return textUrl;
      const matchingLink = links.find((href) => {
        const redirectMatch = /https?:\/\/l\.facebook\.com\/l\.php\?u=/.test(href);
        if (redirectMatch) {
          try {
            const target = new URL(href).searchParams.get('u');
            return getHostnameFromUrl(target).toLowerCase() === comSuffix.base;
          } catch {
            return false;
          }
        }
        return getHostnameFromUrl(href).toLowerCase() === comSuffix.base;
      });
      if (matchingLink) return comSuffix.base;
      if (comSuffix.suffix.startsWith('online')) return comSuffix.base;
      return textUrl;
    }

    const postText = post.innerText || post.textContent || '';
    const postTextUrl = getLinkUrlFromText(postText);
    if (postTextUrl) return postTextUrl;

    const redirectLink = links.find((href) => /https?:\/\/l\.facebook\.com\/l\.php\?u=/.test(href));
    if (redirectLink) {
      try {
        const target = new URL(redirectLink).searchParams.get('u');
        return getHostnameFromUrl(target);
      } catch {
        return '';
      }
    }

    const externalLink = links.find((href) => isExternalAdUrl(href));
    if (externalLink) return getHostnameFromUrl(externalLink);

    return '';
  };

  const getVideoInfo = (post) => {
    const videoEl = post.querySelector('video');
    if (videoEl) return { isVideo: true, videoEl };
    const videoContainer = post.querySelector(
      '[data-ad-rendering-role^="video"], [data-ad-rendering-role="video"]'
    );
    if (videoContainer) {
      return { isVideo: true, videoEl: videoContainer.querySelector('video') };
    }
    if (
      post.querySelector('[data-instancekey^="id-vpuid"]') ||
      post.querySelector('[aria-label*="Video"]') ||
      post.querySelector('[aria-label*="video"]') ||
      post.querySelector('[aria-label*="Video player"]') ||
      post.querySelector('[aria-label*="\u64ad\u653e"]') ||
      post.querySelector('[aria-label*="\u5f71\u7247"]') ||
      post.querySelector('[aria-label*="\u89c6\u9891"]') ||
      post.querySelector('[aria-label*="\u8996\u8a0a"]') ||
      post.querySelector('[aria-label*="\u8996\u983b"]') ||
      post.querySelector('img[alt*="\u64ad\u653e"]') ||
      post.querySelector('img[alt*="\u5f71\u7247"]') ||
      post.querySelector('img[alt*="\u89c6\u9891"]') ||
      post.querySelector('img[alt*="\u8996\u8a0a"]') ||
      post.querySelector('img[alt*="\u8996\u983b"]') ||
      post.querySelector('img[alt*="Video"]') ||
      post.querySelector('img[alt*="video"]')
    ) {
      return { isVideo: true, videoEl: null };
    }
    const compactText = normalizeText(post.textContent || '');
    const hasDurationText = /\b\d{1,2}:\d{2}\/\d{1,2}:\d{2}\b/.test(compactText);
    const hasVideoText = /videoplayer|playvideo|watchvideo|\u64ad\u653e\u5f71\u7247|\u7e7c\u7e8c\u64ad\u653e\u5f71\u7247|\u5f71\u7247|\u89c6\u9891|\u8996\u8a0a|\u8996\u983b/.test(compactText);
    if (hasDurationText) return { isVideo: true, videoEl: null };
    if (hasVideoText) return { isVideo: true, videoEl: null };
    return { isVideo: false, videoEl: null };
  };

  const pickVisiblePost = () => {
    const posts = Array.from(document.querySelectorAll(POST_SELECTOR));
    if (!posts.length) return null;
    const viewportWidth = window.innerWidth || 0;
    const viewportHeight = window.innerHeight || 0;
    let best = null;
    let bestScore = 0;
    for (const post of posts) {
      const rect = post.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const visibleX = Math.max(0, Math.min(rect.right, viewportWidth) - Math.max(rect.left, 0));
      const visibleY = Math.max(0, Math.min(rect.bottom, viewportHeight) - Math.max(rect.top, 0));
      const visibleArea = visibleX * visibleY;
      if (visibleArea > bestScore) {
        bestScore = visibleArea;
        best = post;
      }
    }
    return best || posts[0];
  };

  const pickVisiblePostAny = () => {
    const visible = pickVisiblePost();
    if (visible) return visible;
    return document.querySelector('[role="article"], [role="main"], main');
  };

  const getCountFromText = (text, regex) => {
    if (!text) return '';
    const match = text.match(regex);
    return match ? match[1] : '';
  };

  const parseCountString = (value) => {
    if (!value) return '';
    const match = value.trim().match(/([\d,.]+)\s*([kKmM\u5343\u4e07\u842c\u4ebf\u5104])?/);
    if (!match) return '';
    const number = parseFloat(match[1].replace(/,/g, ''));
    if (!Number.isFinite(number)) return '';
    const unit = match[2];
    if (!unit) return match[1].replace(/,/g, '');
    const factor =
      unit === 'k' || unit === 'K'
        ? 1000
        : unit === 'm' || unit === 'M'
          ? 1000000
          : unit === '\u5343'
            ? 1000
            : unit === '\u4e07' || unit === '\u842c'
              ? 10000
              : unit === '\u4ebf' || unit === '\u5104'
                ? 100000000
                : 1;
    return String(Math.round(number * factor));
  };

  const getCountFromTextList = (text, regexes) => {
    for (const regex of regexes) {
      const found = getCountFromText(text, regex);
      if (found) return parseCountString(found);
    }
    return '';
  };

  const getShareCount = (post) => {
    const leaf = Array.from(post.querySelectorAll('span, div')).find((el) => {
      if (el.childElementCount > 0) return false;
      return /^\d[\d,.]*\s*(?:\u6b21)?\u5206\u4eab$/.test(el.textContent.trim());
    });
    if (leaf) return parseCountString(leaf.textContent.trim());
    return '0';
  };

  const getLikeCount = (post) => {
    const text = post.textContent || '';
    const direct = getCountFromTextList(text, [
      /\u6240\u6709\u5fc3\u60c5[:：]\s*([\d,.]+\s*[kKmM\u5343\u4e07\u842c\u4ebf\u5104]?)/,
      /\u5fc3\u60c5[:：]\s*([\d,.]+\s*[kKmM\u5343\u4e07\u842c\u4ebf\u5104]?)/,
      /([\d,.]+\s*[kKmM\u5343\u4e07\u842c\u4ebf\u5104]?)\s*(?:\u4eba)?(?:\u8b9a|\u8d5e|\u559c\u6b22|\u559c\u6b61|likes?)/i,
      /([\d,.]+\s*[kKmM\u5343\u4e07\u842c\u4ebf\u5104]?)\s*reactions?/i
    ]);
    if (direct) return direct;
    const leaf = Array.from(post.querySelectorAll('span, div')).find((el) => {
      if (el.childElementCount > 0) return false;
      return /^(?:\u6240\u6709\u5fc3\u60c5|\u5fc3\u60c5)[:：]\s*[\d,.]+$/.test(
        el.textContent.trim()
      );
    });
    if (leaf) return parseCountString(leaf.textContent.trim());
    return '0';
  };

  const getMetaContent = (key, attr = 'property') => {
    const el = document.querySelector(`meta[${attr}="${key}"]`);
    return el ? el.getAttribute('content') || '' : '';
  };

  const extractMetadata = (post) => {
    const profileNameEl = post.querySelector('[data-ad-rendering-role="profile_name"]');
    const profileImgEl =
      profileNameEl?.closest('[role="article"], [aria-posinset], [data-pagelet]')?.querySelector(
        'img'
      ) || null;

    const messageEl = post.querySelector('[data-ad-rendering-role="story_message"]');
    const descEl =
      post.querySelector('[data-ad-rendering-role^="title"]') ||
      post.querySelector('[data-ad-rendering-role="title"]');
    const imageEl =
      post.querySelector('[data-ad-rendering-role^="image"]') ||
      post.querySelector('[data-ad-rendering-role="image"]');

    const { isVideo } = getVideoInfo(post);
    const ogType = getMetaContent('og:type');
    const metaIsVideo = /video/i.test(ogType || '');
    const finalIsVideo = isVideo || metaIsVideo;
    const videoPreview = finalIsVideo ? getImageUrl(imageEl) : '';

    const ogTitle = getMetaContent('og:title');
    const ogDescription = getMetaContent('og:description');
    const ogImage = getMetaContent('og:image');
    const ogUrl = getMetaContent('og:url');
    const ogSiteName = getMetaContent('og:site_name');
    const authorName = getMetaContent('author', 'name');

    let adContext = getText(messageEl);
    let adProfileName = getText(profileNameEl);
    let adTitle = adContext.split(/\r?\n/)[0]?.trim() || '';
    let adLinkDescription = getText(descEl);
    let adImage = !finalIsVideo ? getImageUrl(imageEl) : '';

    if (!adProfileName) adProfileName = authorName || ogSiteName || '';
    if (!adTitle) adTitle = ogTitle || '';
    if (!adContext) adContext = ogDescription || '';
    if (!adLinkDescription) adLinkDescription = ogDescription || '';
    if (!adImage && !finalIsVideo) adImage = ogImage || '';

    const hasLinkText = Boolean(adContext || adLinkDescription);
    const fallbackLinkText = hasLinkText ? [adContext, adLinkDescription].filter(Boolean).join(' ') : '';
    let adLinkUrl = hasLinkText ? getLinkUrlFromPost(post, fallbackLinkText) : '';
    if (!adLinkUrl) adLinkUrl = ogUrl || '';
    const adLikeCount = getLikeCount(post);
    const adShareCount = getShareCount(post);
    const adCaption = adLinkUrl ? adLinkUrl.toLowerCase() : '';

    const adIdSource = [adContext, adProfileName, String(isVideo)].join('|');

    return {
      ad_id: hashString(adIdSource),
      ad_context: adContext,
      ad_profile_name: adProfileName,
      ad_is_video: finalIsVideo,
      ad_video_preview_image: videoPreview,
      ad_image: adImage,
      ad_link_description: adLinkDescription,
      ad_link_url: adLinkUrl,
      ad_title: adTitle,
      ad_caption: adCaption,
      ad_page_id: adProfileName ? hashString(adProfileName) : '',
      ad_publisher_platform: ['Facebook'],
      ad_like_count: adLikeCount,
      ad_share_count: adShareCount
    };
  };

  const markPost = (post, color) => {
    if (!post) return;
    post.style.outline = `3px solid ${color}`;
    post.style.outlineOffset = '2px';
  };

  const sendAdRequest = (meta) => {
    if (!SERVER_URL) return Promise.resolve({ error: 'SERVER_URL is not configured.' });
    const payload = meta || {};
    console.log(' Sending ad payload to server:', {
      ad_id: payload.ad_id,
      ad_link_url: payload.ad_link_url
    });
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
      return new Promise((resolve) => {
        chrome.runtime.sendMessage(
          { type: 'analyzeAd', url: SERVER_URL, payload },
          (response) => {
            if (chrome.runtime.lastError) {
              console.log(' Server request failed:', chrome.runtime.lastError.message);
              resolve({ error: 'Extension request failed.' });
              return;
            }
            console.log(' Server response:', response);
            resolve(response?.result || response || { error: 'No response.' });
          }
        );
      });
    }
    return fetch(SERVER_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      credentials: 'omit',
      body: JSON.stringify(payload)
    })
      .then((res) => (res.ok ? res.json() : { error: 'Server error.' }))
      .catch(() => ({ error: 'Network error.' }));
  };

  const sendAdToServer = (meta, post) => {
    sendAdRequest(meta)
      .then((data) => {
        console.log(' Ad verdict:', { ad_link_url: meta.ad_link_url, result: data });
        if (data && data.prediction === true) {
          markPost(post, 'red');
        } else if (data && data.prediction === false) {
          markPost(post, '#39ff14');
        }
      })
      .catch(() => {});
  };

  const sendAdToServerWithResult = (meta) => sendAdRequest(meta);

  const getSignature = (meta) => {
    const parts = [
      meta.ad_profile_name,
      meta.ad_context,
      meta.ad_title,
      meta.ad_link_url,
      meta.ad_image
    ];
    return normalizeText(parts.join('|'));
  };

  const logAd = (root) => {
    if (!autoEnabled) return;
    if (!root) return;
    const meta = extractMetadata(root);
    const signature = getSignature(meta);
    if (loggedSignatures.has(signature)) {
      return;
    }
    console.log(' Ad metadata:', meta);
    sendAdToServer(meta, root);
    loggedSignatures.add(signature);
  };

  const emitManualResult = (payload) => {
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage(payload);
    }
  };

  const analyzePost = (post, source) => {
    if (!post) return { error: 'No post available for analysis.' };
    const meta = extractMetadata(post);
    console.log(' Manual ad metadata:', meta);
    if (!SERVER_URL) {
      console.log(' Manual analysis skipped: SERVER_URL not configured.');
      const payload = { type: 'manualAnalyzeResult', result: null, meta, source };
      emitManualResult(payload);
      return payload;
    }
    sendAdToServerWithResult(meta).then((result) => {
      console.log(' Manual ad verdict:', result);
      if (result && result.prediction === true) {
        markPost(post, 'red');
      } else if (result && result.prediction === false) {
        markPost(post, '#39ff14');
      }
      emitManualResult({ type: 'manualAnalyzeResult', result, meta, source });
    });
    return { type: 'manualAnalyzeResult', result: null, meta, source };
  };

  const checkPost = (post, forceAd = false) => {
    if (!autoEnabled) return;
    const realPost = normalizePostRoot(post);
    if (!realPost) return;
    if (!forceAd && !shouldProcessPost(realPost)) return;
    if (forceAd || hasAdAboutLink(realPost) || hasCtaRole(realPost) || hasSponsoredLabel(realPost)) {
      logAd(realPost);
    }
  };

  const scanNode = (node) => {
    if (!autoEnabled) return;
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return;

    if (node === document.body || node.matches('html, body')) {
      scanForAdMarkers(document.body);
      scanForPosts(document.body);
      return;
    }

    const adLink = findAdAboutLink(node);
    const ctaNode = findCtaRoleNode(node);
    if (adLink || ctaNode) {
      scanForAdMarkers(node);
      return;
    }
    const postNode = findPostNode(node);
    if (postNode) {
      scanForPosts(node);
      return;
    }
  };

  const ensureObserver = () => {
    if (observer) return;
    observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === 'attributes') {
          scanNode(mutation.target);
          continue;
        }
        for (const node of mutation.addedNodes) {
          scanNode(node);
        }
      }
    });
  };

  const startObserving = () => {
    if (observing) return;
    ensureObserver();
    scanNode(document.body);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      // attributeFilter: ['href']
    });
    observing = true;
  };

  const stopObserving = () => {
    if (!observer || !observing) return;
    observer.disconnect();
    observing = false;
  };

  const setAutoEnabled = (value) => {
    const next = value !== false;
    if (autoEnabled === next) {
      if (next && !observing) startObserving();
      return;
    }
    autoEnabled = next;
    if (autoEnabled) {
      startObserving();
    } else {
      stopObserving();
    }
  };

  const initAutoEnabled = () => {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
      chrome.storage.sync.get(['autoEnabled'], ({ autoEnabled: stored }) => {
        setAutoEnabled(stored);
      });
      if (chrome.storage.onChanged) {
        chrome.storage.onChanged.addListener((changes, area) => {
          if (area !== 'sync' || !changes.autoEnabled) return;
          setAutoEnabled(changes.autoEnabled.newValue);
        });
      }
      return;
    }
    setAutoEnabled(true);
  };

  const handleManualAnalyze = (url) => {
    console.log(' Manual analyze start:', url);
    const post = pickVisiblePostAny();
    if (!post) {
      const candidates = Array.from(document.querySelectorAll(POST_SELECTOR))
        .map((node) => extractMetadata(node).ad_link_url)
        .filter(Boolean);
      console.log(' Manual analyze: no match for URL.', {
        url,
        candidates
      });
      return Promise.resolve({ error: 'No matching ad post found on this page.' });
    }
    return Promise.resolve(analyzePost(post, 'manual'));
  };

  const initManualAnalyzeFromStorage = () => {
    if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
      return;
    }
    chrome.storage.local.get(['manualAnalyzeUrl', 'manualAnalyzeAt'], (data) => {
      const url = data.manualAnalyzeUrl;
      const at = data.manualAnalyzeAt;
      if (!url || !at) return;
      const ageMs = Date.now() - at;
      if (ageMs > 2 * 60 * 1000) {
        chrome.storage.local.remove(['manualAnalyzeUrl', 'manualAnalyzeAt']);
        return;
      }
      console.log(' Manual analyze pending:', { url });
      console.log(' Manual analyze from storage:', url);
      setTimeout(() => {
        const visiblePost = pickVisiblePost();
        if (visiblePost) {
          analyzePost(visiblePost, 'manual_visible');
          chrome.storage.local.remove(['manualAnalyzeUrl', 'manualAnalyzeAt']);
          return;
        }
        handleManualAnalyze(url).finally(() => {
          chrome.storage.local.remove(['manualAnalyzeUrl', 'manualAnalyzeAt']);
        });
      }, 800);
    });
  };

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      console.log(' Message received:', message);
      if (!message || message.type !== 'manualAnalyze') return;
      console.log(' Manual analyze request received:', message.url);
      handleManualAnalyze(message.url).then(sendResponse);
      return true;
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAutoEnabled, { once: true });
  } else {
    initAutoEnabled();
  }

  initManualAnalyzeFromStorage();
})();
