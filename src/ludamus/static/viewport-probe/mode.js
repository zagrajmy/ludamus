// Applies the setup named in the URL before first layout; index.html lists them.
const params = new URLSearchParams(location.search);

if (params.get("fit") === "cover") {
  document.querySelector('meta[name="viewport"]').content += ", viewport-fit=cover";
  document.documentElement.classList.add("fit-cover");
}
document.documentElement.classList.toggle("extend", params.has("extend"));
