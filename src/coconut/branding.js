import {demoMode} from "../lib/demo-mode";
import {coconutGeneration} from "../../shared/chicken-live-generation";

const defaults = {name:"Coconut",logo:"",icon:""};
const manifestURL = "/api/coconut?action=manifest";
const manifest = document.querySelector('link[rel="manifest"]');
const gate = document.querySelector(".gate-brand");
const initial = {
  title:document.title, name:gate.querySelector("strong").textContent,
  logo:gate.querySelector("img").getAttribute("src"),
};
let signedInBrand = false;
let lastBrand;
let draft;

function updateIdentity(brand, version) {
  const name = brand?.name;
  const icon = brand?.icon;
  document.title = name || initial.title;
  gate.querySelector("strong").textContent = name || initial.name;
  gate.querySelector("img").src = brand?.logo || initial.logo;
  document.querySelector('link[rel="icon"]').href = icon || "/icons/favicon.ico";
  document.querySelector('link[rel="apple-touch-icon"]').href = icon || "/icons/apple-touch-icon.png";
  document.querySelector('meta[name="apple-mobile-web-app-title"]').content = name || "Coconut POS";
  if (!demoMode && navigator.onLine) manifest.href = manifestURL + "&v=" + version;
}

// The gate only reads the intentionally public app identity. The signed-in
// snapshot wins if a slow request arrives after login or an offline edit.
export async function loadGateIdentity() {
  if (demoMode || !navigator.onLine) return;
  try {
    const response = await fetch(manifestURL,{cache:"no-store"});
    if (!response.ok) return;
    const {workspace} = await response.json();
    if (workspace && !signedInBrand) updateIdentity(workspace,workspace.version);
    else if (workspace && navigator.onLine && lastBrand?.name === workspace.name) {
      manifest.href = manifestURL + "&v=" + workspace.version;
      if (workspace.icon && lastBrand.icon) document.querySelector('link[rel="apple-touch-icon"]').href = workspace.icon;
    }
  } catch { /* The bundled app icon and offline workspace remain available. */ }
}

export function applyBranding(brand) {
  if (signedInBrand && lastBrand?.name === brand?.name && lastBrand?.logo === brand?.logo && lastBrand?.icon === brand?.icon) return;
  signedInBrand = true;
  lastBrand = brand;
  updateIdentity(brand, Date.now());
}

export const editingIdentity = () => Boolean(draft);
export function discardIdentity() { draft = undefined; }

export const identityCard = `<section class="card identity-card" aria-labelledby="identity-title">
  <h3 id="identity-title">Workspace identity</h3>
  <div class="identity-content">
    <div class="identity-fields">
      <label for="ccBrandName">Workspace name</label>
      <input id="ccBrandName" maxlength="60" autocomplete="off" required>
      <div class="identity-pictures">
        ${["logo","icon"].map(kind => {
          const label = kind === "logo" ? "logo" : "app icon";
          return `<div class="identity-picture">
            <img id="ccPreview-${kind}" alt="${label} preview" width="56" height="56">
            <div><input hidden id="ccFile-${kind}" type="file" accept="image/*" aria-label="Upload ${label}">
            <button type="button" class="g" id="ccChoose-${kind}">Choose ${label}</button>
            <button type="button" class="identity-remove" id="ccRemove-${kind}" aria-label="Remove ${label}">Remove</button></div>
          </div>`;
        }).join("")}
      </div>
      <p class="mut">${demoMode ? "Demo changes stay on this device." : "The name and images appear on the sign-in screen and app shortcuts. Changes sync to other devices when online."}</p>
      <div class="identity-actions">
        <button type="button" class="b" id="ccBrandSave" disabled>Save changes</button>
        <button type="button" class="g" id="ccBrandCancel" hidden>Cancel</button>
        <span id="ccBrandStatus" role="status"></span>
      </div>
    </div>
  </div>
</section>`;

export async function preparePicture(file, size = 240, square = false) {
  const url = URL.createObjectURL(file);
  const image = new Image();
  const canvas = document.createElement("canvas");
  try {
    await new Promise((resolve,reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error("Could not open this image. Try a JPEG or PNG."));
      image.src = url;
    });
    const scale = Math.min(square ? Infinity : 1, size / Math.max(image.naturalWidth,image.naturalHeight));
    const width = Math.max(1,Math.round(image.naturalWidth * scale));
    const height = Math.max(1,Math.round(image.naturalHeight * scale));
    canvas.width = square ? size : width;
    canvas.height = square ? size : height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Unable to prepare this image.");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(image,(canvas.width-width)/2,(canvas.height-height)/2,width,height);
    if (square) {
      const png = canvas.toDataURL("image/png");
      if (png.startsWith("data:image/png;") && png.length <= 130000) return png;
    }
    for (const quality of [0.84,0.65,0.45,0.32]) {
      const jpeg = canvas.toDataURL("image/jpeg",quality);
      if (jpeg.startsWith("data:image/jpeg;") && jpeg.length <= (square ? 130000 : 100000)) return jpeg;
    }
    throw new Error("This image is too large. Try a smaller photo.");
  } finally {
    canvas.width = canvas.height = 0;
    URL.revokeObjectURL(url);
  }
}

export function bindIdentity(brand, save) {
  const el = id => document.getElementById(id);
  const name = el("ccBrandName"), status = el("ccBrandStatus");
  const saveButton = el("ccBrandSave"), cancel = el("ccBrandCancel");
  const saved = brand || defaults;
  let busy = false;
  function change() { return draft ??= {...saved}; }
  function update() {
    const value = draft || saved;
    for (const key of ["logo","icon"]) {
      el("ccPreview-"+key).src = value[key] || "/icons/app-icon-192.png";
      el("ccRemove-"+key).hidden = !value[key];
      el("ccRemove-"+key).disabled = el("ccChoose-"+key).disabled = busy;
    }
    name.disabled = busy;
    saveButton.disabled = busy || !draft || !value.name.trim();
    cancel.hidden = !draft;
    cancel.disabled = busy;
  }
  name.value = (draft || saved).name;
  name.oninput = () => { change().name = name.value; status.textContent = ""; update(); };
  for (const key of ["logo","icon"]) {
    const input = el("ccFile-"+key);
    el("ccChoose-"+key).onclick = () => input.click();
    el("ccRemove-"+key).onclick = () => { change()[key] = ""; update(); };
    input.onchange = async () => {
      const file = input.files[0];
      if (!file || busy) return;
      input.value = "";
      busy = true;
      status.textContent = "Preparing image…";
      update();
      try {
        const image = await preparePicture(file,key === "icon" ? 512 : 256,true);
        if (!input.isConnected) return;
        change()[key] = image;
        status.textContent = "";
      } catch (error) { status.textContent = error.message; }
      finally { busy = false; if (input.isConnected) update(); }
    };
  }
  cancel.onclick = () => {
    discardIdentity();
    name.value = saved.name;
    status.textContent = "";
    update();
  };
  saveButton.onclick = async () => {
    if (!draft || busy || !name.value.trim()) return;
    busy = true;
    update();
    try {
      await save({...draft,name:name.value.trim()});
    } catch (error) { status.textContent = error.message; }
    finally { busy = false; if (name.isConnected) update(); }
  };
  update();
}
