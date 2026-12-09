(() => {
  const trackMatch = window.location.pathname.match(/^\/track\/([^/]+)\/?$/);
  if (trackMatch) {
    let orderNumber = trackMatch[1];
    try {
      orderNumber = decodeURIComponent(orderNumber);
    } catch {
      orderNumber = "";
    }
    document.body.dataset.orderNumber = orderNumber;
    const heading = document.querySelector(".tr-order-num");
    if (heading) heading.textContent = orderNumber ? `Order ${orderNumber}` : "Track order";
  }

  const deliveryMatch = window.location.pathname.match(/^\/delivery\/order\/(\d+)\/?$/);
  if (deliveryMatch) document.body.dataset.orderId = deliveryMatch[1];

  const nativeFetch = window.fetch.bind(window);
  const bridgeReady = import("/static/js/convex-bridge.bundle.js").then(() => {
    const handler = window.__SUREN_HANDLE_API__;
    if (typeof handler !== "function") throw new Error("The Convex request bridge did not initialize.");
    return handler;
  });
  window.fetch = (input, init) => {
    let requestUrl;
    try {
      requestUrl = new URL(input instanceof Request ? input.url : String(input), window.location.origin);
    } catch {
      return nativeFetch(input, init);
    }
    if (requestUrl.origin === window.location.origin && requestUrl.pathname.startsWith("/api/")) {
      return bridgeReady.then(handler => handler(input, init));
    }
    return nativeFetch(input, init);
  };

  if (window.SUREN_CONFIG?.environment === "staging" && /^\/admin\/?$/.test(window.location.pathname)) {
    const main = document.querySelector(".admin-layout .main");
    if (main) {
      const panel = document.createElement("section");
      panel.className = "dashboard-maintenance";
      panel.style.marginBottom = "16px";
      const label = document.createElement("p");
      label.textContent = "Staging setup: load the checked-in public menu and site content. This seed contains no customer or order data.";
      const button = document.createElement("button");
      button.className = "btn-sm btn-outline";
      button.type = "button";
      button.textContent = "Initialize staging catalog";
      const status = document.createElement("p");
      status.setAttribute("role", "status");
      button.addEventListener("click", async () => {
        button.disabled = true;
        status.textContent = "Loading the public catalog…";
        try {
          const seedResponse = await nativeFetch("/public-seed.json", { cache: "no-store" });
          if (!seedResponse.ok) throw new Error("The repository catalog seed could not be loaded.");
          const seed = await seedResponse.json();
          const resultResponse = await window.fetch("/api/admin/seed", {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(seed),
          });
          const result = await resultResponse.json();
          if (!resultResponse.ok || !result.ok) throw new Error(result.error || "Catalog setup failed.");
          status.textContent = result.alreadySeeded ? "The staging catalog was already initialized." : "Staging catalog initialized.";
          window.setTimeout(() => window.location.reload(), 700);
        } catch (error) {
          status.textContent = error instanceof Error ? error.message : "Catalog setup failed.";
          button.disabled = false;
        }
      });
      panel.append(label, button, status);
      main.prepend(panel);
    }
  }
})();
