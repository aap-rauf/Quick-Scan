(() => {
  if (!("serviceWorker" in navigator)) return;

  const workers = navigator.serviceWorker;
  const pageRelease = document.querySelector('meta[name="app-release"]').content;
  const search = document.getElementById("searchBox");
  const notice = document.getElementById("updateNotice");
  const updateKey = "easy-scan-updated";
  let registration;
  let pendingRelease;
  let checking = false;
  let reloading = false;

  try {
    if (sessionStorage.getItem(updateKey) === pageRelease) {
      sessionStorage.removeItem(updateKey);
      notice.hidden = false;
      requestAnimationFrame(() => {
        notice.textContent = "Easy Scan updated";
      });
      setTimeout(() => { notice.hidden = true; }, 5000);
    }
  } catch {
    // Updates still work when session storage is unavailable.
  }

  function applyUpdate() {
    if (!pendingRelease || reloading || document.hidden || search.value ||
        document.querySelector("dialog[open], .loader-container")) return;

    reloading = true;
    observer.disconnect();
    try {
      sessionStorage.setItem(updateKey, pendingRelease);
    } catch {
      // The notice is optional when session storage is unavailable.
    }
    location.reload();
  }

  const observer = new MutationObserver(applyUpdate);

  function readRelease() {
    pendingRelease = undefined;
    observer.disconnect();
    workers.controller?.postMessage({ type: "app-release" });
  }

  workers.addEventListener("message", event => {
    if (event.source !== workers.controller || event.data?.type !== "app-release" ||
        typeof event.data.release !== "string" || event.data.release === pageRelease) return;
    pendingRelease = event.data.release;
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["open"]
    });
    applyUpdate();
  });

  async function checkUpdate() {
    if (!registration || checking || document.hidden || !navigator.onLine) return;
    checking = true;
    try {
      await registration.update();
    } catch {
      // Retry when the app returns to the foreground or reconnects.
    } finally {
      checking = false;
    }
  }

  workers.addEventListener("controllerchange", readRelease);
  search.addEventListener("input", () => queueMicrotask(applyUpdate));
  document.addEventListener("visibilitychange", () => {
    applyUpdate();
    checkUpdate();
  });
  window.addEventListener("pageshow", checkUpdate);
  window.addEventListener("online", checkUpdate);
  setInterval(checkUpdate, 60000);

  workers.register("./service-worker.js", { updateViaCache: "none" }).then(result => {
    registration = result;
    readRelease();
    checkUpdate();
  }).catch(error => console.warn("Service worker registration failed", error));
})();
