(function () {
  const autoEnabledEl = document.getElementById("autoEnabled");
  const thresholdEl = document.getElementById("threshold");
  const thresholdValueEl = document.getElementById("thresholdValue");
  const manualLinkEl = document.getElementById("manualLink");
  const analyzeBtnEl = document.getElementById("analyzeBtn");
  const manualResultEl = document.getElementById("manualResult");

  const setManualResult = (state, message) => {
    if (!manualResultEl) return;
    manualResultEl.className = ("result " + (state || "")).trim();
    manualResultEl.textContent = message || "";
  };

  const renderResult = (payload) => {
    if (!payload) {
      setManualResult("error", "No response from the content script.");
      return;
    }
    if (payload.error) {
      setManualResult("error", payload.error);
      return;
    }
    if (payload.result && payload.result.error) {
      setManualResult("error", payload.result.error);
      return;
    }
    const result = payload.result || payload;
    const malicious = Boolean(result && result.prediction);
    const verdict = malicious ? "Malicious" : "Benign";
    const lines = [`Result: ${verdict}`];
    if (payload.meta && payload.meta.ad_link_url) {
      lines.push(`Domain: ${payload.meta.ad_link_url}`);
    }
    setManualResult(malicious ? "bad" : "good", lines.join("\n"));
  };

  const isFacebookUrl = (url) =>
    /^https?:\/\/(www|m)\.facebook\.com\//i.test(url || "");

  const resolveTargetTab = (callback) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const activeTab = tabs && tabs[0] ? tabs[0] : null;
      if (activeTab && isFacebookUrl(activeTab.url)) {
        callback(activeTab);
        return;
      }
      chrome.tabs.query(
        { url: ["*://*.facebook.com/*", "*://facebook.com/*"] },
        (fbTabs) => {
          callback(fbTabs && fbTabs[0] ? fbTabs[0] : null);
        }
      );
    });
  };

  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.sync) {
    chrome.storage.sync.get(
      ["autoEnabled", "threshold"],
      ({ autoEnabled, threshold }) => {
        if (typeof autoEnabled === "boolean") {
          autoEnabledEl.checked = autoEnabled;
        } else {
          autoEnabledEl.checked = true;
          chrome.storage.sync.set({ autoEnabled: true });
        }
        if (typeof threshold === "number") {
          thresholdEl.value = threshold.toFixed(1);
          thresholdValueEl.textContent = threshold.toFixed(1);
        }
      }
    );
  }

  if (autoEnabledEl) {
    autoEnabledEl.addEventListener("change", () => {
      const value = autoEnabledEl.checked;
      if (chrome && chrome.storage && chrome.storage.sync) {
        chrome.storage.sync.set({ autoEnabled: value });
      }
    });
  }

  if (thresholdEl && thresholdValueEl) {
    thresholdEl.addEventListener("input", () => {
      const value = parseFloat(thresholdEl.value || "0.5");
      thresholdValueEl.textContent = value.toFixed(1);
      if (chrome && chrome.storage && chrome.storage.sync) {
        chrome.storage.sync.set({ threshold: value });
      }
    });
  }

  if (!analyzeBtnEl) return;

  if (chrome && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((message) => {
      if (!message || message.type !== "manualAnalyzeResult") return;
      renderResult(message);
    });
  }

  analyzeBtnEl.addEventListener("click", () => {
    const link = (manualLinkEl.value || "").trim();
    if (!link) {
      setManualResult("error", "Please enter the ad post URL.");
      if (manualLinkEl) manualLinkEl.focus();
      return;
    }
    setManualResult("loading", "Analyzing...");

    if (!chrome || !chrome.tabs) {
      setManualResult("error", "This browser does not support manual analysis.");
      return;
    }

    resolveTargetTab((tab) => {
      const tabId = tab ? tab.id : null;
      if (!tabId) {
        setManualResult("error", "Open a Facebook ad post tab first.");
        return;
      }
      const isFacebookLink = isFacebookUrl(link);
      if (isFacebookLink) {
        chrome.storage.local.set(
          { manualAnalyzeUrl: link, manualAnalyzeAt: Date.now() },
          () => {
            chrome.tabs.update(tabId, { url: link }, () => {
              if (chrome.runtime.lastError) {
                setManualResult(
                  "error",
                  "Failed to open the Facebook URL for analysis."
                );
                return;
              }
              setManualResult(
                "loading",
                "Opened the post URL. Waiting for page to load..."
              );
            });
          }
        );
        return;
      }

      chrome.tabs.sendMessage(
        tabId,
        { type: "manualAnalyze", url: link },
        (response) => {
          if (chrome.runtime.lastError) {
            setManualResult(
              "error",
              "Open a Facebook page with the ad post and try again."
            );
            return;
          }
          renderResult(response);
        }
      );
    });
  });
})();
