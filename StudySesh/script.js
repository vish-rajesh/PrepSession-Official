window.addEventListener("scroll", function () {
  let parallax1 = document.getElementById("parallax-1");
  let parallax2 = document.getElementById("parallax-2");
  let parallax3 = document.getElementById("parallax-3");
  let parallax4 = document.getElementById("parallax-4");

  let scrollPosition = window.pageYOffset;

  let maxDepth1 = 2000;
  let maxDepth2 = 2000;
  let maxDepth3 = 2000;
  let maxDepth4 = 2000;

  let translateY1 = Math.min(scrollPosition * 4.5, maxDepth1);
  let translateY2 = Math.min(scrollPosition * 3.0, maxDepth2);
  let translateY3 = Math.min(scrollPosition * 4.5, maxDepth3);
  let translateY4 = Math.min(scrollPosition * 3.0, maxDepth4);

  parallax1.style.transform = "translateY(" + translateY1 + "px)";
  parallax2.style.transform = "translateY(" + translateY2 + "px)";
  parallax3.style.transform = "translateY(" + translateY3 + "px)";
  parallax4.style.transform = "translateY(" + translateY4 + "px)";

  parallax1.style.opacity = translateY1 >= maxDepth1 ? 0 : 1;
  parallax2.style.opacity = translateY2 >= maxDepth2 ? 0 : 1;
  parallax3.style.opacity = translateY3 >= maxDepth3 ? 0 : 1;
  parallax4.style.opacity = translateY4 >= maxDepth4 ? 0 : 1;
});

const scrollers = document.querySelectorAll(".scroller");

// If a user hasn't opted in for recuded motion, then we add the animation
if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
  addAnimation();
}

function addAnimation() {
  scrollers.forEach((scroller) => {
    // add data-animated="true" to every `.scroller` on the page
    scroller.setAttribute("data-animated", true);

    // Make an array from the elements within `.scroller-inner`
    const scrollerInner = scroller.querySelector(".scroller__inner");
    const scrollerContent = Array.from(scrollerInner.children);

    // For each item in the array, clone it
    // add aria-hidden to it
    // add it into the `.scroller-inner`
    scrollerContent.forEach((item) => {
      const duplicatedItem = item.cloneNode(true);
      duplicatedItem.setAttribute("aria-hidden", true);
      scrollerInner.appendChild(duplicatedItem);
    });
  });
}
