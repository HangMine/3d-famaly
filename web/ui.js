export const $ = (selector, root = document) => root.querySelector(selector);
export const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
export const mediaURL = (id, thumb = false) =>
  "/api/media/" + encodeURIComponent(id) + (thumb ? "?thumb=1" : "");
export const day = () => {
  const d = new Date();
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
};
export async function api(path, method = "GET", body) {
  const options = { method, credentials: "same-origin" };
  if (body instanceof FormData) options.body = body;
  else if (body !== undefined) {
    options.body = JSON.stringify(body);
    options.headers = { "Content-Type": "application/json" };
  }
  const response = await fetch("/api" + path, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(
      typeof data.detail === "string"
        ? data.detail
        : "请求未完成，请检查输入后重试",
    );
    error.status = response.status;
    throw error;
  }
  return data;
}
let timer;
export function notice(message) {
  const el = $("#notice");
  el.textContent = message;
  clearTimeout(timer);
  timer = setTimeout(() => (el.textContent = ""), 3800);
}
let cleanup;
export function modal(title, body, onClose) {
  cleanup?.();
  cleanup = onClose;
  $("#dialog-title").textContent = title;
  $("#dialog-body").innerHTML = body;
  if (!$("#dialog").open) $("#dialog").showModal();
}
export function closeModal() {
  if ($("#dialog").open) $("#dialog").close();
}
$("#dialog-close").onclick = closeModal;
$("#dialog").addEventListener("close", () => {
  if ($("#dialog").open) return;
  cleanup?.();
  cleanup = undefined;
  $("#dialog-body").replaceChildren();
});
export function bindSubmit(form, fn) {
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const submit = form.querySelector("[type=submit]"),
      status = form.querySelector("output");
    if (submit.disabled) return;
    submit.disabled = true;
    if (status) {
      status.classList.remove("error");
      status.textContent = "正在处理…";
    }
    try {
      await fn(new FormData(form));
      if (status?.isConnected) status.textContent = "";
    } catch (error) {
      if (status) {
        status.classList.add("error");
        status.textContent = error.message;
      } else notice(error.message);
    } finally {
      submit.disabled = false;
    }
  });
}
export function storyCard(story) {
  const cover =
    story.media.find((m) => m.id === story.matchMedia) || story.media[0];
  const title =
    story.note.trim() ||
    story.asset ||
    (cover?.kind === "video" ? "一段生活视频" : "一组生活照片");
  return (
    '<button class="item" data-story="' +
    esc(story.id) +
    '" data-match="' +
    esc(story.matchMedia) +
    '">' +
    (cover
      ? '<img loading="lazy" alt="" src="' + mediaURL(cover.id, true) + '">'
      : '<span class="tile">✿</span>') +
    "<span><strong>" +
    esc(title) +
    "</strong><time>" +
    esc(
      story.occurred ||
        new Date(story.created * 1000).toLocaleDateString("zh-CN"),
    ) +
    " · " +
    esc(story.visibility === "private" ? "自己可见" : story.author) +
    " · " +
    story.media.length +
    " 份素材</time></span></button>"
  );
}
