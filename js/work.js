/* Our work story pages: highlight the current section in the "In this story" list. */
(function () {
  "use strict";
  var links = Array.prototype.slice.call(document.querySelectorAll(".w-toc a"));
  if (!links.length || !("IntersectionObserver" in window)) return;
  var byId = {};
  links.forEach(function (a) { byId[a.getAttribute("href").slice(1)] = a; });
  var visible = {};
  function update() {
    var first = null;
    links.forEach(function (a) { var id = a.getAttribute("href").slice(1); if (!first && visible[id]) first = a; });
    if (!first) return;
    links.forEach(function (a) { a.classList.toggle("on", a === first); });
  }
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (en) { visible[en.target.id] = en.isIntersecting; });
    update();
  }, { rootMargin: "-90px 0px -55% 0px" });
  Object.keys(byId).forEach(function (id) { var el = document.getElementById(id); if (el) io.observe(el); });
})();
