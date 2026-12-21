const form = document.getElementById("signup");
if (form) {
  const message = document.getElementById("signup-message");
  const confirmation = document.getElementById("confirmation");
  const title = document.getElementById("confirmation-title");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    const data = new FormData(form);
    button.disabled = true;
    message.textContent = "Adding you to the list.";
    try {
      const response = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          first_name: data.get("first_name"),
          email: data.get("email"),
          interest: data.get("interest"),
          consent: data.get("consent") === "yes",
          _honey: data.get("_honey") || "",
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.ok) {
        message.textContent = body.message || "Sorry, that didn't go through. Please try again, or email brockscannon@gmail.com.";
        button.disabled = false;
        return;
      }
      const link = confirmation.querySelector("a[href]");
      if (link && typeof body.guide === "string" && body.guide.startsWith("/guides/")) {
        link.setAttribute("href", body.guide);
      }
      form.hidden = true;
      message.textContent = "";
      confirmation.hidden = false;
      if (title) title.focus();
    } catch {
      message.textContent = "Sorry, that didn't go through. Please try again, or email brockscannon@gmail.com.";
      button.disabled = false;
    }
  });
}
