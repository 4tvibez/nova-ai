const fence = "```";
const userInput = document.getElementById("userInput");
const sendBtn = document.getElementById("sendBtn");
const messages = document.getElementById("messages");
const welcome = document.querySelector(".welcome");
const newChatBtn = document.querySelector(".new-chat");
const attachBtn = document.getElementById("attachBtn");
const fileInput = document.getElementById("fileInput");
const micBtn = document.getElementById("micBtn");
const projectsNav = document.getElementById("projectsNav");
const historyNav = document.getElementById("historyNav");
const settingsNav = document.getElementById("settingsNav");
const accountNav = document.getElementById("accountNav");
const chatNav = document.getElementById("chatNav");
const menuBtn = document.querySelector(".menu-btn");
const sidebar = document.querySelector(".sidebar");

function safeJSON(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch (error) {
    console.warn("NOVA storage reset:", key, error);
    localStorage.removeItem(key);
    return fallback;
  }
}

let selectedFile = null;
let voiceEnabled = localStorage.getItem("novaVoice") !== "off";
let conversation = safeJSON("novaConversation", []);
let savedProjects = safeJSON("novaProjects", []);

const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
const MAX_DOCUMENT_CHARS = 25000;

function loadDocumentLibrary(src, globalName) {
  if (window[globalName]) return Promise.resolve(window[globalName]);
  return new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-nova-library="' + globalName + '"]');
    if (existing) {
      existing.addEventListener("load", () => resolve(window[globalName]), { once: true });
      existing.addEventListener("error", () => reject(new Error("Could not load document reader.")), { once: true });
      return;
    }
    const tag = document.createElement("script");
    tag.src = src; tag.async = true; tag.dataset.novaLibrary = globalName;
    tag.onload = () => window[globalName] ? resolve(window[globalName]) : reject(new Error("Document reader did not initialize."));
    tag.onerror = () => reject(new Error("Could not load document reader. Check your internet connection and try again."));
    document.head.appendChild(tag);
  });
}

async function extractDocumentText(file) {
  if (!file) return "";
  if (file.size > MAX_DOCUMENT_BYTES) throw new Error("That file is larger than 5 MB. Please choose a smaller document.");
  const name = file.name.toLowerCase();
  let text = "";
  if (name.endsWith(".pdf")) {
    const pdfjs = await loadDocumentLibrary("https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js", "pdfjsLib");
    pdfjs.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const pages = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      pages.push(content.items.map(item => item.str).join(" "));
      if (pages.join("\n").length >= MAX_DOCUMENT_CHARS) break;
    }
    text = pages.join("\n");
  } else if (name.endsWith(".docx")) {
    const mammoth = await loadDocumentLibrary("https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.8.0/mammoth.browser.min.js", "mammoth");
    const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    text = result.value || "";
  } else if (/\.(txt|md|csv|json|html|css|js|log)$/i.test(name) || file.type.startsWith("text/")) {
    text = await file.text();
  } else {
    throw new Error("This file type is not supported yet. Upload PDF, DOCX, TXT, MD, CSV, JSON, HTML, CSS, JS, or LOG.");
  }
  text = text.replace(/\u0000/g, "").trim();
  if (!text) throw new Error("I couldn't find readable text. The document may be scanned or image-only.");
  return text.slice(0, MAX_DOCUMENT_CHARS);
}

function addMessage(text, type, persist = true) {
  const message = document.createElement("div");
  message.className = `message ${type}`;
  message.textContent = text;
  messages.appendChild(message);
  message.scrollIntoView({ behavior: "smooth", block: "end" });
  if (persist) saveHistory();
}

function updateNovaEmotion(emotion) {
  if (!emotion) return;
  const mood = emotion.mood || "calm";
  document.body.classList.remove("mood-calm","mood-happy","mood-sad","mood-angry","mood-furious","mood-hurt","mood-excited","mood-annoyed");
  document.body.classList.add(`mood-${mood}`);
  const orb = document.querySelector(".nova-orb");
  if (orb) orb.textContent = getMoodEmoji(mood);
  const status = document.querySelector(".topbar p");
  if (status) status.innerHTML = `<span class="status-dot"></span> ${capitalize(mood)}`;
}

function getMoodEmoji(mood) {
  return { calm:"✦", happy:"😊", sad:"😢", angry:"😠", furious:"🤬", hurt:"💔", excited:"⚡", annoyed:"😑" }[mood] || "✦";
}

function capitalize(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

async function maybeSaveAutomaticMemory(message) {
  if (!window.NovaMemory || !window.NovaMemory.automaticMemoryEnabled()) return;

  try {
    const response = await fetch("/api/memory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message })
    });
    if (!response.ok) return;

    const data = await response.json();
    if (!Array.isArray(data.memories)) return;

    for (const item of data.memories) {
      const saved = await window.NovaMemory.saveAutomaticMemory(item);
      if (saved) addMessage("🧠 I saved this to Memory: " + item, "ai-message", false);
    }
  } catch (error) {
    console.warn("NOVA automatic memory is unavailable:", error);
  }
}

async function getNovaResponse(question) {
  try {
    let savedMemories = [];
    if (window.NovaMemory && typeof window.NovaMemory.getForPrompt === "function") {
      try { savedMemories = await window.NovaMemory.getForPrompt(); }
      catch (memoryError) { console.warn("NOVA saved memories could not be loaded:", memoryError); }
    }

    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: question,
        history: localStorage.getItem("novaMemory") === "off" ? [] : conversation.slice(0, -1).slice(-12),
        memories: savedMemories
      })
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const reason = data.error || data.message || "The server did not provide an error message.";
      throw new Error("HTTP " + response.status + ": " + reason);
    }
    if (typeof data.reply !== "string" || !data.reply.trim()) {
      throw new Error("The backend responded, but did not return a valid reply.");
    }

    updateNovaEmotion(data.emotion);
    return data.reply;
  } catch (error) {
    console.error("NOVA backend diagnostic:", error);
    return "NOVA backend error: " + (error.message || "Unknown connection error");
  }
}

function speak(text) {
  if (!voiceEnabled || !("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const speech = new SpeechSynthesisUtterance(text);
  speech.rate = 1;
  speech.pitch = 1;
  speech.volume = 1;
  window.speechSynthesis.speak(speech);
}

function saveHistory() {
  localStorage.setItem("novaHistory", messages.innerHTML);
  localStorage.setItem("novaConversation", JSON.stringify(conversation.slice(-30)));
  saveCloudConversation();
}

function loadHistory() {
  const saved = localStorage.getItem("novaHistory");
  if (saved) {
    messages.innerHTML = saved;
    welcome.style.display = "none";
  }
}


function parseGeneratedProject(text) {
  const htmlMatch = text.match(new RegExp(fence + "(?:html|HTML|index\\.html)\\s*([\\s\\S]*?)" + fence, "i"));
  const cssMatch = text.match(new RegExp(fence + "(?:css|CSS|style\\.css)\\s*([\\s\\S]*?)" + fence, "i"));
  const jsMatch = text.match(new RegExp(fence + "(?:javascript|JavaScript|js|JS|script\\.js)\\s*([\\s\\S]*?)" + fence, "i"));

  if (!htmlMatch) return null;

  return {
    html: htmlMatch[1].trim(),
    css: cssMatch ? cssMatch[1].trim() : "",
    js: jsMatch ? jsMatch[1].trim() : "",
    title: extractProjectTitle(htmlMatch[1]) || "NOVA Generated Project"
  };
}

function extractProjectTitle(html) {
  const match = html.match(/<title[^>]*>([\\s\\S]*?)<\/title>/i);
  return match ? match[1].trim() : "";
}

function buildPreviewDocument(project) {
  let doc = project.html;

  if (project.css) {
    doc = /<\/head>/i.test(doc)
      ? doc.replace(/<\/head>/i, "<style>\\n" + project.css + "\\n</style>\\n</head>")
      : "<style>\\n" + project.css + "\\n</style>\\n" + doc;
  }

  if (project.js) {
    doc = /<\/body>/i.test(doc)
      ? doc.replace(/<\/body>/i, "<script>\\n" + project.js + "\\n<\\/script>\\n</body>")
      : doc + "<script>\\n" + project.js + "\\n<\\/script>";
  }

  return doc;
}

function projectSummary(text) {
  return text.replace(new RegExp(fence + "[\\s\\S]*?" + fence, "g"), "").trim().slice(0, 900);
}

function downloadGeneratedProject(project) {
  if (typeof JSZip === "undefined") {
    alert("The ZIP generator is still loading. Please try again.");
    return;
  }

  const zip = new JSZip();
  zip.file("index.html", project.html);
  zip.file("style.css", project.css || "/* No separate CSS was generated. */");
  zip.file("script.js", project.js || "// No JavaScript was generated.");

  zip.generateAsync({ type: "blob" }).then(blob => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = (project.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "nova-project") + ".zip";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  });
}

function saveGeneratedProject(project) {
  const existingIndex = savedProjects.findIndex(p => p.name === project.title);
  const item = {
    name: project.title,
    description: "Generated by NOVA AI",
    content: JSON.stringify(project),
    savedAt: new Date().toISOString()
  };

  if (existingIndex >= 0) savedProjects[existingIndex] = item;
  else savedProjects.unshift(item);

  savedProjects = savedProjects.slice(0, 30);
  localStorage.setItem("novaProjects", JSON.stringify(savedProjects));
}

function renderGeneratedProject(project, fullReply) {
  const wrapper = document.createElement("div");
  wrapper.className = "generated-project";

  const summary = projectSummary(fullReply);
  wrapper.innerHTML = `
    <div class="generated-project-header">
      <div>
        <span class="generated-badge">NOVA PROJECT</span>
        <h3>${escapeHtml(project.title)}</h3>
      </div>
      <span class="generated-files">index.html · style.css · script.js</span>
    </div>

    ${summary ? `<p class="generated-summary">${escapeHtml(summary)}</p>` : ""}

    <div class="project-toolbar">
      <button type="button" class="preview-project-btn">▶ Preview</button>
      <button type="button" class="download-project-btn">⬇ Download ZIP</button>
      <button type="button" class="save-project-btn">💾 Save Project</button>
    </div>

    <div class="project-preview-wrap">
      <iframe class="project-preview" title="NOVA project preview" sandbox="allow-scripts allow-forms allow-modals"></iframe>
    </div>

    <details class="project-code">
      <summary>View complete code</summary>
      <h4>index.html</h4>
      <pre>${escapeHtml(project.html)}</pre>
      <h4>style.css</h4>
      <pre>${escapeHtml(project.css || "/* No separate CSS generated. */")}</pre>
      <h4>script.js</h4>
      <pre>${escapeHtml(project.js || "// No JavaScript generated.")}</pre>
    </details>
  `;

  messages.appendChild(wrapper);

  const iframe = wrapper.querySelector(".project-preview");
  const loadPreview = () => { iframe.srcdoc = buildPreviewDocument(project); };

  wrapper.querySelector(".preview-project-btn").addEventListener("click", loadPreview);
  wrapper.querySelector(".download-project-btn").addEventListener("click", () => downloadGeneratedProject(project));
  wrapper.querySelector(".save-project-btn").addEventListener("click", event => {
    saveGeneratedProject(project);
    event.currentTarget.textContent = "✓ Saved";
  });

  loadPreview();
  wrapper.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function sendMessage(customQuestion = null) {
  const isButtonRequest = customQuestion === null;
  if (isButtonRequest && sendBtn.disabled) return;

  if (isButtonRequest) {
    sendBtn.disabled = true;
    sendBtn.classList.add("sending");
    sendBtn.setAttribute("aria-label", "NOVA is responding");
    sendBtn.innerHTML = '<span class="send-spinner"></span>';
  }

  try {
  const question = (customQuestion || userInput.value).trim();
  if (!question) return;

  welcome.style.display = "none";
  closePanels(false);

  let finalQuestion = question;
  const fileToRead = selectedFile;
  userInput.value = "";

  const thinking = document.createElement("div");
  thinking.className = "message ai-message";
  thinking.textContent = fileToRead ? "NOVA is reading your document..." : "NOVA is thinking...";
  thinking.id = "thinking";
  messages.appendChild(thinking);

  try {
    if (fileToRead) {
      const documentText = await extractDocumentText(fileToRead);
      finalQuestion += "\n\nThe user attached a document named \"" + fileToRead.name +
        "\". Use the extracted text as source material to answer the user's request.\n\n" +
        "--- DOCUMENT CONTENT START ---\n" + documentText + "\n--- DOCUMENT CONTENT END ---";
      addMessage("📎 " + fileToRead.name + " — attached and read", "user-message");
    }
  } catch (fileError) {
    thinking.remove();
    addMessage(fileError.message || "I couldn't read that document.", "ai-message");
    return;
  } finally {
    if (fileToRead) { selectedFile = null; fileInput.value = ""; }
  }

  addMessage(question, "user-message");
  conversation.push({ role: "user", content: question });
  thinking.textContent = "NOVA is thinking...";
  const response = await getNovaResponse(finalQuestion);
  thinking.remove();

  const generatedProject = parseGeneratedProject(response);

  if (generatedProject) {
    const summary = projectSummary(response);
    if (summary) addMessage(summary, "ai-message");
    renderGeneratedProject(generatedProject, response);
  } else {
    addMessage(response, "ai-message");
  }

  conversation.push({ role: "assistant", content: response });
  saveHistory();
  maybeSaveAutomaticMemory(question);
  speak(response);
  } finally {
    if (isButtonRequest) {
      sendBtn.disabled = false;
      sendBtn.classList.remove("sending");
      sendBtn.removeAttribute("aria-label");
      sendBtn.innerHTML = "➤";
    }
  }
}

sendBtn.addEventListener("click", () => sendMessage());
userInput.addEventListener("keydown", event => {
  if (event.key === "Enter") sendMessage();
});

newChatBtn.addEventListener("click", async () => {
  if (conversation.length) {
    const sessions = JSON.parse(localStorage.getItem("novaSessions") || "[]");
    sessions.unshift({ id: novaConversationId, title: conversation[0]?.content?.slice(0, 48) || "New conversation", date: new Date().toISOString(), conversation: conversation.slice(-30), html: messages.innerHTML });
    localStorage.setItem("novaSessions", JSON.stringify(sessions.slice(0, 20)));
    if (novaUser && novaAuthReady && window.firebase && firebase.firestore) {
      try {
        await firebase.firestore().collection("users").doc(novaUser.uid).collection("conversations").doc(novaConversationId).set({
          conversation: conversation.slice(-30),
          title: conversation.find(item => item.role === "user")?.content?.slice(0, 48) || "New conversation",
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
      } catch (error) { console.error("NOVA conversation archive failed:", error); }
    }
  }
  novaConversationId = createConversationId();
  localStorage.setItem("novaConversationId", novaConversationId);
  messages.innerHTML = "";
  conversation = [];
  welcome.style.display = "block";
  localStorage.removeItem("novaHistory");
  localStorage.removeItem("novaConversation");
  updateNovaEmotion({ mood: "calm" });
  setActive(chatNav);
  userInput.focus();
});

attachBtn.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => {
  if (!fileInput.files.length) return;
  selectedFile = fileInput.files[0];
  addMessage(`📎 Selected: ${selectedFile.name}`, "user-message");
  userInput.focus();
});

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition = null;

if (SpeechRecognition) {
  recognition = new SpeechRecognition();
  recognition.continuous = false;
  recognition.interimResults = false;
  recognition.lang = "en-US";
  recognition.onstart = () => micBtn.textContent = "🔴";
  recognition.onend = () => micBtn.textContent = "🎤";
  recognition.onresult = event => {
    userInput.value = event.results[0][0].transcript;
    userInput.focus();
  };
  recognition.onerror = () => micBtn.textContent = "🎤";
}

micBtn.addEventListener("click", () => {
  if (!recognition) {
    addMessage("🎤 Voice input is not supported by this browser.", "ai-message");
    return;
  }
  recognition.start();
});

chatNav.addEventListener("click", event => {
  event.preventDefault();
  closePanels();
  setActive(chatNav);
});

projectsNav.addEventListener("click", event => {
  event.preventDefault();
  setActive(projectsNav);
  showProjects();
});

historyNav.addEventListener("click", event => {
  event.preventDefault();
  setActive(historyNav);
  showHistory();
});

settingsNav.addEventListener("click", event => {
  event.preventDefault();
  setActive(settingsNav);
  showSettings();
});

accountNav.addEventListener("click", event => {
  event.preventDefault();
  setActive(accountNav);
  showAccount();
});

function setActive(element) {
  document.querySelectorAll(".sidebar nav a, .sidebar-bottom a").forEach(link => link.classList.remove("active"));
  element.classList.add("active");
}

function closePanels(hideWelcome = true) {
  document.querySelectorAll(".nova-panel").forEach(panel => panel.remove());
  if (hideWelcome) welcome.style.display = "none";
}

function createPanel(title, content) {
  closePanels();
  const panel = document.createElement("div");
  panel.className = "nova-panel";
  panel.innerHTML = `
    <div class="nova-panel-box">
      <h2>${title}</h2>
      ${content}
      <button class="panel-close">Close</button>
    </div>`;
  document.querySelector(".chat").appendChild(panel);
  panel.querySelector(".panel-close").addEventListener("click", () => {
    panel.remove();
    setActive(chatNav);
  });
  return panel;
}

function showProjects() {
  const cards = savedProjects.length
    ? savedProjects.map((p, i) => `
      <div class="project-card">
        <strong>${escapeHtml(p.name)}</strong>
        <span>${escapeHtml(p.description || "Saved NOVA project")}</span>
        <button class="open-project" data-index="${i}">Open</button>
      </div>`).join("")
    : "<p>No saved projects yet. Ask NOVA to build one.</p>";

  const panel = createPanel("📁 Projects", `
    <p>Save generated projects here on this device.</p>
    <button class="project-action" id="newProjectBtn">＋ New Project</button>
    <div id="projectList">${cards}</div>`);

  panel.querySelector("#newProjectBtn").addEventListener("click", () => {
    userInput.value = "Build me a responsive HTML, CSS and JavaScript project for ";
    panel.remove();
    setActive(chatNav);
    userInput.focus();
  });

  panel.querySelectorAll(".open-project").forEach(btn => {
    btn.addEventListener("click", () => {
      const p = savedProjects[Number(btn.dataset.index)];
      sendMessage(`Open my saved project named "${p.name}". Here is its saved AI output:\n\n${p.content}`);
    });
  });
}

async function showHistory() {
  const panel = createPanel("🕘 History", "<p>Loading your conversations...</p>");
  let sessions = [];
  if (novaUser && novaAuthReady) {
    try {
      const snap = await firebase.firestore().collection("users").doc(novaUser.uid)
        .collection("conversations").orderBy("updatedAt", "desc").get();
      sessions = snap.docs.map(doc => ({ id: doc.id, ...doc.data(), cloud: true }));
    } catch (error) {
      console.error("NOVA history load failed:", error);
      panel.querySelector(".nova-panel-box").insertAdjacentHTML("beforeend", "<p>Could not load cloud history. Please try again.</p>");
      return;
    }
  } else {
    sessions = JSON.parse(localStorage.getItem("novaSessions") || "[]");
  }
  const list = panel.querySelector(".nova-panel-box");
  const close = list.querySelector(".panel-close");
  list.querySelectorAll("p").forEach(p => p.remove());
  const wrap = document.createElement("div");
  wrap.id = "novaHistoryList";
  if (!sessions.length) wrap.innerHTML = "<p>No previous conversations yet.</p>";
  sessions.forEach((s, i) => {
    const card = document.createElement("div");
    card.className = "project-card";
    const title = s.title || s.conversation?.find(m => m.role === "user")?.content?.slice(0,48) || `Conversation ${i+1}`;
    card.innerHTML = `<strong>${escapeHtml(title)}</strong><span>${escapeHtml(s.updatedAt?.toDate ? s.updatedAt.toDate().toLocaleString() : (s.date ? new Date(s.date).toLocaleString() : "Saved conversation"))}</span><button class="restore-session">Restore</button><button class="rename-session">Rename</button><button class="delete-session">Delete</button>`;
    card.querySelector(".restore-session").addEventListener("click", async () => {
      conversation = Array.isArray(s.conversation) ? s.conversation : [];
      novaConversationId = s.id || createConversationId();
      localStorage.setItem("novaConversationId", novaConversationId);
      messages.innerHTML = "";
      conversation.forEach(m => addMessage(m.content, m.role === "user" ? "user-message" : "ai-message", false));
      saveHistory();
      panel.remove(); welcome.style.display = conversation.length ? "none" : "block"; setActive(chatNav);
    });
    card.querySelector(".rename-session").addEventListener("click", async () => {
      const next = prompt("Enter a new conversation name:", title);
      if (!next || !next.trim()) return;
      try {
        if (novaUser && s.cloud) await firebase.firestore().collection("users").doc(novaUser.uid).collection("conversations").doc(s.id).set({ title: next.trim() }, { merge: true });
        else { const local = JSON.parse(localStorage.getItem("novaSessions") || "[]"); const item=local.find(x=>x.id===s.id); if(item) item.title=next.trim(); localStorage.setItem("novaSessions",JSON.stringify(local)); }
        showHistory();
      } catch(error) { alert("Could not rename this conversation. Please try again."); }
    });
    card.querySelector(".delete-session").addEventListener("click", async () => {
      if (!confirm("Delete this conversation permanently?")) return;
      try {
        if (novaUser && s.cloud) await firebase.firestore().collection("users").doc(novaUser.uid).collection("conversations").doc(s.id).delete();
        else { const local=JSON.parse(localStorage.getItem("novaSessions")||"[]").filter(x=>x.id!==s.id); localStorage.setItem("novaSessions",JSON.stringify(local)); }
        showHistory();
      } catch(error) { alert("Could not delete this conversation. Please try again."); }
    });
    wrap.appendChild(card);
  });
  list.insertBefore(wrap, close);
}

function showSettings() {
  const panel = createPanel("⚙️ Settings", `
    <label class="setting-row"><span>🔊 Voice responses</span><input type="checkbox" id="voiceToggle" ${voiceEnabled ? "checked" : ""}></label>
    <label class="setting-row"><span>🌙 Dark mode</span><input type="checkbox" id="darkToggle" ${!document.body.classList.contains("light-mode") ? "checked" : ""}></label>
    <label class="setting-row"><span>🧠 Remember conversation</span><input type="checkbox" id="memoryToggle" ${localStorage.getItem("novaMemory") !== "off" ? "checked" : ""}></label>
    <button class="project-action" id="clearMemory">Clear NOVA memory</button>
  `);

  panel.querySelector("#voiceToggle").addEventListener("change", e => {
    voiceEnabled = e.target.checked;
    localStorage.setItem("novaVoice", voiceEnabled ? "on" : "off");
  });

  panel.querySelector("#darkToggle").addEventListener("change", e => {
    document.body.classList.toggle("light-mode", !e.target.checked);
    localStorage.setItem("novaTheme", e.target.checked ? "dark" : "light");
  });

  panel.querySelector("#memoryToggle").addEventListener("change", e => {
    localStorage.setItem("novaMemory", e.target.checked ? "on" : "off");
    if (!e.target.checked) {
      conversation = [];
      localStorage.removeItem("novaConversation");
    }
  });

  panel.querySelector("#clearMemory").addEventListener("click", () => {
    conversation = [];
    messages.innerHTML = "";
    localStorage.removeItem("novaConversation");
    localStorage.removeItem("novaHistory");
    welcome.style.display = "block";
    panel.remove();
    setActive(chatNav);
  });
}

function quickAction(type) {
  const prompts = {
    code: "Build me a complete responsive HTML, CSS and JavaScript project. Give me the full index.html, style.css and script.js in separate code blocks. Make it runnable immediately, then NOVA will show me a live preview and a downloadable ZIP.",
    cv: "Help me create a professional junior frontend developer CV. Ask me for any missing information, then produce a polished CV.",
    cover: "Help me write a professional cover letter for a remote junior frontend developer job. Ask for the company/job details if needed.",
    linkedin: "Write a short professional LinkedIn post about my latest web project. Make it confident, humble, and focused on learning and teamwork."
  };
  sendMessage(prompts[type]);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#039;" }[char]));
}

document.querySelectorAll(".quick-actions button").forEach(button => {
  button.addEventListener("click", () => quickAction(button.dataset.action));
});

menuBtn.addEventListener("click", () => sidebar.classList.toggle("sidebar-open"));

const savedTheme = localStorage.getItem("novaTheme");
if (savedTheme === "light") document.body.classList.add("light-mode");

loadHistory();


// OPTIONAL FIREBASE ACCOUNT + CLOUD CONVERSATION SYNC
let novaUser = null;
let novaAuthReady = false;
let novaCloudSaveTimer = null;
let novaConversationId = localStorage.getItem("novaConversationId") || "current";
function createConversationId() { return "chat-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8); }

function showAccount() {
  const signedIn = Boolean(novaUser);
  const panel = createPanel("👤 NOVA Account", signedIn ? `
    <p>Signed in as <strong>${escapeHtml(novaUser.email || "NOVA user")}</strong>.</p>
    <p class="account-note">Your current conversation can sync to your private NOVA account. Guest chat remains available on this device.</p>
    <button class="project-action" id="syncNowBtn">☁️ Sync conversation now</button>
    <button class="project-action" id="signOutBtn">Sign out</button>
  ` : `
    <p>Chat with NOVA without an account, or sign in to save your conversation online.</p>
    <form class="account-form" id="novaAuthForm">
      <input id="novaEmail" type="email" placeholder="Email address" autocomplete="email" required>
      <input id="novaPassword" type="password" placeholder="Password (at least 6 characters)" autocomplete="current-password" minlength="6" required>
      <button type="submit" id="novaLoginBtn">Sign in</button>
      <button type="button" id="novaRegisterBtn">Create free account</button>
    </form>
    <p class="account-note" id="novaAuthMessage">Your chats stay on this device unless you choose to create an account.</p>
  `);

  if (signedIn) {
    panel.querySelector("#syncNowBtn").addEventListener("click", async () => {
      await saveCloudConversation(true);
    });
    panel.querySelector("#signOutBtn").addEventListener("click", async () => {
      try {
        await firebase.auth().signOut();
        panel.remove();
        setActive(chatNav);
      } catch (error) {
        alert("Sign out failed. Please try again.");
      }
    });
    return;
  }

  const form = panel.querySelector("#novaAuthForm");
  const message = panel.querySelector("#novaAuthMessage");
  const email = panel.querySelector("#novaEmail");
  const password = panel.querySelector("#novaPassword");

  async function authenticate(createAccount) {
    if (!window.firebase || !firebase.auth) {
      message.textContent = "Account service is not available right now. You can continue as a guest.";
      return;
    }
    message.textContent = createAccount ? "Creating your account..." : "Signing in...";
    try {
      if (createAccount) {
        await firebase.auth().createUserWithEmailAndPassword(email.value.trim(), password.value);
      } else {
        await firebase.auth().signInWithEmailAndPassword(email.value.trim(), password.value);
      }
      message.textContent = "Success. Your NOVA account is ready.";
      showAccount();
    } catch (error) {
      const messages = {
        "auth/email-already-in-use": "That email already has an account. Please sign in.",
        "auth/invalid-email": "Please enter a valid email address.",
        "auth/weak-password": "Please use a password with at least 6 characters.",
        "auth/user-not-found": "No account was found for that email. Create an account first.",
        "auth/wrong-password": "That password is incorrect.",
        "auth/invalid-credential": "Email or password is incorrect."
      };
      message.textContent = messages[error.code] || "We couldn't complete that request. Please try again.";
    }
  }

  form.addEventListener("submit", event => {
    event.preventDefault();
    authenticate(false);
  });
  panel.querySelector("#novaRegisterBtn").addEventListener("click", () => authenticate(true));
}

async function saveCloudConversation(showFeedback = false) {
  if (!novaAuthReady || !novaUser || !window.firebase || !firebase.firestore) return;
  clearTimeout(novaCloudSaveTimer);
  const save = async () => {
    try {
      await firebase.firestore()
        .collection("users").doc(novaUser.uid)
         .collection("conversations").doc(novaConversationId)
        .set({
          conversation: conversation.slice(-30),
          title: conversation.find(item => item.role === "user")?.content?.slice(0, 48) || "New conversation",
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
      if (showFeedback) alert("Your conversation has been synced to your NOVA account.");
    } catch (error) {
      console.error("NOVA cloud save failed:", error);
      if (showFeedback) alert("Cloud sync is not ready yet. Please check the Firestore security rules in Firebase.");
    }
  };
  if (showFeedback) await save();
  else novaCloudSaveTimer = setTimeout(save, 1200);
}

async function loadCloudConversation(user) {
  try {
    const ref = firebase.firestore().collection("users").doc(user.uid).collection("conversations");
    let snapshot = await ref.doc(novaConversationId).get();
    if (!snapshot.exists) {
      const latest = await ref.orderBy("updatedAt", "desc").limit(1).get();
      if (latest.empty) return;
      snapshot = latest.docs[0];
      novaConversationId = snapshot.id;
      localStorage.setItem("novaConversationId", novaConversationId);
    }
    const data = snapshot.data() || {};
    if (Array.isArray(data.conversation) && data.conversation.length) {
      conversation = data.conversation.slice(-30);
      messages.innerHTML = "";
      conversation.forEach(item => {
        if (item.role === "user") addMessage(item.content, "user-message", false);
        if (item.role === "assistant") addMessage(item.content, "ai-message", false);
      });
      welcome.style.display = "none";
      localStorage.setItem("novaConversation", JSON.stringify(conversation));
      localStorage.setItem("novaHistory", messages.innerHTML);
    }
  } catch (error) {
    console.error("NOVA cloud load failed:", error);
  }
}

if (window.firebase && window.novaFirebaseConfig) {
  try {
    if (!firebase.apps.length) firebase.initializeApp(window.novaFirebaseConfig);
    firebase.auth().onAuthStateChanged(async user => {
      novaUser = user || null;
      novaAuthReady = true;
      accountNav.textContent = user ? "👤 Account · " + (user.email || "Signed in") : "👤 Account · Guest";
      if (user) await loadCloudConversation(user);
    });
  } catch (error) {
    console.error("NOVA Firebase setup failed:", error);
    accountNav.textContent = "👤 Account · Guest";
  }
} else {
  accountNav.textContent = "👤 Account · Guest";
}
