      function toggleSaveButton() {
        const input = document.querySelector('.recapContainer input[type="text"]');
        const saveBtn = document.querySelector('.recapContainer .saveButton');
        saveBtn.style.display = input.value ? 'inline-block' : 'none';
      }

      function showPopup() {
        document.getElementById("popup").style.display = "block";
        document.getElementById("overlay").style.display = "block";
      }

      function hidePopup() {
        document.getElementById("popup").style.display = "none";
        document.getElementById("overlay").style.display = "none";
      }

      window.onload = function() {
        const selectedMethods = JSON.parse(localStorage.getItem("selectedMethods")) || [];
        const totalStudyTime = localStorage.getItem("totalStudyTime") || 0;

        // Displaying the methods the user ended up using
        const methodsElement = document.getElementById("methodsUsed");
        methodsElement.textContent = "Methods used: " + selectedMethods.join(", ");

        // Displaying the time the user spent(assuming they did not skip or pause)
        const timeElement = document.getElementById("timeSpent");
        const hours = Math.floor(totalStudyTime / 60);
        const minutes = totalStudyTime % 60;
        timeElement.textContent = `Time spent: ${hours} hours and ${minutes} minutes`;
      };
