// ── Shell: gerencia modulos, tabs e WebSocket ──

var modules = [];
var activeModuleId = null;
var ws = null;

// SVG icons por modulo (Lucide-style) — conteudo estatico do proprio servidor
var MODULE_ICONS = {
    overview: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>',
    processes: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>',
};
var ICON_FALLBACK = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/></svg>';

/** Cria icone SVG via DOMParser (seguro) */
function createIconElement(svgString) {
    var parser = new DOMParser();
    var doc = parser.parseFromString(svgString, "image/svg+xml");
    return doc.documentElement;
}

// ── Toast system ──
function showToast(message, type, duration) {
    type = type || "info";
    duration = duration || 4000;
    var container = document.getElementById("toast-container");
    var toast = document.createElement("div");
    toast.className = "toast toast-" + type;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(function () {
        toast.classList.add("leaving");
        toast.addEventListener("animationend", function () { toast.remove(); });
    }, duration);
}

// ── System Info ──
fetch("/api/system-info")
    .then(function (r) { return r.json(); })
    .then(function (info) {
        document.getElementById("hostname").textContent = info.hostname;
        document.getElementById("uptime").textContent = "Uptime: " + info.uptime;
        document.getElementById("os-info").textContent = info.os;
    });

// ── Injetar HTML de modulo de forma segura (conteudo vem do nosso servidor) ──
function injectModuleHtml(container, html) {
    var template = document.createElement("template");
    template.innerHTML = html;
    container.appendChild(template.content);
}

// ── Carregar modulos ──
async function loadModules() {
    var res = await fetch("/api/modules");
    var list = await res.json();

    var tabBar = document.getElementById("tab-bar");
    var container = document.getElementById("module-container");

    for (var i = 0; i < list.length; i++) {
        var mod = list[i];
        var cb = "?v=" + Date.now();
        var results = await Promise.all([
            fetch("/api/modules/" + mod.id + "/html" + cb).then(function (r) { return r.ok ? r.text() : ""; }),
            fetch("/api/modules/" + mod.id + "/js" + cb).then(function (r) { return r.ok ? r.text() : ""; }),
            fetch("/api/modules/" + mod.id + "/css" + cb).then(function (r) { return r.ok ? r.text() : ""; }),
        ]);
        var htmlRes = results[0], jsRes = results[1], cssRes = results[2];

        // Criar secao do modulo
        var section = document.createElement("div");
        section.id = "module-" + mod.id;
        section.className = "module-section";
        injectModuleHtml(section, htmlRes);
        section.style.display = "none";
        container.appendChild(section);

        // Injetar CSS
        if (cssRes) {
            var style = document.createElement("style");
            style.textContent = cssRes;
            style.setAttribute("data-module", mod.id);
            document.head.appendChild(style);
        }

        // Injetar JS
        if (jsRes) {
            var script = document.createElement("script");
            script.textContent = jsRes;
            document.body.appendChild(script);
        }

        // Criar tab button com SVG icon (via DOM seguro)
        var btn = document.createElement("button");
        btn.className = "tab-btn";
        btn.setAttribute("role", "tab");
        btn.setAttribute("aria-selected", "false");

        var iconSvg = MODULE_ICONS[mod.id] || ICON_FALLBACK;
        var iconEl = createIconElement(iconSvg);
        iconEl.setAttribute("aria-hidden", "true");
        btn.appendChild(iconEl);

        var labelSpan = document.createElement("span");
        labelSpan.textContent = mod.name;
        btn.appendChild(labelSpan);

        btn.dataset.moduleId = mod.id;
        btn.addEventListener("click", (function (id) {
            return function () { switchModule(id); };
        })(mod.id));
        tabBar.appendChild(btn);

        modules.push(mod);
    }

    // Remover skeleton
    var placeholder = document.getElementById("loading-placeholder");
    if (placeholder) placeholder.remove();

    // Ativar primeiro modulo
    if (modules.length > 0) {
        switchModule(modules[0].id);
    }

    connectWs();
}

// ── Trocar modulo ativo ──
function switchModule(moduleId) {
    document.querySelectorAll(".module-section").forEach(function (el) {
        el.style.display = "none";
    });
    document.querySelectorAll(".tab-btn").forEach(function (btn) {
        btn.classList.remove("active");
        btn.setAttribute("aria-selected", "false");
    });

    var section = document.getElementById("module-" + moduleId);
    if (section) section.style.display = "";

    var tab = document.querySelector('.tab-btn[data-module-id="' + moduleId + '"]');
    if (tab) {
        tab.classList.add("active");
        tab.setAttribute("aria-selected", "true");
    }

    var handler = window.MonitorModules && window.MonitorModules[moduleId];
    if (handler && !handler._initialized) {
        handler.init();
        handler._initialized = true;
    }

    activeModuleId = moduleId;
}

// ── WebSocket ──
function connectWs() {
    var proto = location.protocol === "https:" ? "wss:" : "ws:";
    ws = new WebSocket(proto + "//" + location.host + "/ws");

    ws.onopen = function () {
        document.getElementById("ws-status").classList.remove("disconnected");
        document.getElementById("ws-label").textContent = "Conectado";
    };

    ws.onclose = function () {
        document.getElementById("ws-status").classList.add("disconnected");
        document.getElementById("ws-label").textContent = "Desconectado";
        setTimeout(connectWs, 3000);
    };

    ws.onmessage = function (e) {
        var data = JSON.parse(e.data);
        for (var i = 0; i < modules.length; i++) {
            var mod = modules[i];
            if (data[mod.id] !== undefined) {
                var handler = window.MonitorModules && window.MonitorModules[mod.id];
                if (handler && handler._initialized) {
                    handler.update(data[mod.id]);
                }
            }
        }
    };
}

// ── Shutdown ──
document.getElementById("btn-shutdown").addEventListener("click", function () {
    if (!confirm("Encerrar o Monitor PC?")) return;
    fetch("/api/shutdown", { method: "POST" })
        .then(function () { showShutdownScreen(); })
        .catch(function () { showShutdownScreen(); });
});

function showShutdownScreen() {
    var overlay = document.createElement("div");
    overlay.className = "shutdown-overlay";
    var card = document.createElement("div");
    card.className = "shutdown-card";
    var h2 = document.createElement("h2");
    h2.textContent = "Monitor PC encerrado";
    var p = document.createElement("p");
    p.textContent = "Voce pode fechar esta aba.";
    card.appendChild(h2);
    card.appendChild(p);
    overlay.appendChild(card);
    document.body.appendChild(overlay);
}

// ── Boot ──
loadModules();
