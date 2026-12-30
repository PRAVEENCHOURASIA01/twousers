// These functions run inside the page, so they can't use anything from outside their own body.

export interface PageLink {
  address: string;
  text: string;
}

export interface PageControl {
  /** Points at the element in the list kept on `window` until the next look. */
  index: number;
  role: string;
  name: string;
  address: string | null;
  /** Ids and class names, only used to judge a control that has no readable name. */
  hint: string;
}

export interface PageLook {
  links: PageLink[];
  controls: PageControl[];
  forms: string[];
  uploads: number;
  /** Changes when the visible structure of the page changes, but not when only numbers do. */
  signature: string;
}

export function lookAtPage(): PageLook {
  const CONTROLS = 'button, [role="button"], [role="tab"], [role="menuitem"], [role="treeitem"], summary, input[type="button"], [aria-expanded], [aria-haspopup], [onclick], a:not([href]), a[href^="#"], a[href^="javascript:"]';
  const all: Element[] = [];
  const gather = (root: Document | ShadowRoot): void => {
    for (const element of root.querySelectorAll("*")) {
      if (element.localName === "nextjs-portal") continue; // the Next.js development overlay
      all.push(element);
      if (element.shadowRoot) gather(element.shadowRoot);
    }
  };
  gather(document);

  const visible = (element: Element): boolean => {
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  };
  const nameOf = (element: Element): string => {
    const labelled = (element.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((id) => (id && document.getElementById(id)?.textContent) || "").join(" ").trim();
    const text = element instanceof HTMLElement ? element.innerText : (element.textContent ?? "");
    const images = [...element.querySelectorAll("img[alt], svg title")].map((image) => image.getAttribute("alt") ?? image.textContent ?? "").join(" ");
    return [element.getAttribute("aria-label"), labelled, text, element.getAttribute("title"), images, element instanceof HTMLInputElement ? element.value : ""]
      .filter(Boolean)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120);
  };

  const links: PageLink[] = [];
  const controls: PageControl[] = [];
  const kept: Element[] = [];
  const forms = new Set<string>();
  let uploads = 0;
  const outline: string[] = [];

  const consider = (element: Element): void => {
    const input = element as HTMLInputElement | HTMLButtonElement;
    const submits = (element.localName === "button" || element.localName === "input") && /^(submit|image|reset)$/.test(input.type) && (input.form !== null || input.type !== "submit");
    if (submits || element.matches(':disabled, [aria-disabled="true"], [role="switch"], [role="checkbox"], [role="radio"]')) return;
    if (kept.some((other) => other.contains(element))) return;
    const attributes = [...element.attributes];
    controls.push({
      index: kept.push(element) - 1,
      role: element.getAttribute("role") ?? element.localName,
      name: nameOf(element),
      address: element.getAttribute("formaction") ?? element.getAttribute("data-href") ?? element.getAttribute("data-url"),
      hint: [element.id, element.getAttribute("class"), element.getAttribute("name"), element.getAttribute("data-testid"), element.getAttribute("data-action"), ...attributes.filter(({ name }) => /^(hx|data-hx)-(delete|put|patch|post)$/.test(name)).map(({ name }) => name)].filter(Boolean).join(" "),
    });
  };

  for (const element of all) {
    if (element.localName === "form") forms.add(`${location.pathname} ${(element.getAttribute("method") ?? "get").toLowerCase()} ${element.getAttribute("action") ?? ""}`);
    if (element.matches('input[type="file"]')) uploads++;
    const isLink = (element.localName === "a" || element.localName === "area") && element.hasAttribute("href") && !/^(#|javascript:)/i.test(element.getAttribute("href")!);
    const isRoute = element.localName === "a" && /^#!?\//.test(element.getAttribute("href") ?? "");
    if (isLink || isRoute) {
      const address = (element as HTMLAnchorElement).href;
      if (typeof address === "string") links.push({ address, text: nameOf(element) });
      outline.push(`a ${nameOf(element)}`);
      continue;
    }
    if (element.matches(CONTROLS)) {
      if (visible(element)) consider(element);
    } else if (element instanceof HTMLElement && !element.closest("a[href], button, label") && getComputedStyle(element).cursor === "pointer" && element.parentElement && getComputedStyle(element.parentElement).cursor !== "pointer" && !element.matches("input, select, textarea") && visible(element)) {
      consider(element); // rows and cards made clickable with a script
    }
    if (/^h[1-6]$/.test(element.localName) || element.getAttribute("role") === "dialog") outline.push(`${element.localName} ${nameOf(element)}`);
  }
  outline.push(...controls.map(({ role, name }) => `${role} ${name}`));
  (window as unknown as { __twousers: Element[] }).__twousers = kept;
  return { links, controls, forms: [...forms], uploads, signature: outline.join("\n").replace(/\d+/g, "0") };
}

/** Runs before any script of the page. Forms are never submitted, and side channels the guard can't read are off. */
export function preparePage(stored: Record<string, Record<string, string>>): void {
  addEventListener("submit", (event) => (event.preventDefault(), event.stopImmediatePropagation()), true);
  window.print = () => {};
  for (const name of ["WebTransport", "RTCPeerConnection", "webkitRTCPeerConnection"]) {
    Object.defineProperty(window, name, { value: undefined, configurable: true });
  }
  try {
    const mine = stored[location.origin];
    if (mine && !sessionStorage.getItem("twousers-restored")) {
      for (const [key, value] of Object.entries(mine)) sessionStorage.setItem(key, value);
      sessionStorage.setItem("twousers-restored", "1");
    }
  } catch {
    // Pages without an address of their own have no storage.
  }
}
