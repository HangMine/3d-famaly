import { $, esc, mediaURL, modal, notice } from "./ui.js";

function shuffled(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
function choices(items) {
  return (
    '<div class="photo-choices">' +
    items
      .map(
        (p, i) =>
          '<button type="button" data-choice="' +
          esc(p.id) +
          '" aria-label="照片 ' +
          (i + 1) +
          '"><img loading="lazy" alt="" src="' +
          mediaURL(p.id, true) +
          '"></button>',
      )
      .join("") +
    "</div>"
  );
}
export function startPhotoGame(photos, openStory) {
  if (!photos.length) return;
  function reveal(target) {
    modal(
      "就是这张！",
      '<img class="asset-cover" alt="出题人选的照片" src="' +
        mediaURL(target.id, true) +
        '"><p>轮到你们讲这张照片的故事了。</p><div class="actions"><button class="solid" id="play-story">打开这段趣忆</button><button class="secondary" id="play-again">交换出题</button></div>',
    );
    $("#play-story").onclick = () =>
      openStory(target.story_id, target.id).catch((e) => notice(e.message));
    $("#play-again").onclick = () => startPhotoGame(photos, openStory);
  }
  function handoff(target) {
    modal(
      "把屏幕交给家人",
      '<p>把答案藏在心里，讲一个只有家人懂的线索。</p><button class="solid" id="start-guess">准备好猜了</button>',
    );
    $("#start-guess").onclick = () => {
      if (photos.length === 1) {
        modal(
          "听线索猜回忆",
          '<p>猜猜这张照片拍了什么？说出你的答案，再一起揭晓。</p><button class="solid" id="reveal">揭晓照片</button>',
        );
        $("#reveal").onclick = () => reveal(target);
        return;
      }
      const options = shuffled([
        target,
        ...shuffled(photos.filter((p) => p.id !== target.id)).slice(0, 3),
      ]);
      modal(
        "哪张是这段回忆？",
        "<p>听家人的线索，点一张照片。</p>" +
          choices(options) +
          '<p role="status" id="guess-status"></p>',
      );
      for (const button of $("#dialog-body").querySelectorAll("[data-choice]"))
        button.onclick = () => {
          if (button.dataset.choice === target.id) {
            reveal(target);
            return;
          }
          button.disabled = true;
          $("#guess-status").textContent = "再请家人给一个线索。";
        };
    };
  }
  if (photos.length === 1) {
    handoff(photos[0]);
    return;
  }
  modal(
    "选一张，给家人出题",
    "<p>先让出题人自己选。选好后照片会藏起来。</p>" + choices(photos),
  );
  for (const button of $("#dialog-body").querySelectorAll("[data-choice]"))
    button.onclick = () =>
      handoff(photos.find((p) => p.id === button.dataset.choice));
}
