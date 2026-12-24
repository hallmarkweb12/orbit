document.addEventListener("DOMContentLoaded", async () => {
  const token = API.token();
  if (!token) { location.href = "./login.html"; return; }

  const $ = (selector) => document.querySelector(selector);
  let conversations = [];
  let activeId = null;
  let activePeer = null;
  let typingTimer = null;
  let typingStopTimer = null;
  const renderedMessageIds = new Set();
  const user = JSON.parse(localStorage.getItem("orbit_user") || "{}");

  $("#user-name").textContent = user.displayName || "Your account";
  $("#user-handle").textContent = "@" + (user.username || "you");
  $("#user-avatar").textContent = (user.displayName || "?").slice(0, 1).toUpperCase();

  const socket = OrbitSocket.connect();
  const connectionStatus = document.createElement("span");
  connectionStatus.className = "connection-status";
  connectionStatus.textContent = "Connecting…";
  connectionStatus.setAttribute("role", "status");
  $(".chat-header")?.append(connectionStatus);

  if (socket) {
    socket.on("connect", () => {
      connectionStatus.textContent = "Live";
      connectionStatus.dataset.state = "online";
      if (activeId) joinConversation(activeId);
    });
    socket.on("disconnect", (reason) => {
      connectionStatus.textContent = "Reconnecting…";
      connectionStatus.dataset.state = "offline";
      console.info("Socket disconnected:", reason);
    });
    socket.on("connect_error", (error) => {
      connectionStatus.textContent = "Offline";
      connectionStatus.dataset.state = "offline";
      console.error("Socket connection failed:", error.message);
    });
    socket.on("message:new", (message) => {
      if ((message.conversation_id || message.conversationId) === activeId) {
        appendMessage(message);
      }
      loadConversations();
    });
    socket.on("typing:start", (event) => {
      if (event.conversationId === activeId && event.userId !== user.id) {
        $("#typing-indicator").textContent = `${event.username || "Someone"} is typing…`;
      }
    });
    socket.on("typing:stop", (event) => {
      if (event.conversationId === activeId) $("#typing-indicator").textContent = "";
    });
    socket.on("presence:update", (event) => {
      document.dispatchEvent(new CustomEvent("orbit:presence", { detail: event }));
    });
  } else {
    connectionStatus.textContent = "Offline mode";
    connectionStatus.dataset.state = "offline";
  }

  $("#logout").onclick = () => {
    OrbitSocket.disconnect();
    localStorage.removeItem("orbit_token");
    localStorage.removeItem("orbit_user");
    location.href = "./login.html";
  };

  function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
  }
  function initials(name) {
    return (name || "?").trim().split(/\s+/).slice(0, 2).map(x => x[0]).join("").toUpperCase();
  }
  function peerFor(conversation) {
    return (conversation.participants || []).find(p => p.id !== user.id) || conversation.participants?.[0] || {};
  }
  function time(value) {
    return value ? new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
  }
  function joinConversation(id) {
    if (!socket?.connected || !id) return;
    socket.emit("conversation:join", { conversationId: id }, (result) => {
      if (!result?.ok) console.warn("Conversation join rejected:", result?.error);
    });
  }
  function loadConversations() {
    return API.request("/conversations").then(data => {
      conversations = data.conversations || [];
      $("#conversation-count").textContent = conversations.length;
      renderList();
    }).catch(error => {
      $("#conversation-list").innerHTML = `<div class="empty-state">${escapeHTML(error.message)}</div>`;
    });
  }
  function renderList() {
    const query = $("#conversation-search").value.toLowerCase();
    const filtered = conversations.filter(c => {
      const peer = peerFor(c);
      return (peer.displayName || peer.username || c.title || "").toLowerCase().includes(query);
    });
    if (!filtered.length) {
      $("#conversation-list").innerHTML = '<div class="empty-state">No conversations yet.<br>Start one with the + button.</div>';
      return;
    }
    $("#conversation-list").innerHTML = filtered.map(c => {
      const peer = peerFor(c);
      const name = c.type === "group" ? c.title : (peer.displayName || peer.username || "Conversation");
      return `<button class="conversation-item ${c.id === activeId ? "selected" : ""}" data-id="${escapeHTML(c.id)}">
        <span class="person-avatar">${escapeHTML(initials(name))}</span>
        <span class="conversation-copy"><b>${escapeHTML(name)}</b><small>${escapeHTML(c.last_message?.body || "Start a conversation")}</small></span>
        <time>${time(c.last_message?.created_at || c.updated_at)}</time>
      </button>`;
    }).join("");
    document.querySelectorAll(".conversation-item").forEach(element => {
      element.onclick = () => openConversation(element.dataset.id);
    });
  }
  async function openConversation(id) {
    if (activeId && socket?.connected) socket.emit("conversation:leave", { conversationId: activeId });
    activeId = id;
    renderedMessageIds.clear();
    $("#typing-indicator").textContent = "";
    document.querySelector(".inbox-layout").classList.add("chat-open");
    const conversation = conversations.find(c => c.id === id);
    if (!conversation) return;
    activePeer = peerFor(conversation);
    const title = conversation.type === "group" ? conversation.title : (activePeer.displayName || activePeer.username || "Conversation");
    $("#chat-title").textContent = title;
    $("#chat-subtitle").textContent = conversation.type === "group" ? "Group conversation" : "@" + (activePeer.username || "private chat");
    $("#chat-avatar").textContent = initials(title);
    $("#empty-chat").classList.add("hidden");
    $("#active-chat").classList.remove("hidden");
    $("#messages").innerHTML = "";
    renderList();
    joinConversation(id);
    try {
      const data = await API.request(`/conversations/${id}/messages`);
      if (activeId !== id) return;
      data.messages.forEach(appendMessage);
      scrollBottom();
    } catch (error) {
      if (activeId === id) $("#messages").innerHTML = `<div class="empty-state">${escapeHTML(error.message)}</div>`;
    }
  }
  function appendMessage(message) {
    if (!message || (message.conversation_id || message.conversationId) !== activeId) return;
    if (renderedMessageIds.has(message.id)) return;
    renderedMessageIds.add(message.id);
    const mine = (message.sender_id || message.senderId) === user.id;
    const row = document.createElement("div");
    row.className = `message-row ${mine ? "mine" : ""}`;
    row.dataset.messageId = message.id;
    const bubble = document.createElement("div");
    bubble.className = "message-bubble";
    bubble.innerHTML = `<p>${escapeHTML(message.body)}</p><time>${time(message.created_at || message.createdAt)}</time>`;
    row.appendChild(bubble);
    $("#messages").appendChild(row);
    scrollBottom();
  }
  function scrollBottom() {
    $("#messages").scrollTop = $("#messages").scrollHeight;
  }
  function uuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
      const r = Math.random() * 16 | 0;
      return (c === "x" ? r : (r & 3 | 8)).toString(16);
    });
  }

  $("#message-form").onsubmit = async event => {
    event.preventDefault();
    const input = $("#message-input");
    const body = input.value.trim();
    if (!body || !activeId) return;
    const button = $("#message-form button");
    button.disabled = true;
    try {
      if (socket?.connected) {
        const result = await new Promise((resolve, reject) => {
          socket.timeout(8000).emit("message:send", {
            conversationId: activeId,
            body,
            clientMessageId: uuid()
          }, (error, response) => {
            if (error) return reject(new Error("The server did not acknowledge your message. Check your connection."));
            if (!response?.ok) return reject(new Error(response?.error?.message || "Message could not be sent."));
            resolve(response);
          });
        });
        appendMessage(result.message);
      } else {
        const data = await API.request(`/conversations/${activeId}/messages`, {
          method: "POST", body: JSON.stringify({ body })
        });
        appendMessage(data.message);
      }
      input.value = "";
      $("#send-error").classList.add("hidden");
      $("#typing-indicator").textContent = "";
      loadConversations();
    } catch (error) {
      $("#send-error").textContent = error.message;
      $("#send-error").classList.remove("hidden");
    } finally {
      button.disabled = false;
      input.focus();
    }
  };

  $("#message-input").addEventListener("input", () => {
    if (!socket?.connected || !activeId) return;
    socket.emit("typing:start", { conversationId: activeId });
    clearTimeout(typingStopTimer);
    typingStopTimer = setTimeout(() => socket.emit("typing:stop", { conversationId: activeId }), 900);
  });
  $("#message-input").addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      $("#message-form").requestSubmit();
    }
  });
  $("#conversation-search").oninput = renderList;

  function showModal() {
    $("#modal").classList.remove("hidden");
    $("#target-username").focus();
  }
  function hideModal() {
    $("#modal").classList.add("hidden");
    $("#modal-message").textContent = "";
  }
  $("#new-chat").onclick = $("#new-chat-mobile").onclick = $("#start-chat").onclick = showModal;
  $("#close-modal").onclick = hideModal;
  $("#modal").onclick = event => { if (event.target === $("#modal")) hideModal(); };
  $("#new-chat-form").onsubmit = async event => {
    event.preventDefault();
    const username = $("#target-username").value.trim();
    const message = $("#modal-message");
    message.textContent = "";
    try {
      const data = await API.request("/conversations/direct", {
        method: "POST", body: JSON.stringify({ username })
      });
      hideModal();
      await loadConversations();
      await openConversation(data.conversationId);
    } catch (error) {
      message.textContent = error.message;
      message.className = "form-message error";
    }
  };

  await loadConversations();
});
