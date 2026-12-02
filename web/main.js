import {
  $,
  esc,
  day,
  mediaURL,
  api,
  notice,
  modal,
  closeModal,
  bindSubmit,
  storyCard,
} from "./ui.js";
import { startPhotoGame } from "./photo-game.js";

let actor = null,
  assets = [],
  pins = [],
  world,
  worldPromise,
  flying = false,
  pageVersion = 0,
  familyRefresh;
let searchTerm = "",
  retrySave = cryptoId();
const seenThisVisit = new Map();
function seenKey(member, asset) {
  return ["valley-story", member.id, member.mode, asset.id].join("/");
}
function lastSeen(key) {
  try {
    return localStorage.getItem(key) || seenThisVisit.get(key);
  } catch {
    return seenThisVisit.get(key);
  }
}
const record = $("#record-form"),
  content = $("#content");
const routes = {
  "/record": "记一件事",
  "/cottage": "趣忆小屋",
  "/workshop": "造物工坊",
  "/search": "找回忆",
  "/family": "我的家庭",
  "/invite": "加入家庭",
};
function cryptoId() {
  return (
    crypto.randomUUID?.() ||
    Array.from(crypto.getRandomValues(new Uint32Array(4)), (s) =>
      s.toString(16),
    ).join("")
  );
}
function act(button, fn) {
  button?.addEventListener("click", () =>
    Promise.resolve()
      .then(fn)
      .catch((e) => notice(e.message)),
  );
}
function selectAssets(selected = "") {
  return (
    '<option value="">暂不关联</option>' +
    assets
      .map(
        (a) =>
          '<option value="' +
          esc(a.id) +
          '" ' +
          (a.id === selected ? "selected" : "") +
          ">" +
          esc(a.name) +
          "</option>",
      )
      .join("")
  );
}
function refreshFamily() {
  const pending = api("/scene").then(async (snapshot) => {
    if (familyRefresh !== pending) return familyRefresh;
    actor = snapshot.member;
    assets = snapshot.assets;
    pins = snapshot.meadow;
    for (const a of assets)
      a.unseen = Boolean(
        a.latest_story && lastSeen(seenKey(actor, a)) !== a.latest_story,
      );
    $("#account").textContent = actor
      ? actor.mode === "child"
        ? "孩子在玩"
        : actor.name + " · 家庭"
      : "进入我家";
    $("#valley-title").textContent = actor?.family || "家庭花谷";
    const selected = record.elements.asset_id.value;
    record.elements.asset_id.innerHTML = selectAssets(selected);
    await world?.sync(assets, pins);
  });
  familyRefresh = pending;
  return pending;
}
const initial = refreshFamily().catch((e) => notice(e.message));
let checkingScene = false;
async function checkScene(onReturn = false) {
  if (
    document.hidden ||
    checkingScene ||
    (!onReturn && (!actor || !["/", "/workshop"].includes(location.pathname)))
  )
    return;
  checkingScene = true;
  try {
    const before = JSON.stringify(assets);
    const previousUser = actor?.id,
      previousMode = actor?.mode;
    await refreshFamily();
    if (previousUser !== actor?.id || previousMode !== actor?.mode) {
      closeModal();
      searchTerm = "";
      if (previousUser && previousUser !== actor?.id) {
        record.reset();
        record.elements.occurred.value = day();
        $("#selected-files").replaceChildren();
        retrySave = cryptoId();
      }
      void render();
    } else if (
      before !== JSON.stringify(assets) &&
      location.pathname === "/workshop" &&
      !$("#dialog").open
    )
      workshop();
  } catch {
    // Keep the current flight usable offline and retry on the next foreground check.
  } finally {
    checkingScene = false;
  }
}
setInterval(checkScene, 12000);
document.addEventListener("visibilitychange", () => checkScene(true));
window.addEventListener("focus", () => checkScene(true));
function go(path, push = true) {
  if (push && location.pathname !== path) history.pushState(null, "", path);
  else if (!push && location.pathname !== path)
    history.replaceState(null, "", path);
  closeModal();
  void render();
}
document.addEventListener("click", (e) => {
  const link = e.target.closest("[data-route]");
  if (link && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
    e.preventDefault();
    go(new URL(link.href).pathname);
  }
});
window.addEventListener("popstate", () => {
  closeModal();
  void render();
});
act($("#account"), async () => {
  await initial;
  if (actor) go("/family");
  else authDialog("login", () => go("/"));
});

function authDialog(
  mode = "login",
  done = () => go(location.pathname),
  invite = "",
) {
  const signup = mode === "register",
    unlocking = mode === "unlock";
  modal(
    unlocking
      ? "请家长确认"
      : signup
        ? invite
          ? "加入受邀家庭"
          : "建立家庭花谷"
        : "进入我家",
    (!unlocking && !invite
      ? '<div class="tabs"><button id="login-tab" aria-pressed="' +
        !signup +
        '">已有账号</button><button id="signup-tab" aria-pressed="' +
        signup +
        '">新建家庭</button></div>'
      : "") +
      '<form id="auth-form">' +
      (unlocking
        ? "<p>请 " + esc(actor?.name) + " 输入密码，回到家长模式。</p>"
        : '<label>邮箱<input name="email" type="email" autocomplete="email" required></label>') +
      (signup
        ? '<label>家人怎么称呼你<input name="name" required maxlength="60" autocomplete="nickname"></label>' +
          (invite
            ? ""
            : '<label>家庭花谷的名字<input name="family" maxlength="80" placeholder="我家的花谷"></label>')
        : "") +
      '<label>密码<input name="password" type="password" autocomplete="' +
      (signup ? "new-password" : "current-password") +
      '" minlength="' +
      (signup ? 8 : 1) +
      '" required></label>' +
      '<button type="submit" class="solid">' +
      (unlocking
        ? "家长确认"
        : signup
          ? invite
            ? "加入这个家庭"
            : "建立花谷"
          : "登录") +
      '</button><output aria-live="polite" class="form-status"></output></form>',
  );
  act($("#login-tab"), () => authDialog("login", done, invite));
  act($("#signup-tab"), () => authDialog("register", done, invite));
  bindSubmit($("#auth-form"), async (fd) => {
    const data = Object.fromEntries(fd);
    if (invite) data.invite = invite;
    await api(
      unlocking ? "/unlock" : signup ? "/register" : "/login",
      "POST",
      data,
    );
    closeModal();
    await refreshFamily();
    await done();
  });
}
function requireParent(done) {
  if (!actor) {
    authDialog("login", done);
    return false;
  }
  if (actor.mode === "child") {
    authDialog("unlock", done);
    return false;
  }
  return true;
}
function guest(text) {
  content.innerHTML =
    '<p class="blank">' +
    esc(text) +
    '</p><button id="guest-login" class="solid">进入我家</button>';
  act($("#guest-login"), () => authDialog("login", () => render()));
}
async function openWorld() {
  worldPromise ??= import("./world.js")
    .then(async ({ createWorld }) => {
      world = await createWorld({
        open: (kind) => {
          if (kind === "meadow") showMeadow();
          else go(kind === "workshop" ? "/workshop" : "/cottage");
        },
        object: () => {
          const ride = assets.find((a) => a.ride);
          if (ride) showAsset(ride.id);
        },
        photo: (id) => openStory(id).catch((e) => notice(e.message)),
        action: (title, fn) => {
          const b = $("#nearby");
          b.hidden = !title;
          b.textContent = title || "";
          b.onclick = fn;
        },
      });
      await world.sync(assets, pins);
      world.setActive(location.pathname === "/");
      const place = station(location.pathname);
      if (place) world.jump(place);
      if (flying) world.fly(true);
      return world;
    })
    .catch((e) => {
      worldPromise = null;
      world = undefined;
      throw e;
    });
  return worldPromise;
}
function setFlight(on) {
  flying = on;
  $(".arrival").hidden = on;
  $("#flight-hud").hidden = !on;
  $("#touch").hidden = !on;
  $("#controls").hidden = !on;
  world?.fly(on);
}
async function fly(asset = null) {
  try {
    const scene = await openWorld();
    if (location.pathname !== "/") go("/");
    setFlight(true);
    if (asset) await scene.mount(asset);
  } catch {
    notice("当前设备未能开启 3D。仍可从下方地图进入小屋和工坊。");
  }
}
act($("#fly"), () => fly());
act($("#stop-fly"), () => setFlight(false));
function station(path) {
  if (path === "/workshop") return "workshop";
  if (path === "/record" || path === "/cottage") return "cottage";
  return "";
}
async function render() {
  const version = ++pageVersion,
    path = location.pathname,
    home = path === "/";
  document.title = (routes[path] ? routes[path] + " · " : "") + "家庭花谷";
  document.documentElement.dataset.page = path;
  $("#home").hidden = !home;
  $("#panel").hidden = home;
  $("#labels").hidden = !home;
  world?.setActive(home);
  document
    .querySelectorAll(".dock a")
    .forEach((a) =>
      a.getAttribute("href") === path
        ? a.setAttribute("aria-current", "page")
        : a.removeAttribute("aria-current"),
    );
  record.hidden = path !== "/record";
  content.replaceChildren();
  $("#panel-title").textContent = routes[path] || "家庭花谷";
  if (home) {
    void openWorld().catch(() => {
      notice("可使用下方地图直达各处");
    });
    return;
  }
  setFlight(false);
  const place = station(path);
  if (place) world?.jump(place);
  if (path === "/record") {
    return;
  }
  if (path === "/invite") {
    const code = new URLSearchParams(location.hash.slice(1)).get("code");
    if (!code) {
      content.innerHTML = "<p>请从家人发来的完整邀请链接进入。</p>";
      return;
    }
    content.innerHTML =
      '<p class="blank">注册后，可以和家人一起在这座花谷里记录和回看。</p><button id="join" class="solid">接受家庭邀请</button>';
    act($("#join"), () => authDialog("register", () => go("/family"), code));
    return;
  }
  await initial;
  if (version !== pageVersion) return;
  if (!actor) {
    guest("登录后可以打开自家的故事和物品。");
    return;
  }
  try {
    if (path === "/family") {
      familyPage();
      return;
    }
    if (path === "/cottage") {
      await cottage(version);
      return;
    }
    if (path === "/workshop") {
      workshop();
      return;
    }
    if (path === "/search") {
      searchPage();
      if (searchTerm) await doSearch(version);
      return;
    }
  } catch (e) {
    if (version === pageVersion) {
      content.textContent = e.message;
      notice(e.message);
    }
  }
}
record.elements.occurred.value = day();
$("#record-files").addEventListener("change", () => {
  $("#selected-files").innerHTML = [...$("#record-files").files]
    .map((f) => "<span>" + esc(f.name) + "</span>")
    .join("");
});
bindSubmit(record, async (fd) => {
  await initial;
  if (!requireParent(() => record.requestSubmit())) return;
  const files = [...$("#record-files").files];
  if (files.length > 24) throw Error("每条趣忆最多选择 24 个文件");
  if (!files.length && !fd.get("note").trim())
    throw Error("请先选照片、视频，或写下一句话");
  fd.set("request_id", retrySave);
  for (const file of files) fd.append("files", file);
  const saved = await api("/stories", "POST", fd);
  retrySave = cryptoId();
  record.reset();
  record.elements.occurred.value = day();
  $("#selected-files").replaceChildren();
  go("/cottage");
  await openStory(saved.id);
  notice("趣忆已保存");
});
function familyPage() {
  content.innerHTML =
    "<h3>" +
    esc(actor.family) +
    "</h3><p>" +
    esc(actor.name) +
    " · " +
    (actor.mode === "child" ? "孩子模式" : "家长模式") +
    '</p><div class="actions">' +
    (actor.mode === "parent"
      ? '<button id="invite" class="solid">邀请一位家长</button><button id="child" class="secondary">交给孩子玩</button>'
      : '<button id="unlock" class="solid">回到家长模式</button>') +
    '</div><button id="logout" class="text-btn">退出账号</button>';
  act($("#invite"), async () => {
    const { invite } = await api("/invites", "POST");
    const url = new URL("/invite", location.origin);
    url.hash = new URLSearchParams({ code: invite });
    modal(
      "邀请一位家长",
      '<p>把这个链接交给家人。链接可用一次，24 小时内有效。</p><label>家庭邀请链接<input id="invite-link" readonly value="' +
        esc(url.href) +
        '"></label><button id="copy" class="solid">复制链接</button>',
    );
    act($("#copy"), async () => {
      const field = $("#invite-link");
      field.select();
      if (navigator.clipboard) await navigator.clipboard.writeText(field.value);
      else document.execCommand("copy");
      $("#copy").textContent = "已复制";
    });
  });
  act($("#child"), async () => {
    await api("/child", "POST");
    await refreshFamily();
    searchTerm = "";
    go("/");
    notice("已进入孩子模式");
  });
  act($("#unlock"), () => authDialog("unlock", () => render()));
  act($("#logout"), async () => {
    await api("/logout", "POST");
    record.reset();
    $("#selected-files").replaceChildren();
    record.elements.occurred.value = day();
    searchTerm = "";
    await refreshFamily();
    go("/");
  });
}
async function cottage(version) {
  content.innerHTML =
    '<div class="row-head"><span>' +
    esc(actor.family) +
    '</span><a class="solid" data-route href="/record">＋ 记一件事</a></div>' +
    (pins.length
      ? '<button id="open-meadow" class="secondary">草地照片架 · ' +
        pins.length +
        "</button>"
      : "") +
    '<div class="list" id="stories"></div><button class="text-btn" id="more" hidden>查看更多</button>';
  act($("#open-meadow"), showMeadow);
  let offset = 0;
  async function page() {
    const data = await api("/stories?offset=" + offset);
    if (pageVersion !== version) return;
    $("#stories").insertAdjacentHTML(
      "beforeend",
      data.items.map(storyCard).join("") ||
        (!offset
          ? '<p class="blank">小屋等着第一段故事。拍下家里的东西，或记下孩子的一句话。</p>'
          : ""),
    );
    offset += data.items.length;
    $("#more").hidden = !data.more;
  }
  act($("#more"), async () => {
    const b = $("#more");
    b.disabled = true;
    try {
      await page();
    } finally {
      b.disabled = false;
    }
  });
  await page();
}
function workshop() {
  content.innerHTML =
    '<div class="row-head"><span>' +
    assets.length +
    ' 件家庭物品</span><button id="add-asset" class="solid">＋ 添加物品</button></div>' +
    '<div class="list">' +
    (assets
      .map((a) => {
        const im = a.media.find((m) => m.thumb);
        return (
          '<button class="item" data-asset="' +
          esc(a.id) +
          '">' +
          (im
            ? '<img alt="" src="' + mediaURL(im.id, true) + '">'
            : '<span class="tile">◇</span>') +
          "<span><strong>" +
          esc(a.name) +
          "</strong><small>" +
          (a.ride
            ? "可骑乘"
            : a.media.some((m) => m.kind === "model")
              ? "可转动模型"
              : "照片物品") +
          "</small></span></button>"
        );
      })
      .join("") || '<p class="blank">用一张照片把家里的物品带进工坊。</p>') +
    "</div>";
  act($("#add-asset"), () => {
    if (requireParent(addAsset)) addAsset();
  });
}
function addAsset() {
  modal(
    "添加家庭物品",
    '<form id="asset-form"><label>物品名字<input name="name" maxlength="100" required></label><label>物品照片<input name="photo" type="file" accept="image/*" required></label><button type="submit" class="solid">放进工坊</button><output class="form-status"></output></form>',
  );
  bindSubmit($("#asset-form"), async (fd) => {
    const { id } = await api("/assets", "POST", fd);
    await refreshFamily();
    workshop();
    await showAsset(id);
  });
}
async function showAsset(id) {
  const a = assets.find((x) => x.id === id);
  if (!a) return;
  const data = await api("/stories?asset=" + encodeURIComponent(id));
  const cover = a.media.find((m) => m.thumb),
    model = a.media.find((m) => m.kind === "model");
  let dispose;
  modal(
    a.name,
    (cover
      ? '<img class="asset-cover" alt="' +
        esc(a.name) +
        '" src="' +
        mediaURL(cover.id, true) +
        '">'
      : "") +
      '<div class="actions">' +
      (model ? '<button class="secondary" id="rotate">转动模型</button>' : "") +
      (a.ride ? '<button class="solid" id="ride">骑着它飞</button>' : "") +
      (a.unseen
        ? '<button class="secondary" data-story="' +
          esc(a.latest_story) +
          '">看新故事</button>'
        : "") +
      '<button class="secondary" id="attach">记下它的故事</button></div><h3>它的故事</h3>' +
      (data.items.map(storyCard).join("") ||
        '<p class="subtle">关联这件物品的趣忆会出现在这里。</p>'),
    () => dispose?.(),
  );
  act($("#ride"), async () => {
    closeModal();
    await fly(a);
  });
  act($("#attach"), () => {
    go("/record");
    record.elements.asset_id.value = id;
  });
  act($("#rotate"), async () => {
    const btn = $("#rotate");
    btn.disabled = true;
    const canvas = document.createElement("canvas");
    canvas.className = "viewer";
    const coverEl = $(".asset-cover", $("#dialog-body"));
    if (coverEl) coverEl.replaceWith(canvas);
    else $("#dialog-body").prepend(canvas);
    const { modelViewer } = await import("./viewer.js");
    const release = await modelViewer(canvas, mediaURL(model.id));
    if (canvas.isConnected) dispose = release;
    else release();
  });
}
async function openStory(id, match) {
  const s = await api("/stories/" + encodeURIComponent(id));
  const object = assets.find((a) => a.id === s.asset_id);
  if (object && object.latest_story === s.id && actor) {
    const key = seenKey(actor, object);
    seenThisVisit.set(key, s.id);
    try {
      localStorage.setItem(key, s.id);
    } catch {
      /* Session memory covers private browsing. */
    }
    object.unseen = false;
    void world?.sync(assets, pins);
  }
  const where = s.asset ? " · " + esc(s.asset) : "";
  modal(
    s.occurred || "家庭趣忆",
    "<small>" +
      esc(s.person || s.author) +
      where +
      " · " +
      (s.visibility === "family" ? "家庭可见" : "自己可见") +
      "</small>" +
      '<p class="story-text">' +
      esc(s.note) +
      "</p>" +
      (actor?.id === s.owner_id && actor?.mode === "parent"
        ? '<button class="secondary" id="edit-story">编辑这条趣忆</button>'
        : "") +
      s.media
        .map(
          (m) =>
            '<figure class="media-block" id="m-' +
            esc(m.id) +
            '">' +
            (m.kind === "video"
              ? '<video controls playsinline preload="metadata" poster="' +
                mediaURL(m.id, true) +
                '" src="' +
                mediaURL(m.id) +
                '"></video>'
              : '<img loading="lazy" src="' +
                mediaURL(m.id) +
                '" alt="' +
                esc(m.name) +
                '">') +
            "<figcaption><small>" +
            esc(m.name) +
            "</small>" +
            (s.visibility === "family" && m.kind === "photo"
              ? '<button class="text-btn" data-pin="' +
                esc(m.id) +
                '" data-placed="' +
                m.pinned +
                '">' +
                (m.pinned ? "从草地收起" : "摆到草地") +
                "</button>"
              : "") +
            '<a class="text-btn" href="' +
            mediaURL(m.id) +
            '?original=1" download>原件</a></figcaption></figure>',
        )
        .join(""),
  );
  act($("#edit-story"), () => editStory(s));
  for (const b of $("#dialog-body").querySelectorAll("[data-pin]"))
    act(b, async () => {
      const change = async () => {
        await api(
          "/meadow/" + b.dataset.pin,
          b.dataset.placed === "1" ? "DELETE" : "PUT",
        );
        await refreshFamily();
        await openStory(id, match);
      };
      if (requireParent(change)) await change();
    });
  if (match)
    requestAnimationFrame(() =>
      document
        .getElementById("m-" + match)
        ?.scrollIntoView({ block: "nearest" }),
    );
}
function editStory(s) {
  modal(
    "编辑趣忆",
    '<form id="edit-form"><label>当时发生了什么<textarea name="note" rows="4">' +
      esc(s.note) +
      '</textarea></label><div class="pair"><label>日期<input type="date" name="occurred" value="' +
      esc(s.occurred) +
      '"></label><label>人物<input name="person" value="' +
      esc(s.person) +
      '"></label></div><label>关联物品<select name="asset_id">' +
      selectAssets(s.asset_id) +
      '</select></label><label>可见范围<select name="visibility"><option value="private">自己留着</option><option value="family">放进家庭花谷</option></select></label><button type="submit" class="solid">保存修改</button><output class="form-status"></output></form>',
  );
  $("#edit-form").elements.visibility.value = s.visibility;
  bindSubmit($("#edit-form"), async (fd) => {
    await api("/stories/" + s.id, "PATCH", Object.fromEntries(fd));
    await refreshFamily();
    await render();
    await openStory(s.id);
  });
}
function showMeadow() {
  if (!actor) {
    authDialog("login", showMeadow);
    return;
  }
  modal(
    "草地照片架",
    pins.length
      ? '<button id="photo-game" class="solid">给家人出题</button>' +
          pins
            .map(
              (p) =>
                '<button class="item" data-story="' +
                esc(p.story_id) +
                '" data-match="' +
                esc(p.id) +
                '"><img src="' +
                mediaURL(p.id, true) +
                '" alt=""><strong>' +
                esc(p.note || p.name) +
                "</strong></button>",
            )
            .join("")
      : '<p>打开家人共享的一条趣忆，选一张照片，点「摆到草地」。</p><a href="/cottage" data-route class="solid">去趣忆小屋</a>',
  );
  act($("#photo-game"), () => startPhotoGame(pins, openStory));
}
function searchPage() {
  content.innerHTML =
    '<form id="search-form"><label for="query">用一句话描述你想找的画面</label><div class="search-row"><input type="search" id="query" maxlength="160" placeholder="找孩子骑着车的照片" required value="' +
    esc(searchTerm) +
    '"><button class="solid" type="submit">查找</button></div><output class="form-status"></output></form><div id="search-results" aria-live="polite"></div>';
  bindSubmit($("#search-form"), async () => {
    searchTerm = $("#query").value.trim();
    await doSearch(pageVersion);
  });
}
async function doSearch(version) {
  const key = searchTerm;
  const result = await api("/search?q=" + encodeURIComponent(key));
  if (version !== pageVersion || key !== searchTerm) return;
  $("#search-results").innerHTML =
    '<p class="subtle">' +
    result.items.length +
    " 条相关趣忆" +
    (result.pending ? " · " + result.pending + " 份素材正在建立画面索引" : "") +
    (result.visualAvailable === false ? " · 画面搜索暂不可用" : "") +
    "</p>" +
    (result.items.map(storyCard).join("") ||
      '<p class="blank">还没找到。可以换一个物品名字或画面描述。</p>');
}
document.addEventListener("click", (e) => {
  const s = e.target.closest("[data-story]"),
    a = e.target.closest("[data-asset]");
  if (s)
    void openStory(s.dataset.story, s.dataset.match).catch((e) =>
      notice(e.message),
    );
  if (a) void showAsset(a.dataset.asset).catch((e) => notice(e.message));
});
void render();
