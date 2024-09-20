// Define a globally accessible array to store selected methods
var selectedMethods = [];

// Function to save selected methods to the array
function saveSelectedMethods() {
  // Reset selected methods array
  selectedMethods = [];

  // Get all checkboxes
  var checkboxes = document.querySelectorAll('input[type="checkbox"]:checked');

  // Iterate over each checked checkbox and push its value (method name) to the selectedMethods array
  checkboxes.forEach(function (checkbox) {
    selectedMethods.push(checkbox.value);
  });

  // Redirect to the second page
  window.location.href =
    "session.html?methods=" +
    encodeURIComponent(JSON.stringify(selectedMethods));
}

document.addEventListener("DOMContentLoaded", () => {
  const loginPopup = document.querySelector(".btnLogin-popup");
  const signupPopup = document.querySelector(".btnSignup-popup");
  const wrapper = document.querySelector(".wrapper");
  const closeIcon = document.querySelector(".icon-close");
  const loginLink = document.querySelector(".login-link");
  const registerLink = document.querySelector(".register-link");
  const loginForm = document.querySelector(".form-box.login");
  const registerForm = document.querySelector(".form-box.register");

  loginPopup.addEventListener("click", () => {
    wrapper.classList.remove("hidden");
    wrapper.classList.add("active-popup");
    loginForm.classList.add("active");
    registerForm.classList.remove("active");
  });

  signupPopup.addEventListener("click", () => {
    wrapper.classList.remove("hidden");
    wrapper.classList.add("active-popup");
    registerForm.classList.add("active");
    loginForm.classList.remove("active");
  });

  closeIcon.addEventListener("click", () => {
    wrapper.classList.add("hidden");
    wrapper.classList.remove("active-popup");
    loginForm.classList.remove("active");
    registerForm.classList.remove("active");
  });

  loginLink.addEventListener("click", (event) => {
    event.preventDefault();
    loginForm.classList.add("active");
    registerForm.classList.remove("active");
  });

  registerLink.addEventListener("click", (event) => {
    event.preventDefault();
    registerForm.classList.add("active");
    loginForm.classList.remove("active");
  });
});