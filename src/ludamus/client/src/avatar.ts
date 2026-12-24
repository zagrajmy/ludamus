const hide = (image: HTMLImageElement) => {
  image.hidden = true;
  console.warn("Avatar image failed to load; falling back to the initials placeholder");
};

document.addEventListener(
  "error",
  (event) => {
    const { target } = event;
    if (target instanceof HTMLImageElement && target.dataset.avatarImage !== undefined) {
      hide(target);
    }
  },
  true,
);

const sweepLoaded = () => {
  for (const image of document.querySelectorAll<HTMLImageElement>("img[data-avatar-image]")) {
    if (image.complete && image.naturalWidth === 0) hide(image);
  }
};

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", sweepLoaded);
} else {
  sweepLoaded();
}
