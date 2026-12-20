// ============================================================
// EASY SCAN
// CACHE-FIRST INVENTORY + BACKGROUND SHEET UPDATE
// + LAST 10 SEARCH HISTORY
// ============================================================

// Both GitHub Pages apps share this read-only feed cache. Never store local overrides here.
const sharedSheet = (() => {
  const base = 'https://docs.google.com/spreadsheets/d/1vtZ2Xmb4eKPFs_v-D-nVNAm2_d2TtqqaMFO93TtaKxM/gviz/tq?headers=1&tqx=out:json&';
  const feeds = {
    products: ['gid=194156590&range=A1:D', ['sku','product name','barcodes']],
    stores: ['gid=97757198&range=A1:B', ['store name','store id']]
  };
  const db = new Promise((resolve,reject)=>{
    const req=indexedDB.open('shared-store-directory-v1',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('feeds');
    req.onsuccess=()=>resolve(req.result);
    req.onerror=req.onblocked=()=>reject(req.error);
  }).catch(()=>null);
  async function cache(key,value){
    const conn=await db;
    if(!conn)return;
    return new Promise((resolve,reject)=>{
      const tx=conn.transaction('feeds',value?'readwrite':'readonly');
      const store=tx.objectStore('feeds');
      const req=value?store.put(value,key):store.get(key);
      tx.oncomplete=()=>resolve(req.result);
      tx.onabort=tx.onerror=()=>reject(tx.error);
    }).catch(()=>null);
  }
  async function read(key,force=false){
    const previous=await cache(key);
    if(!force && previous && Date.now()-previous.at<870000)return previous;
    try{
      const [query,headers]=feeds[key];
      const response=await fetch(base+query,{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(30000)});
      if(!response.ok)throw Error('Sheet unavailable');
      const text=await response.text();
      const result=JSON.parse(text.slice(text.indexOf('{'),text.lastIndexOf('}')+1));
      const table=result.table;
      if(!headers.every((h,i)=>table?.cols[i]?.label.trim().toLowerCase()===h))throw Error('Unexpected sheet headers');
      const category=/^(parent[ _])?category$/i.test(table.cols[3]?.label?.trim());
      const rows=table.rows.map(r=>headers.map((_,i)=>String(r.c[i]?.v??'').trim())
        .concat(category?[String(r.c[3]?.v??'').trim()]:[])).filter(r=>r[0]&&r[1]);
      if(!rows.length || (key==='products'&&!rows.some(r=>r[2]&&r[0]!=='VVVVVV'&&r[0]!=='DISLO')))throw Error('Empty sheet');
      const fresh={at:Date.now(),version:result.sig,rows};
      await cache(key,fresh);
      return fresh;
    }catch(e){
      if(!previous)throw e;
      return {...previous,offline:true};
    }
  }
  return {cache,read:(key,force)=>navigator.locks?.request?
    navigator.locks.request('shared-sheet-'+key,()=>read(key,force)):read(key,force)};
})();


const INVENTORY_CACHE_KEY = "easyScanInventory";
const INVENTORY_VERSION_KEY = "easyScanInventoryVersion";

// Extra offline backup.
// This keeps a second copy of the processed inventory in Cache Storage,
// so the app can recover even if localStorage is unavailable.
const INVENTORY_BACKUP_CACHE = "easyScanInventoryBackup-v1";
const INVENTORY_BACKUP_URL = "./__easy_scan_inventory_backup__.json";

const SEARCH_HISTORY_KEY = "easyScanSearchHistory";
const MAX_HISTORY = 10;
const BARCODE_BAR_WIDTH = 3.5; // Lower to narrow bars; raise to widen them.

let data = [];
let dataReady = false;
let loadFailed = false;

let searchHistoryTimer = null;


// ============================================================
// APP START
// ============================================================

document.addEventListener("DOMContentLoaded", () => {

  const resultEl =
    document.getElementById("result");

  const searchBox =
    document.getElementById("searchBox");

  const themeToggle =
    document.getElementById("themeToggle");

  const refreshButton =
    document.getElementById("refreshDataButton");


  // ==========================================================
  // RESTORE THEME
  // ==========================================================

  const savedTheme =
    localStorage.getItem("theme") || "light";

  document.documentElement.setAttribute(
    "data-theme",
    savedTheme
  );

  if (themeToggle) {

    themeToggle.textContent =
      savedTheme === "light"
        ? "🌙"
        : "☀️";

    themeToggle.addEventListener("click", () => {

      const html =
        document.documentElement;

      const current =
        html.getAttribute("data-theme");

      const next =
        current === "light"
          ? "dark"
          : "light";

      html.setAttribute(
        "data-theme",
        next
      );

      localStorage.setItem(
        "theme",
        next
      );

      themeToggle.textContent =
        next === "light"
          ? "🌙"
          : "☀️";

    });

  }


  // ==========================================================
  // TITLE CLICK = MANUAL REFRESH
  // ==========================================================

  if (refreshButton) {

    refreshButton.addEventListener(
      "click",
      () => {

        reloadSheetData();
        refreshDirectory(true);

      }
    );

  }


  // ==========================================================
  // CACHE-FIRST START
  // ==========================================================

  const activateInventory = (inventory) => {
    data = inventory;
    dataReady = true;
    loadFailed = false;
    resultEl.innerHTML = "";
    renderHistory();
    updateInventoryInBackground();

    // Keep a query entered while Cache Storage was loading.
    if (searchBox.value.trim()) {
      searchBox.dispatchEvent(
        new Event("input", { bubbles: true })
      );
    }
  };

  const savedInventory = getSavedInventory();

  if (savedInventory) {
    activateInventory(savedInventory);
  } else {
    // localStorage can be unavailable or exceed its quota even when
    // Cache Storage still has the last successful inventory.
    getInventoryBackup().then(backup => {
      if (backup && Array.isArray(backup.data)) {
        saveInventory(backup.data, backup.version);
        activateInventory(backup.data);
        return;
      }

      showFirstLoad();
    });
  }


  // ==========================================================
  // SEARCH
  // ==========================================================

  searchBox.addEventListener("input", (e) => {

    if (!dataReady) {
      return;
    }


    const q =
      e.target.value
        .trim()
        .toLowerCase();


    // Cancel previous history timer
    clearTimeout(searchHistoryTimer);


    // Empty search
    if (!q) {

      resultEl.innerHTML = "";

      renderHistory();

      return;
    }


    // ========================================================
    // FIND PRODUCTS
    // ========================================================

    const results =
      data.filter(item =>

        item.searchBarcodes.some(
          barcode =>
            barcode.endsWith(q)
        )

        ||

        item.searchSku.endsWith(q)

      );


    // ========================================================
    // NOT FOUND
    // ========================================================

    if (results.length === 0) {

      resultEl.innerHTML = `

        <div style="
          text-align:center;
          color:var(--color-accent);
          font-weight:600;
          margin-top:8px;
        ">
          Not Found
        </div>

      `;

      return;
    }


    // ========================================================
    // FIRST RESULT
    // ========================================================

    // An exact scan should win over an earlier suffix-only match.
    const item =
      results.find(result => result.searchBarcodes.includes(q)) ||
      results.find(result => result.searchSku === q) ||
      results[0];


    // ========================================================
    // BARCODE DISPLAY
    // ========================================================

    const barcodes = Array.isArray(item.barcodes)
      ? item.barcodes
          .filter(barcode => barcode !== null && barcode !== undefined && String(barcode).trim())
          .map(barcode => String(barcode).trim())
      : [];

    if (barcodes.length === 0 && item.primaryBarcode) {
      barcodes.push(String(item.primaryBarcode).trim());
    }

    // Prefer the barcode that matched the search, falling back to the
    // product's first barcode for SKU searches.
    let selectedBarcode =
      barcodes.find(barcode => barcode.toLowerCase() === q) ||
      (String(item.sku || "").toLowerCase() === q
        ? ""
        : barcodes.find(barcode => barcode.toLowerCase().endsWith(q))) ||
      barcodes[0] || "";

    const barcodeDisplay = `
      <span class="barcode-values" id="barcode-values">${escapeHtml(selectedBarcode || "Unavailable")}</span>
      ${barcodes.length > 1
        ? `<button type="button" class="more" aria-controls="barcode-options" aria-expanded="false" aria-label="Show more barcodes">More</button>`
        : ""}
    `;


    // ========================================================
    // RESULT CARD
    // ========================================================

    resultEl.innerHTML = `

      <div class="card product-card">
        <h2 class="product-name">${escapeHtml(item.name)}</h2>

        <div class="product-details">
          <p class="product-line">
            <span class="product-label">SKU:</span>
            ${escapeHtml(item.sku)}
          </p>

          <p class="product-line">
            <span class="product-label">Barcodes:</span>
            <span class="barcode-list">${barcodeDisplay}</span>
          </p>

          ${barcodes.length > 1 ? `
            <div class="barcode-options" id="barcode-options" role="group" aria-label="Choose a barcode" hidden></div>
          ` : ""}
        </div>

        ${selectedBarcode ? `
          <div class="barcode-img">
            <svg
              id="barcodeSvg"
              role="img"
              aria-label="Barcode for ${escapeHtml(selectedBarcode)}"
            ></svg>
          </div>
          <p class="barcode-error" role="status" hidden>Barcode image unavailable. Use the number above.</p>
        ` : ""}
      </div>

    `;


    // ========================================================
    // CHOOSE A DIFFERENT BARCODE
    // ========================================================

    const barcodeList =
      resultEl.querySelector(".barcode-list");

    const barcodeValues =
      barcodeList?.querySelector(".barcode-values");

    const more =
      barcodeList?.querySelector(".more");

    const barcodeOptions =
      resultEl.querySelector("#barcode-options");


    // ========================================================
    // GENERATE BARCODE
    // ========================================================

    const barcodeSvg = resultEl.querySelector("#barcodeSvg");
    const barcodeError = resultEl.querySelector(".barcode-error");

    function renderSelectedBarcode() {
      if (barcodeValues) {
        barcodeValues.textContent = selectedBarcode || "Unavailable";
      }

      if (!barcodeSvg) return;

      barcodeSvg.setAttribute("aria-label", `Barcode for ${selectedBarcode}`);
      try {
        if (typeof JsBarcode === "undefined") {
          throw new Error("Barcode library is unavailable");
        }

        JsBarcode(barcodeSvg, selectedBarcode, {
          format: "code128",
          lineColor: "#000",
          width: BARCODE_BAR_WIDTH,
          height: 150,
          displayValue: false,
          margin: 8
        });

        barcodeSvg.hidden = false;
        barcodeSvg.removeAttribute("hidden");
        if (barcodeError) barcodeError.hidden = true;
      } catch (error) {
        barcodeSvg.setAttribute("hidden", "");
        if (barcodeError) barcodeError.hidden = false;
        console.warn("Could not generate barcode:", error);
      }
    }

    if (more && barcodeOptions) {
      const optionButtons = [];

      barcodes.forEach(barcode => {
        const option = document.createElement("button");
        option.type = "button";
        option.className = "barcode-option";
        option.textContent = barcode;
        option.setAttribute("aria-pressed", String(barcode === selectedBarcode));
        option.addEventListener("click", () => {
          selectedBarcode = barcode;
          optionButtons.forEach(button => {
            button.setAttribute("aria-pressed", String(button.textContent === selectedBarcode));
          });
          renderSelectedBarcode();
          barcodeOptions.hidden = true;
          more.setAttribute("aria-expanded", "false");
          more.setAttribute("aria-label", "Show more barcodes");
          more.textContent = "More";
          more.focus();
        });
        optionButtons.push(option);
        barcodeOptions.appendChild(option);
      });

      more.addEventListener("click", () => {
        const expanded = more.getAttribute("aria-expanded") === "true";
        barcodeOptions.hidden = expanded;
        more.setAttribute("aria-expanded", String(!expanded));
        more.setAttribute("aria-label", expanded ? "Show more barcodes" : "Close barcode choices");
        more.textContent = expanded ? "More" : "Close";
      });
    }

    renderSelectedBarcode();


    // ========================================================
    // SAVE SEARCH AFTER 2 SECONDS
    // ========================================================

  searchHistoryTimer =
  setTimeout(() => {

    searchHistoryTimer = null;
    saveSearchHistory(
      q,
      item.name,
      selectedBarcode,
      item.sku
    );

  }, 2000);
    
    // Show history underneath card
    setTimeout(() => {

      renderHistory();

    }, 0);

  });

});


// ============================================================
// FIRST EVER LOAD
// ============================================================

function showFirstLoad() {

  const resultEl =
    document.getElementById("result");


  resultEl.innerHTML = `

    <div class="loader-container">

      <div class="loader-bar">

        <div
          id="loaderFill"
          class="loader-fill"
          style="width:0%"
        ></div>

      </div>

      <div
        id="loaderText"
        class="loader-text"
      >
        Loading... 0%
      </div>

    </div>

  `;


  const loaderFill =
    document.getElementById(
      "loaderFill"
    );

  const loaderText =
    document.getElementById(
      "loaderText"
    );


  let progress = 0;


  const progressInterval =
    setInterval(() => {

      if (progress < 92) {

        progress =
          Math.min(
            92,
            progress + Math.random() * 6
          );

        loaderFill.style.width =
          progress + "%";

        loaderText.textContent =
          `Loading... ${Math.floor(progress)}%`;

      }

    }, 140);


  downloadLatestInventory()

    .then(result => {

      clearInterval(
        progressInterval
      );


      loaderFill.style.width =
        "100%";

      loaderText.textContent =
        "Loading... 100%";


      data =
        result.data;


      dataReady = true;
      loadFailed = false;


      saveInventory(
        result.data,
        result.version
      );


      setTimeout(() => {

        resultEl.innerHTML = "";

        renderHistory();

      }, 260);

    })


    .catch(error => {

      clearInterval(
        progressInterval
      );


      console.error(
        "First inventory load failed:",
        error
      );


      loadFailed = true;
      dataReady = false;


      loaderFill.style.width =
        "100%";

      loaderText.textContent =
        "Error!";


      resultEl.innerHTML = `

        <div style="
          text-align:center;
          color:var(--color-accent);
          font-weight:600;
          margin-top:8px;
        ">

          Loading Failed,<br>
          Check your Network Connection.<br><br>

          <button
            id="reloadBtn"
            style="
              background:transparent;
              border:1px solid var(--color-accent);
              color:var(--color-accent);
              border-radius:8px;
              padding:8px 16px;
              font-size:15px;
              font-weight:600;
              cursor:pointer;
            "
          >
            ⟳ Reload
          </button>

        </div>

      `;


      const reloadBtn =
        document.getElementById(
          "reloadBtn"
        );


      if (reloadBtn) {

        reloadBtn.addEventListener(
          "click",
          () => location.reload()
        );

      }

    });

}


// ============================================================
// BACKGROUND SHEET CHECK
// ============================================================

async function updateInventoryInBackground() {

  // Do absolutely nothing when offline.
  if (!navigator.onLine) {

    console.log(
      "Easy Scan: Offline. Cache remains active."
    );

    return;

  }


  try {

    const result =
      await downloadLatestInventory();


    const newVersion =
      result.version;


    const oldVersion =
      localStorage.getItem(
        INVENTORY_VERSION_KEY
      );


    // ========================================================
    // NO CHANGE
    // ========================================================

    if (
      oldVersion &&
      oldVersion === newVersion
    ) {

      console.log(
        "Easy Scan: Sheet unchanged."
      );

      return;

    }


    // ========================================================
    // SHEET CHANGED
    // ========================================================

    console.log(
      "Easy Scan: Sheet changed. Updating cache."
    );


    saveInventory(
      result.data,
      newVersion
    );


    // Replace active data
    data =
      result.data;


    dataReady = true;
    loadFailed = false;


    // IMPORTANT:
    // Do NOT destroy the user's current result.
    // The new inventory will be used for the next search.

  }

  catch (error) {

    // NEVER break the app because Sheet is unavailable.

    console.log(
      "Easy Scan: Background update unavailable. Using cache."
    );

  }

}


// ============================================================
// DOWNLOAD GOOGLE SHEET
// ============================================================

async function downloadLatestInventory(force=false) {
  try {
    const feed=await sharedSheet.read('products',force);
    const newData=processSheetData(feed.rows);
    const version =
      createDataVersion(
        newData
      );


    // Save a second offline copy in Cache Storage.
    await saveInventoryBackup(
      newData,
      version
    );


    return {
      data: newData,
      version: version
    };

  }

  catch (networkError) {

    // --------------------------------------------------------
    // OFFLINE FALLBACK
    // --------------------------------------------------------
    // If Google Sheets cannot be reached, recover the last
    // successful inventory from Cache Storage.
    // --------------------------------------------------------

    const backup =
      await getInventoryBackup();


    if (backup) {

      console.log(
        "Easy Scan: Using offline inventory backup."
      );

      return backup;

    }


    throw networkError;

  }

}


// ============================================================
// OFFLINE INVENTORY BACKUP
// ============================================================

let backedUpVersion;
async function saveInventoryBackup(
  inventory,
  version
) {

  try {

    const cache =
      await caches.open(
        INVENTORY_BACKUP_CACHE
      );

    const payload =
      JSON.stringify({
        data: inventory,
        version: version
      });


    await cache.put(
      INVENTORY_BACKUP_URL,
      new Response(
        payload,
        {
          headers: {
            "Content-Type":
              "application/json"
          }
        }
      )
    );
    backedUpVersion=version;

  }

  catch (error) {

    console.log(
      "Easy Scan: Could not save offline backup.",
      error
    );

  }

}


async function getInventoryBackup() {

  try {

    const cache =
      await caches.open(
        INVENTORY_BACKUP_CACHE
      );


    const response =
      await cache.match(
        INVENTORY_BACKUP_URL
      );


    if (!response) {
      return null;
    }


    const payload =
      await response.json();


    if (
      !payload ||
      !Array.isArray(payload.data)
    ) {

      return null;

    }


    return {
      data: payload.data,
      version: String(
        payload.version || ""
      )
    };

  }

  catch (error) {

    console.log(
      "Easy Scan: Offline backup unavailable.",
      error
    );

    return null;

  }

}

// ============================================================
// PROCESS GOOGLE SHEET JSON
// ============================================================

function processSheetData(rows) {
  return rows.map(([skuOriginal,nameOriginal,barcodeCell]) => {
      const barcodeList =
        barcodeCell

          ? barcodeCell
              .split(/[,;|]/)
              .map(
                b => b.trim()
              )
              .filter(Boolean)

          : [];


      return {

        sku:
          skuOriginal,

        name:
          nameOriginal,

        barcodes:
          barcodeList,

        primaryBarcode:
          barcodeList[0] || "",

        searchSku:
          String(
            skuOriginal
          ).toLowerCase(),

        searchBarcodes:
          barcodeList.map(
            b =>
              b.toLowerCase()
          )

      };

    }
  );

}


// ============================================================
// SAVE INVENTORY CACHE
// ============================================================

function saveInventory(
  inventory,
  version
) {

  try {

    // Keep large snapshots out of the quota shared with PO drafts.
    if(backedUpVersion===version && inventory.length>5000){
      localStorage.removeItem(INVENTORY_CACHE_KEY);
      localStorage.setItem(INVENTORY_VERSION_KEY,version);
      return;
    }
    localStorage.setItem(
      INVENTORY_CACHE_KEY,
      JSON.stringify(
        inventory
      )
    );


    localStorage.setItem(
      INVENTORY_VERSION_KEY,
      version
    );


  }

  catch (error) {

    console.error(
      "Could not save inventory:",
      error
    );

  }

}


// ============================================================
// GET INVENTORY CACHE
// ============================================================

function getSavedInventory() {

  try {

    const saved =
      localStorage.getItem(
        INVENTORY_CACHE_KEY
      );


    if (!saved) {
      return null;
    }


    const parsed =
      JSON.parse(saved);


    if (!Array.isArray(parsed)) {
      return null;
    }


    return parsed;

  }

  catch (error) {

    console.error(
      "Inventory cache error:",
      error
    );


    return null;

  }

}


// ============================================================
// INVENTORY VERSION
// ============================================================

function createDataVersion(
  inventory
) {

  const text =
    JSON.stringify(
      inventory
    );


  let hash = 0;


  for (
    let i = 0;
    i < text.length;
    i++
  ) {

    hash =
      (
        (hash << 5) -
        hash
      ) +
      text.charCodeAt(i);


    hash |= 0;

  }


  return String(hash);

}


// ============================================================
// MANUAL REFRESH
// ============================================================

async function reloadSheetData() {

  const resultEl =
    document.getElementById(
      "result"
    );


  resultEl.innerHTML = `

    <div class="loader-container">

      <div class="loader-bar">

        <div
          id="loaderFill"
          class="loader-fill"
          style="width:0%"
        ></div>

      </div>

      <div
        id="loaderText"
        class="loader-text"
      >
        Refreshing... 0%
      </div>

    </div>

  `;


  const loaderFill =
    document.getElementById(
      "loaderFill"
    );

  const loaderText =
    document.getElementById(
      "loaderText"
    );


  let progress = 0;


  const interval =
    setInterval(() => {

      if (progress < 93) {

        progress +=
          Math.random() * 6;


        loaderFill.style.width =
          progress + "%";


        loaderText.textContent =
          `Refreshing... ${Math.floor(progress)}%`;

      }

    }, 130);


  try {

    const result =
      await downloadLatestInventory(true);


    clearInterval(
      interval
    );


    loaderFill.style.width =
      "100%";


    loaderText.textContent =
      "Refreshing... 100%";


    const oldVersion =
      localStorage.getItem(
        INVENTORY_VERSION_KEY
      );


    // ========================================================
    // CHANGED
    // ========================================================

    if (
      !oldVersion ||
      oldVersion !== result.version
    ) {

      saveInventory(
        result.data,
        result.version
      );


      data =
        result.data;


      dataReady = true;
      loadFailed = false;


      setTimeout(() => {

        resultEl.innerHTML = `

          <div style="
            text-align:center;
            color:var(--color-accent);
            font-weight:600;
            margin-top:8px;
          ">
            Inventory Updated — Ready to Search
          </div>

        `;

      }, 260);

    }

    // ========================================================
    // NO CHANGE
    // ========================================================

    else {

      data =
        result.data;


      dataReady = true;
      loadFailed = false;


      setTimeout(() => {

        resultEl.innerHTML = `

          <div style="
            text-align:center;
            color:var(--color-accent);
            font-weight:600;
            margin-top:8px;
          ">
            No Changes — Ready to Search
          </div>

        `;

      }, 260);

    }

  }

  catch (error) {

    clearInterval(
      interval
    );


    console.log(
      "Manual refresh failed. Existing cache remains available."
    );


    const saved =
      getSavedInventory();


    if (saved) {

      data =
        saved;


      dataReady = true;
      loadFailed = false;


      resultEl.innerHTML = `

        <div style="
          text-align:center;
          color:var(--color-accent);
          font-weight:600;
          margin-top:8px;
        ">
          Offline — Saved Inventory Available
        </div>

      `;

    }

  }

}


// ============================================================
// SEARCH HISTORY
// ============================================================

function getSearchHistory() {

  try {

    const saved =
      localStorage.getItem(
        SEARCH_HISTORY_KEY
      );


    if (!saved) {
      return [];
    }


    const history =
      JSON.parse(saved);


    return Array.isArray(history)
      ? history
      : [];

  }

  catch (error) {

    return [];

  }

}


// ============================================================
// CLEAR SEARCH HISTORY
// ============================================================

function clearSearchHistory() {

  clearTimeout(searchHistoryTimer);
  searchHistoryTimer = null;

  try {

    localStorage.removeItem(
      SEARCH_HISTORY_KEY
    );

  }

  catch (error) {

    console.error(
      "Could not clear search history:",
      error
    );

    return;

  }

  const historyContainer =
    document.querySelector(
      ".search-history"
    );

  if (historyContainer) {
    historyContainer.remove();
  }

}


// ============================================================
// SAVE SEARCH
// ============================================================

function saveSearchHistory(
  query,
  productName,
  barcode,
  sku
) {

  query =
    String(query || "")
      .trim();

  if (!query) {
    return;
  }

  let history =
    getSearchHistory();

  // Convert old history strings to objects
  history =
    history.map(item => {

      if (typeof item === "string") {

        return {
          query: item,
          name: "",
          barcode: "",
          sku: ""
        };

      }

      return item;

    });

  // Remove duplicate search
  history =
    history.filter(item =>
      String(item.query || "").toLowerCase() !==
      query.toLowerCase()
    );

  // Add newest first
  history.unshift({
    query: query,
    name: String(productName || ""),
    barcode: String(barcode || ""),
    sku: String(sku || "")
  });

  // Keep only 10
  history =
    history.slice(
      0,
      MAX_HISTORY
    );

  localStorage.setItem(
    SEARCH_HISTORY_KEY,
    JSON.stringify(history)
  );

  renderHistory();

}


// ============================================================
// DISPLAY HISTORY
// ============================================================

function renderHistory() {

  const resultEl =
    document.getElementById(
      "result"
    );

  if (!resultEl) {
    return;
  }

  const history =
    getSearchHistory();

  // Remove old history
  const oldHistory =
    document.querySelector(
      ".search-history"
    );

  if (oldHistory) {
    oldHistory.remove();
  }

  if (history.length === 0) {
    return;
  }

  const historyContainer =
    document.createElement(
      "div"
    );

  historyContainer.className =
    "search-history";

  historyContainer.innerHTML = `

    <div class="search-history-header">
      <div class="search-history-title">
        Search History
      </div>

      <button
        type="button"
        class="clear-history-button"
        aria-label="Clear all search history"
      >
        Clear history
      </button>
    </div>

    <div class="search-history-list">

      ${history.map(
        (item, index) => {

          // Support old history
          if (typeof item === "string") {
            item = {
              query: item,
              name: ""
            };
          }

          return `

            <button
              class="search-history-item"
              data-history-index="${index}"
            >

              <span class="history-product-name">
                ${escapeHtml(
                  item.name || "Previous Search"
                )}
              </span>

              <span class="history-search-value">
                ${escapeHtml(
                  item.query || ""
                )}
              </span>

            </button>

          `;

        }
      ).join("")}

    </div>

  `;

  resultEl.appendChild(
    historyContainer
  );


  const clearHistoryButton =
    historyContainer.querySelector(
      ".clear-history-button"
    );

  if (clearHistoryButton) {

    clearHistoryButton.addEventListener(
      "click",
      () => {

        if (
          window.confirm(
            "Clear all search history?"
          )
        ) {
          clearSearchHistory();
        }

      }
    );

  }


  // ==========================================================
  // HISTORY CLICK
  // ==========================================================

  historyContainer
    .querySelectorAll(
      ".search-history-item"
    )
    .forEach(button => {

      button.addEventListener(
        "click",
        () => {

          const index =
            Number(
              button.dataset
                .historyIndex
            );

          const selected =
            history[index];

          if (!selected) {
            return;
          }

          const searchBox =
            document.getElementById(
              "searchBox"
            );

          if (!searchBox) {
            return;
          }

          const searchValue =
            typeof selected === "string"
              ? selected
              : selected.query;

          searchBox.value =
            searchValue;

          searchBox.dispatchEvent(
            new Event(
              "input",
              {
                bubbles: true
              }
            )
          );

        }
      );

    });

}

// ============================================================
// ESCAPE HTML
// ============================================================

function escapeHtml(s) {

  return String(s || "")
    .replace(
      /[&<>"']/g,
      function (m) {

        return ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;"

        }[m] || m);

      }
    );

}

let directory=[],directoryStatus='Loading stores…';
function drawDirectory(){
  const q=document.getElementById('storeFilter').value.trim().toLowerCase();
  const list=document.getElementById('directoryRows');
  list.replaceChildren();
  for(const [name,id] of directory){
    if(!(name+' '+id).toLowerCase().includes(q))continue;
    const entry=document.createElement('li'), detail=document.createElement('small');
    entry.textContent=name;
    detail.textContent=id;
    entry.append(detail);
    list.append(entry);
  }
  if(!list.childElementCount)list.textContent=directory.length?'No matching stores':directoryStatus;
}
async function refreshDirectory(force=false){
  try{
    directory=(await sharedSheet.read('stores',force)).rows.sort((a,b)=>a[0].localeCompare(b[0]));
  }catch{directoryStatus='Could not load stores. Try again when online.'}
  drawDirectory();
}
document.addEventListener('DOMContentLoaded',()=>{
  const open=document.getElementById('openStores');
  if(!open)return;
  const filter=document.getElementById('storeFilter');
  open.onclick=()=>{
    filter.value='';
    drawDirectory();
    document.getElementById('storeDirectory').showModal();
    filter.focus();
    void refreshDirectory();
  };
  filter.oninput=drawDirectory;
  void refreshDirectory();
  setInterval(()=>{
    if(!document.hidden){void refreshDirectory();void updateInventoryInBackground();}
  },900000);
});
