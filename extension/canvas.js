(() => {
  "use strict";
  const KEY = "animacuan_canvas_pending_scene_v1", DB = "animacuan_storyboard_images_v1";
  const gallery = document.getElementById("gallery");
  function openDb() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB, 1);
      request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains("images")) request.result.createObjectStore("images"); };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  async function readImage(key) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("images", "readonly"), request = tx.objectStore("images").get(key);
      request.onsuccess = () => { db.close(); resolve(request.result || ""); };
      request.onerror = () => { db.close(); reject(request.error); };
    });
  }
  async function render() {
    const stored = await chrome.storage.local.get(KEY), scenes = stored[KEY]?.scenes || [];
    gallery.replaceChildren(); let shown = 0;
    for (const scene of scenes) {
      if (!scene.imageKey) continue;
      const src = await readImage(scene.imageKey); if (!src) continue;
      const image = document.createElement("img");
      image.src = src; image.alt = "Hasil gambar storyboard scene " + scene.sceneNumber;
      gallery.appendChild(image); shown++;
    }
    if (!shown) {
      const empty = document.createElement("p"); empty.className = "empty";
      empty.textContent = "Belum ada gambar storyboard."; gallery.appendChild(empty);
    }
  }
  chrome.storage.onChanged.addListener((changes, area) => { if (area === "local" && changes[KEY]) render().catch(console.error); });
  window.addEventListener("focus", () => render().catch(console.error));
  render().catch(error => { gallery.textContent = "Gambar belum dapat dimuat: " + error.message; });
})();