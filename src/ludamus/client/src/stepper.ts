import "@ui-sdk/web/number-input";

const plain = (root: ParentNode) => {
  for (const stepper of root.querySelectorAll("ui-number-input")) {
    stepper.format = { useGrouping: false };
  }
};

plain(document);
document.addEventListener("htmx:load", (event) => {
  if (event.target instanceof Element) plain(event.target.parentNode ?? event.target);
});
