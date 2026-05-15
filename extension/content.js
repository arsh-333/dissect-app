const BUTTON_ID = "dissect-btn";

function getVideoId() {
  return new URLSearchParams(window.location.search).get("v");
}

function createButton(videoId) {
  const button = document.createElement("button");
  button.id = BUTTON_ID;
  button.type = "button";
  button.textContent = "Dissect";
  button.dataset.videoId = videoId;
  Object.assign(button.style, {
    marginLeft: "8px",
    padding: "10px 16px",
    borderRadius: "999px",
    border: "1px solid rgba(255,255,255,0.16)",
    background: "#2563eb",
    color: "#ffffff",
    fontWeight: "700",
    fontSize: "14px",
    cursor: "pointer",
    whiteSpace: "nowrap",
    verticalAlign: "middle",
    lineHeight: "normal",
  });
  button.onclick = () => {
    window.open(`http://localhost:3000/video/${videoId}`, "_blank", "noopener,noreferrer");
  };
  return button;
}

function findTarget() {
  const selectors = [
    "#top-level-buttons-computed",
    "ytd-watch-metadata #actions-inner #menu ytd-menu-renderer yt-flexible-actions-view-model",
    "ytd-watch-metadata #actions-inner #menu ytd-menu-renderer",
    "ytd-watch-metadata #actions-inner #menu",
    "ytd-watch-metadata #actions-inner",
    "ytd-watch-metadata #actions",
    "#info #menu-container ytd-menu-renderer",
    "#info #menu-container",
    "ytd-video-primary-info-renderer #menu-container ytd-menu-renderer",
    "ytd-video-primary-info-renderer #menu-container",
  ];
  for (const sel of selectors) {
    const el = document.querySelector(sel);
    if (el && el.offsetParent !== null) return el;
  }
  for (const sel of selectors) {
    const el = document.querySelector(sel);
    if (el) return el;
  }
  return null;
}

function injectButton() {
  const videoId = getVideoId();
  if (!videoId) return;

  const existing = document.getElementById(BUTTON_ID);
  if (existing) {
    if (existing.dataset.videoId === videoId) return;
    existing.remove();
  }

  const target = findTarget();
  if (!target) return;

  target.appendChild(createButton(videoId));
}

function waitForTarget() {
  let attempts = 0;
  const interval = setInterval(() => {
    attempts++;
    if (document.getElementById(BUTTON_ID) || attempts > 50) {
      clearInterval(interval);
      return;
    }
    injectButton();
  }, 500);
}

const observer = new MutationObserver(() => injectButton());
observer.observe(document.body, { childList: true, subtree: true });

let lastUrl = location.href;
setInterval(() => {
  if (location.href !== lastUrl) {
    lastUrl = location.href;
    const old = document.getElementById(BUTTON_ID);
    if (old) old.remove();
    waitForTarget();
  }
}, 1000);

injectButton();
waitForTarget();
