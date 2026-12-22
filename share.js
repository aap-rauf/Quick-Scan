(() => {
  const dialog = document.getElementById("shareDialog");
  const urlField = document.getElementById("shareUrl");
  const canvas = document.getElementById("shareQr");
  const status = document.getElementById("shareStatus");
  const appUrl = new URL("./", window.location.href).href;
  urlField.value = appUrl;

  function drawQr() {
    const qr = qrcode(0, "M");
    qr.addData(appUrl);
    qr.make();

    const size = qr.getModuleCount();
    const quietZone = 4;
    const scale = 8;
    canvas.width = canvas.height = (size + quietZone * 2) * scale;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#000";
    for (let row = 0; row < size; row += 1) {
      for (let column = 0; column < size; column += 1) {
        if (qr.isDark(row, column)) {
          ctx.fillRect((column + quietZone) * scale, (row + quietZone) * scale, scale, scale);
        }
      }
    }
    canvas.hidden = false;
  }

  document.getElementById("shareApp").addEventListener("click", () => {
    status.textContent = "";
    if (canvas.hidden) {
      try {
        drawQr();
      } catch {
        status.textContent = "QR code unavailable. You can still copy the app link.";
      }
    }
    dialog.showModal();
  });

  document.getElementById("copyShareUrl").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(appUrl);
      status.textContent = "Link copied";
    } catch {
      urlField.focus();
      urlField.select();
      status.textContent = "The link is selected. Use your device’s Copy command.";
    }
  });
})();
