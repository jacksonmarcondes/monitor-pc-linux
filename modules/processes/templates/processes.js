(function () {
    var processes = [];
    var sortKey = "cpu_percent";
    var sortAsc = false;
    var killTarget = null;
    var focusedBeforeModal = null;

    function pColor(val) {
        if (val < 50) return "#34d399";
        if (val < 80) return "#fbbf24";
        return "#f87171";
    }

    function createTd(text, color) {
        var td = document.createElement("td");
        td.textContent = text;
        if (color) td.style.color = color;
        return td;
    }

    function renderProcesses() {
        var filterName = document.getElementById("filter-name").value.toLowerCase();
        var filterPort = document.getElementById("filter-port").value;

        var filtered = processes;
        if (filterName) {
            filtered = filtered.filter(function (p) {
                return (p.name || "").toLowerCase().includes(filterName) ||
                    (p.cmdline || "").toLowerCase().includes(filterName);
            });
        }
        if (filterPort) {
            var port = parseInt(filterPort);
            if (!isNaN(port)) {
                filtered = filtered.filter(function (p) { return p.ports && p.ports.includes(port); });
            }
        }

        filtered.sort(function (a, b) {
            var va = a[sortKey] != null ? a[sortKey] : "";
            var vb = b[sortKey] != null ? b[sortKey] : "";
            if (typeof va === "number" && typeof vb === "number")
                return sortAsc ? va - vb : vb - va;
            va = String(va).toLowerCase(); vb = String(vb).toLowerCase();
            return sortAsc ? va.localeCompare(vb) : vb.localeCompare(va);
        });

        document.getElementById("process-count").textContent = filtered.length + " processos";

        var tbody = document.getElementById("process-tbody");
        while (tbody.firstChild) tbody.removeChild(tbody.firstChild);

        var fragment = document.createDocumentFragment();
        filtered.slice(0, 150).forEach(function (p) {
            var tr = document.createElement("tr");
            tr.appendChild(createTd(p.pid));

            var nameTd = createTd(p.name || "---");
            nameTd.title = p.cmdline || "";
            tr.appendChild(nameTd);

            tr.appendChild(createTd(p.cpu_percent.toFixed(1), pColor(p.cpu_percent)));
            tr.appendChild(createTd(p.memory_percent.toFixed(1), pColor(p.memory_percent)));
            tr.appendChild(createTd(p.username || "---"));

            var portsTd = document.createElement("td");
            if (p.ports && p.ports.length > 0) {
                p.ports.forEach(function (port) {
                    var badge = document.createElement("span");
                    badge.className = "port-badge";
                    badge.textContent = port;
                    portsTd.appendChild(badge);
                });
            } else {
                portsTd.textContent = "\u2014";
            }
            tr.appendChild(portsTd);

            var actionTd = document.createElement("td");
            var btn = document.createElement("button");
            btn.className = "btn-kill";
            btn.textContent = "Kill";
            btn.setAttribute("aria-label", "Encerrar processo " + (p.name || p.pid));
            btn.addEventListener("click", (function (pid, name) {
                return function () { openKill(pid, name); };
            })(p.pid, p.name));
            actionTd.appendChild(btn);
            tr.appendChild(actionTd);

            fragment.appendChild(tr);
        });
        tbody.appendChild(fragment);
    }

    function openKill(pid, name) {
        killTarget = pid;
        focusedBeforeModal = document.activeElement;
        document.getElementById("modal-proc-name").textContent = name;
        document.getElementById("modal-proc-pid").textContent = pid;
        document.getElementById("kill-modal").classList.add("active");
        document.getElementById("modal-cancel").focus();
    }

    function closeModal() {
        document.getElementById("kill-modal").classList.remove("active");
        killTarget = null;
        if (focusedBeforeModal) {
            focusedBeforeModal.focus();
            focusedBeforeModal = null;
        }
    }

    function trapFocus(e) {
        var modal = document.getElementById("kill-modal");
        if (!modal.classList.contains("active")) return;
        var focusable = modal.querySelectorAll('button:not([disabled])');
        if (focusable.length === 0) return;
        var first = focusable[0];
        var last = focusable[focusable.length - 1];
        if (e.key === "Tab") {
            if (e.shiftKey && document.activeElement === first) {
                e.preventDefault();
                last.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
                e.preventDefault();
                first.focus();
            }
        }
    }

    function doKill(signal) {
        if (!killTarget) return;
        var termBtn = document.getElementById("modal-term");
        var killBtn = document.getElementById("modal-kill");
        termBtn.disabled = true;
        killBtn.disabled = true;

        fetch("/api/kill", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ pid: killTarget, signal: signal }),
        })
            .then(function (r) { return r.json(); })
            .then(function (result) {
                if (result.success) {
                    showToast("Processo " + result.name + " (" + result.pid + ") encerrado.", "success");
                } else {
                    showToast("Erro: " + result.error, "error");
                }
                closeModal();
                termBtn.disabled = false;
                killBtn.disabled = false;
            })
            .catch(function (err) {
                showToast("Erro: " + err, "error");
                closeModal();
                termBtn.disabled = false;
                killBtn.disabled = false;
            });
    }

    // ── Module interface ──

    window.MonitorModules = window.MonitorModules || {};
    window.MonitorModules.processes = {
        init: function () {
            document.getElementById("filter-name").addEventListener("input", renderProcesses);
            document.getElementById("filter-port").addEventListener("input", renderProcesses);

            document.querySelectorAll("th[data-sort]").forEach(function (th) {
                th.addEventListener("click", function () {
                    var key = th.dataset.sort;
                    if (sortKey === key) { sortAsc = !sortAsc; } else { sortKey = key; sortAsc = false; }
                    document.querySelectorAll("th[data-sort]").forEach(function (h) {
                        h.classList.remove("sorted");
                        h.querySelector(".sort-arrow").textContent = "";
                    });
                    th.classList.add("sorted");
                    th.querySelector(".sort-arrow").textContent = sortAsc ? "\u25B2" : "\u25BC";
                    renderProcesses();
                });
            });

            document.getElementById("modal-cancel").addEventListener("click", closeModal);
            document.getElementById("modal-term").addEventListener("click", function () { doKill("TERM"); });
            document.getElementById("modal-kill").addEventListener("click", function () { doKill("KILL"); });
            document.getElementById("kill-modal").addEventListener("click", function (e) {
                if (e.target === e.currentTarget) closeModal();
            });
            document.addEventListener("keydown", function (e) {
                if (e.key === "Escape") closeModal();
                trapFocus(e);
            });
        },

        update: function (data) {
            if (data.list) {
                processes = data.list;
                renderProcesses();
            }
        },

        destroy: function () {
            processes = [];
            sortKey = "cpu_percent";
            sortAsc = false;
            killTarget = null;
            focusedBeforeModal = null;
        }
    };
})();
