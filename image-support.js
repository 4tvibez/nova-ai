(() => {
  const input = document.getElementById("fileInput");
  if (!input) return;

  const originalExtractDocumentText = window.extractDocumentText;
  const originalFetch = window.fetch.bind(window);
  let imageDataUrl = null;
  let imagePreparing = false;
  let imagePreparation = Promise.resolve();

  function isImageFile(file) {
    const name = (file?.name || "").toLowerCase();
    return ["image/jpeg", "image/png"].includes(file?.type) ||
      name.endsWith(".jpg") || name.endsWith(".jpeg") || name.endsWith(".png");
  }

  function readAsDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("NOVA couldn't read that image. Please try another image."));
      reader.readAsDataURL(blob);
    });
  }

  async function prepareImage(file) {
    if (file.size > 15 * 1024 * 1024) {
      throw new Error("That image is larger than 15 MB. Please choose a smaller JPG or PNG.");
    }

    if (!window.createImageBitmap) {
      const rawData = await readAsDataUrl(file);
      if (rawData.length > 4 * 1024 * 1024) {
        throw new Error("This image is too large to send safely. Please choose a smaller image.");
      }
      return rawData;
    }

    const bitmap = await createImageBitmap(file);
    const maxDimension = 1800;
    const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();

    const compressed = await new Promise((resolve, reject) => {
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("NOVA couldn't prepare that image.")), "image/jpeg", 0.88);
    });
    const dataUrl = await readAsDataUrl(compressed);
    if (dataUrl.length > 4 * 1024 * 1024) {
      throw new Error("This image is still too large after compression. Please choose a smaller image.");
    }
    return dataUrl;
  }

  window.extractDocumentText = async file => {
    if (isImageFile(file)) {
      await imagePreparation;
      if (!imageDataUrl) throw new Error("The image is not ready yet. Please select it again.");
      return "";
    }
    return originalExtractDocumentText(file);
  };

  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (!file || !isImageFile(file)) {
      imageDataUrl = null;
      return;
    }

    imageDataUrl = null;
    imagePreparing = true;
    imagePreparation = prepareImage(file)
      .then(dataUrl => { imageDataUrl = dataUrl; })
      .catch(error => {
        imageDataUrl = null;
        const messages = document.getElementById("messages");
        if (messages) {
          const notice = document.createElement("div");
          notice.className = "message ai-message";
          notice.textContent = error.message || "NOVA couldn't prepare that image.";
          messages.appendChild(notice);
          notice.scrollIntoView({ behavior: "smooth", block: "end" });
        }
      })
      .finally(() => { imagePreparing = false; });
  });

  window.fetch = async (resource, options = {}) => {
    const url = typeof resource === "string" ? resource : resource?.url || "";
    if (url.includes("/api/chat") && imageDataUrl) {
      const body = JSON.parse(options.body || "{}");
      body.imageData = imageDataUrl;
      imageDataUrl = null;
      options = { ...options, body: JSON.stringify(body) };
    } else if (url.includes("/api/chat") && imagePreparing) {
      await imagePreparation;
      if (imageDataUrl) {
        const body = JSON.parse(options.body || "{}");
        body.imageData = imageDataUrl;
        imageDataUrl = null;
        options = { ...options, body: JSON.stringify(body) };
      }
    }
    return originalFetch(resource, options);
  };

  input.accept = ".txt,.md,.csv,.json,.html,.css,.js,.log,.pdf,.docx,.jpg,.jpeg,.png,image/jpeg,image/png";
})();