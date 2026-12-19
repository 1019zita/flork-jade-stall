import { mountExpressionGallery } from "./devtools/expression-gallery";
import { mountJadeGallery } from "./devtools/jade-gallery";

function showFatal(error: unknown): void {
  console.error("[living] startup failed", error);
  const box = document.querySelector<HTMLElement>("#fatal-error");
  if (box) {
    box.hidden = false;
    box.textContent = `FlorkPet 启动失败：${String(error)}`;
  }
}

window.addEventListener("DOMContentLoaded", () => {
  const host = document.querySelector<HTMLElement>("#living-host");
  if (!host) return;
  const params = new URLSearchParams(location.search);
  if (import.meta.env.DEV && params.has("bubbles")) {
    document.body.classList.add("gallery");
    host.style.position = "static";
    void import("./devtools/bubble-gallery")
      .then(({ mountBubbleGallery }) => mountBubbleGallery(host))
      .catch(showFatal);
    return;
  }
  if (params.has("jade")) {
    document.body.classList.add("gallery");
    host.style.position = "static";
    mountJadeGallery(host);
    return;
  }
  if (params.has("gallery")) {
    document.body.classList.add("gallery");
    host.style.position = "static";
    mountExpressionGallery(host);
    return;
  }
  import("./app/living-app")
    .then(({ LivingApp }) => new LivingApp(host).start())
    .catch(showFatal);
});
