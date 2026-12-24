// Applies the setup named in the URL; index.html lists the switches. Runs in
// the head so a link opens in its setup from the first layout, and again from
// probe.js on each tap.
const VIEWPORT = "width=device-width, initial-scale=1";

const applySetup = () => {
  const params = new URLSearchParams(location.search);
  const root = document.documentElement;
  const isCover = params.get("fit") === "cover";
  const isSite = params.has("site");
  root.classList.toggle("fit-cover", isCover);
  root.classList.toggle("extend", params.has("extend"));
  root.classList.toggle("strip", params.has("strip"));
  root.classList.toggle("site", isSite);
  document.querySelector('meta[name="viewport"]').content = isCover
    ? `${VIEWPORT}, viewport-fit=cover`
    : VIEWPORT;
  document.querySelector('meta[name="theme-color"]').content = isSite ? "#171717" : "#ff8c00";
};

applySetup();
