const CLOSE_ANIMATION_MS = 240;
const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

function findRequiredElement(root, selector) {
  const element = root.querySelector(selector);
  if (!element) {
    throw new Error(`片源管理抽屉缺少必要节点：${selector}`);
  }
  return element;
}

function canReceiveFocus(element) {
  if (!element || element.disabled || element.isConnected === false || Number(element.tabIndex) < 0) {
    return false;
  }
  if (element.closest?.("[hidden], [aria-hidden='true']")) {
    return false;
  }
  return typeof element.getClientRects !== "function" || element.getClientRects().length > 0;
}

function setMessage(element, text = "", type = "") {
  element.textContent = text;
  if (type) {
    element.dataset.type = type;
  } else {
    delete element.dataset.type;
  }
}

function compareSources(left, right) {
  return Number(left.priority) - Number(right.priority)
    || String(left.sourceId).localeCompare(String(right.sourceId));
}

function createTextElement(tagName, className, text) {
  const element = document.createElement(tagName);
  element.className = className;
  element.textContent = text;
  return element;
}

function transportLabel(source) {
  if (source.transportMode !== "proxy") {
    return "直连";
  }
  return source.hedgeEnabled
    ? `代理池 · ${source.hedgeMaxProxies} 路竞速`
    : "代理池 · 单出口";
}

export function mountVodSourceDrawer(root = document, { apiRequest } = {}) {
  if (typeof apiRequest !== "function") {
    throw new Error("片源管理抽屉缺少 API 请求器");
  }

  const drawer = findRequiredElement(root, "#vodSourceDrawer");
  const panel = findRequiredElement(root, "#vodSourceDrawerPanel");
  const openButton = findRequiredElement(root, "#openVodSourcesButton");
  const closeButton = findRequiredElement(root, "#closeVodSourceButton");
  const shell = findRequiredElement(root, ".shell");
  const listView = findRequiredElement(root, "#vodSourceListView");
  const list = findRequiredElement(root, "#vodSourceList");
  const listMessage = findRequiredElement(root, "#vodSourceMessage");
  const addButton = findRequiredElement(root, "#addVodSourceButton");
  const form = findRequiredElement(root, "#vodSourceForm");
  const formTitle = findRequiredElement(root, "#vodSourceFormTitle");
  const formMessage = findRequiredElement(root, "#vodSourceFormMessage");
  const cancelButton = findRequiredElement(root, "#cancelVodSourceButton");
  const discardButton = findRequiredElement(root, "#discardVodSourceButton");
  const saveButton = findRequiredElement(root, "#saveVodSourceButton");
  const nameInput = findRequiredElement(root, "#vodSourceName");
  const idInput = findRequiredElement(root, "#vodSourceId");
  const apiBaseUrlInput = findRequiredElement(root, "#vodSourceApiBaseUrl");
  const priorityInput = findRequiredElement(root, "#vodSourcePriority");
  const enabledInput = findRequiredElement(root, "#vodSourceEnabled");
  const proxyFields = findRequiredElement(root, "#vodSourceProxyFields");
  const hedgeEnabledInput = findRequiredElement(root, "#vodSourceHedgeEnabled");
  const hedgeFields = findRequiredElement(root, "#vodSourceHedgeFields");
  const hedgeDelayInput = findRequiredElement(root, "#vodSourceHedgeDelayMs");
  const hedgeMaxInput = findRequiredElement(root, "#vodSourceHedgeMaxProxies");
  const publicSearchEnabledInput = findRequiredElement(root, "#vodSourcePublicSearchEnabled");
  const publicSearchField = findRequiredElement(root, "#vodSourcePublicSearchField");
  const publicSearchOriginInput = findRequiredElement(root, "#vodSourcePublicSearchOrigin");
  const windowRef = root.defaultView || globalThis;

  let items = [];
  let isOpen = false;
  let editingSourceId = "";
  let previousFocus = null;
  let hideTimer = null;
  let focusTimer = null;
  let loadSerial = 0;
  let saving = false;
  const removingIds = new Set();

  function prefersReducedMotion() {
    return Boolean(windowRef.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  }

  function syncTrigger() {
    openButton.setAttribute("aria-expanded", String(isOpen));
  }

  function syncConditionalFields() {
    const transportMode = form.elements.transportMode.value;
    const useProxy = transportMode === "proxy";
    proxyFields.hidden = !useProxy;
    hedgeEnabledInput.disabled = !useProxy;
    const useHedge = useProxy && hedgeEnabledInput.checked;
    hedgeFields.hidden = !useHedge;
    hedgeDelayInput.disabled = !useHedge;
    hedgeMaxInput.disabled = !useHedge;

    const usePublicSearch = publicSearchEnabledInput.checked;
    publicSearchField.hidden = !usePublicSearch;
    publicSearchOriginInput.disabled = !usePublicSearch;
    publicSearchOriginInput.required = usePublicSearch;
  }

  function showList({ focus = false } = {}) {
    editingSourceId = "";
    form.hidden = true;
    listView.hidden = false;
    setMessage(formMessage);
    if (focus) {
      addButton.focus({ preventScroll: true });
    }
  }

  function fillForm(source = null) {
    form.reset();
    editingSourceId = String(source?.sourceId || "");
    formTitle.textContent = source ? `编辑 ${source.name}` : "新增片源";
    nameInput.value = source?.name || "";
    idInput.value = source?.sourceId || "";
    idInput.readOnly = Boolean(source);
    apiBaseUrlInput.value = source?.apiBaseUrl || "";
    priorityInput.value = String(source?.priority ?? 100);
    enabledInput.checked = source?.enabled ?? true;
    const transportMode = source?.transportMode === "proxy" ? "proxy" : "direct";
    form.elements.transportMode.value = transportMode;
    hedgeEnabledInput.checked = source?.hedgeEnabled ?? true;
    hedgeDelayInput.value = String(source?.hedgeDelayMs ?? 300);
    hedgeMaxInput.value = String(source?.hedgeMaxProxies ?? 5);
    publicSearchEnabledInput.checked = source?.publicSearchEnabled ?? false;
    publicSearchOriginInput.value = source?.publicSearchOrigin || "";
    setMessage(formMessage);
    syncConditionalFields();
  }

  function showEditor(source = null) {
    fillForm(source);
    listView.hidden = true;
    form.hidden = false;
    nameInput.focus({ preventScroll: true });
  }

  function createSourceItem(source) {
    const item = document.createElement("article");
    item.className = "vod-source-item";
    item.dataset.sourceId = source.sourceId;

    const body = document.createElement("div");
    body.className = "vod-source-item-body";
    const heading = document.createElement("div");
    heading.className = "vod-source-item-heading";
    heading.append(
      createTextElement("strong", "vod-source-item-name", source.name),
      createTextElement("code", "vod-source-item-id", source.sourceId),
    );
    const meta = createTextElement(
      "p",
      "vod-source-item-meta",
      `${transportLabel(source)} · 优先级 ${source.priority}`,
    );
    const url = createTextElement("p", "vod-source-item-url", source.apiBaseUrl);
    url.title = source.apiBaseUrl;
    const tags = document.createElement("div");
    tags.className = "vod-source-item-tags";
    const enabledTag = createTextElement(
      "span",
      `vod-source-tag ${source.enabled ? "is-enabled" : "is-disabled"}`,
      source.enabled ? "参与搜索" : "已停用",
    );
    tags.append(enabledTag);
    if (source.publicSearchEnabled) {
      tags.append(createTextElement("span", "vod-source-tag", "演员搜索"));
    }
    body.append(heading, meta, url, tags);

    const actions = document.createElement("div");
    actions.className = "vod-source-item-actions";
    const editButton = createTextElement("button", "ghost-button compact", "编辑");
    editButton.type = "button";
    editButton.addEventListener("click", () => showEditor(source));
    const removeButton = createTextElement("button", "ghost-button compact vod-source-remove", "删除");
    removeButton.type = "button";
    removeButton.disabled = removingIds.has(source.sourceId);
    removeButton.addEventListener("click", () => void removeSource(source, removeButton));
    actions.append(editButton, removeButton);
    item.append(body, actions);
    return item;
  }

  function renderList() {
    list.replaceChildren();
    if (items.length === 0) {
      list.append(createTextElement("p", "vod-source-empty", "暂无采集片源"));
      return;
    }
    for (const source of [...items].sort(compareSources)) {
      list.append(createSourceItem(source));
    }
  }

  async function loadSources() {
    const serial = ++loadSerial;
    setMessage(listMessage, "正在读取片源…");
    addButton.disabled = true;
    try {
      const data = await apiRequest("/api/vod-sources");
      if (serial !== loadSerial) {
        return;
      }
      items = Array.isArray(data.items) ? data.items : [];
      renderList();
      setMessage(listMessage, items.length > 0 ? `共 ${items.length} 个片源` : "");
    } catch (error) {
      if (serial !== loadSerial) {
        return;
      }
      items = [];
      renderList();
      setMessage(listMessage, error.message || "片源读取失败", "warn");
    } finally {
      if (serial === loadSerial) {
        addButton.disabled = false;
      }
    }
  }

  function readFormSource() {
    return {
      sourceId: idInput.value.trim().toLowerCase(),
      name: nameInput.value.trim(),
      apiBaseUrl: apiBaseUrlInput.value.trim(),
      enabled: enabledInput.checked,
      priority: Number(priorityInput.value),
      transportMode: form.elements.transportMode.value,
      hedgeEnabled: hedgeEnabledInput.checked,
      hedgeDelayMs: Number(hedgeDelayInput.value),
      hedgeMaxProxies: Number(hedgeMaxInput.value),
      publicSearchEnabled: publicSearchEnabledInput.checked,
      publicSearchOrigin: publicSearchOriginInput.value.trim(),
    };
  }

  async function saveSource(event) {
    event.preventDefault();
    if (saving || !form.reportValidity()) {
      return;
    }

    saving = true;
    saveButton.disabled = true;
    cancelButton.disabled = true;
    discardButton.disabled = true;
    setMessage(formMessage, "正在保存…");
    try {
      const data = await apiRequest("/api/vod-sources", {
        method: "PUT",
        body: readFormSource(),
      });
      const index = items.findIndex((item) => item.sourceId === data.item.sourceId);
      if (index >= 0) {
        items[index] = data.item;
      } else {
        items.push(data.item);
      }
      renderList();
      showList();
      setMessage(listMessage, `${data.item.name}已保存`, "ok");
    } catch (error) {
      setMessage(formMessage, error.message || "片源保存失败", "warn");
    } finally {
      saving = false;
      saveButton.disabled = false;
      cancelButton.disabled = false;
      discardButton.disabled = false;
    }
  }

  async function removeSource(source, button) {
    if (removingIds.has(source.sourceId)) {
      return;
    }
    const confirmed = windowRef.confirm(`确认删除片源“${source.name}”？`);
    if (!confirmed) {
      return;
    }

    removingIds.add(source.sourceId);
    button.disabled = true;
    setMessage(listMessage, `正在删除${source.name}…`);
    try {
      await apiRequest(`/api/vod-sources/${encodeURIComponent(source.sourceId)}`, {
        method: "DELETE",
      });
      items = items.filter((item) => item.sourceId !== source.sourceId);
      renderList();
      setMessage(listMessage, `${source.name}已删除`, "ok");
    } catch (error) {
      setMessage(listMessage, error.message || "片源删除失败", "warn");
    } finally {
      removingIds.delete(source.sourceId);
      button.disabled = false;
    }
  }

  function restoreFocus() {
    const target = [previousFocus, openButton, root.querySelector("#searchInput")]
      .find(canReceiveFocus);
    target?.focus({ preventScroll: true });
  }

  function finishClose({ restoreFocus: shouldRestoreFocus }) {
    drawer.hidden = true;
    shell.inert = false;
    hideTimer = null;
    showList();
    if (shouldRestoreFocus) {
      windowRef.requestAnimationFrame?.(restoreFocus) || windowRef.setTimeout(restoreFocus, 0);
    }
  }

  function close({ restoreFocus: shouldRestoreFocus = true, immediate = false } = {}) {
    if (!isOpen && drawer.hidden) {
      return false;
    }
    isOpen = false;
    windowRef.clearTimeout(hideTimer);
    windowRef.clearTimeout(focusTimer);
    drawer.classList.remove("is-open");
    syncTrigger();
    if (immediate || prefersReducedMotion()) {
      finishClose({ restoreFocus: shouldRestoreFocus });
    } else {
      hideTimer = windowRef.setTimeout(() => {
        if (!isOpen) {
          finishClose({ restoreFocus: shouldRestoreFocus });
        }
      }, CLOSE_ANIMATION_MS);
    }
    return true;
  }

  function open() {
    if (isOpen) {
      closeButton.focus({ preventScroll: true });
      return true;
    }
    isOpen = true;
    previousFocus = root.activeElement;
    windowRef.clearTimeout(hideTimer);
    drawer.hidden = false;
    shell.inert = true;
    syncTrigger();
    showList();
    void loadSources();
    const reveal = () => drawer.classList.add("is-open");
    windowRef.requestAnimationFrame?.(reveal) || reveal();
    focusTimer = windowRef.setTimeout(() => closeButton.focus({ preventScroll: true }), 0);
    return true;
  }

  function reset() {
    loadSerial += 1;
    items = [];
    removingIds.clear();
    isOpen = false;
    previousFocus = null;
    windowRef.clearTimeout(hideTimer);
    windowRef.clearTimeout(focusTimer);
    drawer.classList.remove("is-open");
    drawer.hidden = true;
    shell.inert = false;
    showList();
    renderList();
    setMessage(listMessage);
    syncTrigger();
  }

  function handleKeydown(event) {
    if (!isOpen) {
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (event.key !== "Tab") {
      return;
    }
    const focusable = Array.from(panel.querySelectorAll(FOCUSABLE_SELECTOR)).filter(canReceiveFocus);
    if (focusable.length === 0) {
      return;
    }
    const currentIndex = focusable.indexOf(root.activeElement);
    const target = event.shiftKey
      ? focusable[currentIndex <= 0 ? focusable.length - 1 : currentIndex - 1]
      : focusable[currentIndex >= focusable.length - 1 ? 0 : currentIndex + 1];
    event.preventDefault();
    target.focus();
  }

  openButton.addEventListener("click", open);
  closeButton.addEventListener("click", () => close());
  drawer.addEventListener("click", (event) => {
    if (event.target === drawer) {
      close();
    }
  });
  addButton.addEventListener("click", () => showEditor());
  cancelButton.addEventListener("click", () => showList({ focus: true }));
  discardButton.addEventListener("click", () => showList({ focus: true }));
  form.addEventListener("submit", saveSource);
  form.elements.transportMode.forEach((input) => input.addEventListener("change", syncConditionalFields));
  hedgeEnabledInput.addEventListener("change", syncConditionalFields);
  publicSearchEnabledInput.addEventListener("change", syncConditionalFields);
  root.addEventListener("keydown", handleKeydown);
  renderList();
  syncConditionalFields();
  syncTrigger();

  return Object.freeze({ close, open, reset, isOpen: () => isOpen });
}
